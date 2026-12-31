#!/usr/bin/env python3
from __future__ import annotations

import gzip
import hashlib
import io
import struct
import subprocess
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "tools" / "package-arch-linux.py"
VERIFY_SCRIPT = ROOT / "tools" / "verify-arch-linux-package.sh"
REAL_ICON = ROOT / "build" / "appicon.png"
RELEASE_WORKFLOW = ROOT / ".github" / "workflows" / "release.yml"
DEV_WORKFLOW = ROOT / ".github" / "workflows" / "dev-build.yml"
PUBLISH_WORKFLOW = ROOT / ".github" / "workflows" / "publish-release.yml"
BACKEND_TESTS_WORKFLOW = ROOT / ".github" / "workflows" / "backend-tests.yml"


def make_fake_elf64(machine: int = 62, extra: bytes = b"") -> bytes:
    """Create a minimal 64-byte little-endian ELF64 header for unit testing."""
    header = bytearray(64)
    header[0:4] = b"\x7fELF"
    header[4] = 2  # EI_CLASS = ELFCLASS64
    header[5] = 1  # EI_DATA = ELFDATA2LSB
    header[6] = 1  # EI_VERSION = EV_CURRENT
    struct.pack_into("<H", header, 16, 2)  # ET_EXEC
    struct.pack_into("<H", header, 18, machine)
    return bytes(header) + b"gonavi-fake-linux-binary" * 32 + extra


def read_png_dimensions(png_bytes: bytes) -> tuple[int, int]:
    assert png_bytes.startswith(b"\x89PNG\r\n\x1a\n")
    length, chunk_type = struct.unpack(">I4s", png_bytes[8:16])
    assert chunk_type == b"IHDR" and length == 13
    width, height = struct.unpack(">II", png_bytes[16:24])
    return width, height


class PackageArchLinuxTest(unittest.TestCase):
    def build_package(
        self,
        tmp: Path,
        *,
        version: str,
        arch: str = "x86_64",
        build_date: int = 1767225600,
        icon_path: Path = REAL_ICON,
        output_name: str | None = None,
        binary_bytes: bytes | None = None,
    ) -> Path:
        binary = tmp / "gonavi-build-linux-amd64-webkit41"
        machine = 62 if arch == "x86_64" else 183
        binary.write_bytes(binary_bytes if binary_bytes is not None else make_fake_elf64(machine))
        license_file = tmp / "LICENSE"
        license_file.write_text("Apache License 2.0\n", encoding="utf-8")
        notice_file = tmp / "NOTICE"
        notice_file.write_text("GoNavi\nCopyright 2026 Syngnat\n", encoding="utf-8")
        output = tmp / (output_name or f"GoNavi-{version}-Linux-Amd64-Arch.pkg.tar.zst")

        subprocess.check_call(
            [
                sys.executable,
                str(SCRIPT),
                "--binary",
                str(binary),
                "--version",
                version,
                "--icon",
                str(icon_path),
                "--license",
                str(license_file),
                "--notice",
                str(notice_file),
                "--arch",
                arch,
                "--build-date",
                str(build_date),
                "--output",
                str(output),
            ],
            cwd=str(ROOT),
        )
        return output

    def inspect_package(self, package_path: Path) -> tuple[list[tarfile.TarInfo], dict[str, bytes]]:
        raw_tar = subprocess.check_output(["zstd", "-d", "-c", str(package_path)])
        members: list[tarfile.TarInfo] = []
        contents: dict[str, bytes] = {}
        with tarfile.open(fileobj=io.BytesIO(raw_tar), mode="r:") as archive:
            for member in archive.getmembers():
                members.append(member)
                if member.isfile():
                    extracted = archive.extractfile(member)
                    assert extracted is not None
                    contents[member.name] = extracted.read()
        return members, contents

    def test_builds_valid_alpm_pkg_tar_zst_and_downscales_real_1024_icon_to_256(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            pkg_path = self.build_package(Path(tmpdir), version="1.2.6")
            self.assertTrue(pkg_path.is_file())
            self.assertGreater(pkg_path.stat().st_size, 0)

            members, contents = self.inspect_package(pkg_path)
            names = [member.name for member in members]
            self.assertEqual(names[0], ".PKGINFO")
            self.assertEqual(names[1], ".MTREE")

            pkginfo = contents[".PKGINFO"].decode("utf-8")
            for expected in (
                "pkgname = gonavi",
                "pkgbase = gonavi",
                "pkgver = 1.2.6-1",
                "arch = x86_64",
                "license = Apache-2.0",
                "depend = glibc",
                "depend = glib2",
                "depend = gtk3",
                "depend = webkit2gtk-4.1",
                "depend = libsoup3",
                "depend = libx11",
                "depend = gdk-pixbuf2",
                "depend = cairo",
                "depend = pango",
                "depend = hicolor-icon-theme",
                "conflict = gonavi-bin",
            ):
                self.assertIn(expected, pkginfo)
            self.assertNotIn("conflicts = ", pkginfo)
            self.assertNotIn("provides = gonavi\n", pkginfo)

            mtree = gzip.decompress(contents[".MTREE"]).decode("utf-8")
            self.assertTrue(mtree.startswith("#mtree\n/set type=file uid=0 gid=0 mode=644\n"))
            binary_sha = hashlib.sha256(contents["usr/bin/gonavi"]).hexdigest()
            self.assertIn(
                f"./usr/bin/gonavi time=1767225600.0 mode=755 size={len(contents['usr/bin/gonavi'])}",
                mtree,
            )
            self.assertIn(f"sha256digest={binary_sha}", mtree)
            self.assertIn("./.PKGINFO ", mtree)
            self.assertNotIn("./.MTREE ", mtree)

            icon_bytes = contents["usr/share/icons/hicolor/256x256/apps/gonavi.png"]
            self.assertEqual(read_png_dimensions(icon_bytes), (256, 256))

            desktop = contents["usr/share/applications/gonavi.desktop"].decode("utf-8")
            self.assertIn("Exec=gonavi %u", desktop)
            self.assertIn("StartupWMClass=gonavi", desktop)

            by_name = {member.name: member for member in members}
            self.assertEqual(by_name["usr/bin/gonavi"].mode & 0o777, 0o755)
            self.assertEqual(by_name["usr/share/applications/gonavi.desktop"].mode & 0o777, 0o644)
            self.assertEqual(by_name["usr/share/icons/hicolor/256x256/apps/gonavi.png"].mode & 0o777, 0o644)
            self.assertEqual(by_name["usr/share/licenses/gonavi/LICENSE"].mode & 0o777, 0o644)
            self.assertEqual(by_name["usr/share/licenses/gonavi/NOTICE"].mode & 0o777, 0o644)
            self.assertEqual(by_name["usr/share/doc/gonavi/LICENSE"].mode & 0o777, 0o644)
            self.assertEqual(by_name["usr/share/doc/gonavi/NOTICE"].mode & 0o777, 0o644)

            for member in members:
                self.assertEqual(member.uid, 0)
                self.assertEqual(member.gid, 0)
                self.assertFalse(member.name.startswith("/"))
                self.assertFalse(member.name.startswith("./"))

    def test_normalizes_dev_and_prerelease_versions_for_alpm_vercmp(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            dev_pkg = self.build_package(root, version="dev-5cc234f")
            _, dev_contents = self.inspect_package(dev_pkg)
            self.assertIn("pkgver = 0.0.0.dev.5cc234f-1\n", dev_contents[".PKGINFO"].decode("utf-8"))

            rc_pkg = self.build_package(root, version="1.2.6-rc1")
            _, rc_contents = self.inspect_package(rc_pkg)
            self.assertIn("pkgver = 1.2.6rc1-1\n", rc_contents[".PKGINFO"].decode("utf-8"))

    def test_builds_reproducible_bytes_for_same_build_date(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            first = self.build_package(root, version="1.2.6", build_date=1767225600, output_name="first.pkg.tar.zst")
            second = self.build_package(root, version="1.2.6", build_date=1767225600, output_name="second.pkg.tar.zst")
            self.assertEqual(first.read_bytes(), second.read_bytes())

    def test_rejects_invalid_wrong_arch_or_upx_packed_binaries(self) -> None:
        cases = (
            ("non-elf", b"not-an-elf-binary", "not a valid ELF"),
            ("wrong-arch", make_fake_elf64(machine=183), "ELF architecture mismatch"),
            ("upx-packed", make_fake_elf64(machine=62, extra=b"UPX!packed"), "unpacked ELF binary"),
        )
        for label, payload, expected_err in cases:
            with self.subTest(case=label), tempfile.TemporaryDirectory() as tmpdir:
                root = Path(tmpdir)
                binary = root / "gonavi"
                binary.write_bytes(payload)
                license_file = root / "LICENSE"
                license_file.write_text("Apache-2.0\n", encoding="utf-8")
                notice_file = root / "NOTICE"
                notice_file.write_text("GoNavi\n", encoding="utf-8")
                result = subprocess.run(
                    [
                        sys.executable,
                        str(SCRIPT),
                        "--binary",
                        str(binary),
                        "--version",
                        "1.2.6",
                        "--icon",
                        str(REAL_ICON),
                        "--license",
                        str(license_file),
                        "--notice",
                        str(notice_file),
                        "--arch",
                        "x86_64",
                        "--output",
                        str(root / "out.pkg.tar.zst"),
                    ],
                    cwd=str(ROOT),
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(expected_err, result.stderr)

    def test_rejects_non_png_icon(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            binary = root / "gonavi"
            binary.write_bytes(make_fake_elf64(62))
            bad_icon = root / "bad.png"
            bad_icon.write_bytes(b"not-a-png")
            license_file = root / "LICENSE"
            license_file.write_text("Apache-2.0\n", encoding="utf-8")
            notice_file = root / "NOTICE"
            notice_file.write_text("GoNavi\n", encoding="utf-8")
            result = subprocess.run(
                [
                    sys.executable,
                    str(SCRIPT),
                    "--binary",
                    str(binary),
                    "--version",
                    "1.2.6",
                    "--icon",
                    str(bad_icon),
                    "--license",
                    str(license_file),
                    "--notice",
                    str(notice_file),
                    "--output",
                    str(root / "out.pkg.tar.zst"),
                ],
                cwd=str(ROOT),
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("not a valid PNG", result.stderr)

    def test_verify_script_checks_pacman_ldd_desktop_and_xvfb_execution(self) -> None:
        self.assertTrue(VERIFY_SCRIPT.is_file())
        subprocess.check_call(["bash", "-n", str(VERIFY_SCRIPT)], cwd=str(ROOT))
        source = VERIFY_SCRIPT.read_text(encoding="utf-8")
        for token in (
            "pacman -Syu --noconfirm",
            'pacman -U --noconfirm "/pkg/${PKG_NAME}"',
            "pacman -Qkk gonavi",
            "Conflicts With",
            "ldd -r /usr/bin/gonavi",
            "pacman -Qo",
            "desktop-file-validate /usr/share/applications/gonavi.desktop",
            "/usr/bin/gonavi mcp-server --help",
            "xvfb-run",
            "pacman -Rns --noconfirm gonavi",
        ):
            self.assertIn(token, source)

    def test_release_and_dev_workflows_build_unpacked_arch_package_and_verify_in_arch_container(self) -> None:
        for workflow in (RELEASE_WORKFLOW, DEV_WORKFLOW):
            with self.subTest(workflow=workflow.name):
                source = workflow.read_text(encoding="utf-8")
                self.assertIn("libwebkit2gtk-4.1-dev libsoup-3.0-dev zstd", source)
                self.assertIn("sudo apt-get install -y -qq zstd", source)
                self.assertIn('ARCH_UNPACKED_TARGET="${TARGET}.arch-elf"', source)
                self.assertIn('--binary "$ARCH_UNPACKED_TARGET"', source)
                self.assertIn("--zstd-level 19", source)
                self.assertIn('--build-date "$ARCH_BUILD_DATE"', source)
                self.assertIn("tools/package-arch-linux.py", source)
                self.assertIn("tools/verify-arch-linux-package.sh", source)
                self.assertIn("GoNavi-$VERSION-${{ matrix.os_name }}-${{ matrix.arch_name }}-Arch.pkg.tar.zst", source)
                self.assertIn("GoNavi-*.pkg.tar.zst", source)
                self.assertIn("python3 tools/package-arch-linux.test.py", source)
                self.assertIn("python3 tools/generate-arch-pkgbuild.test.py", source)
                # Unpacked ELF copy must happen BEFORE UPX runs.
                self.assertLess(
                    source.index('ARCH_UNPACKED_TARGET="${TARGET}.arch-elf"'),
                    source.index('upx --best --lzma --force "$TARGET"'),
                )
                # Arch package + container verification must run before `/tmp/skip-appimage` early exit.
                self.assertLess(
                    source.index("tools/verify-arch-linux-package.sh"),
                    source.index("if [ -f /tmp/skip-appimage ]; then"),
                )

    def test_publish_and_backend_workflows_enforce_arch_contracts_and_runtime_smoke(self) -> None:
        publish = PUBLISH_WORKFLOW.read_text(encoding="utf-8")
        self.assertIn("`GoNavi-${version}-Linux-Amd64-Arch.pkg.tar.zst`", publish)
        self.assertIn("tools/generate-arch-pkgbuild.py", publish)
        self.assertIn("arch-aur-pkgbuild-${{ steps.validate.outputs.tag }}", publish)
        self.assertIn('$2 == name || $2 == "*" name', publish)

        backend = BACKEND_TESTS_WORKFLOW.read_text(encoding="utf-8")
        self.assertIn("python3 tools/package-arch-linux.test.py", backend)
        self.assertIn("python3 tools/generate-arch-pkgbuild.test.py", backend)
        self.assertIn("tools/verify-arch-linux-package.sh", backend)
        self.assertIn("go build -tags wails3,gtk3,production", backend)


if __name__ == "__main__":
    unittest.main()
