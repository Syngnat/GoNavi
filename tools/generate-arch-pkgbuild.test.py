#!/usr/bin/env python3
from __future__ import annotations

import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "tools" / "generate-arch-pkgbuild.py"
RELEASE_WORKFLOW = ROOT / ".github" / "workflows" / "release.yml"


class GenerateArchPkgbuildTest(unittest.TestCase):
    def test_generates_pkgbuild_and_srcinfo_from_sha256sums(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            digest = "a" * 64
            checksums = root / "SHA256SUMS"
            checksums.write_text(
                f"{'b' * 64}  GoNavi-1.2.6-Linux-Amd64-WebKit41.tar.gz\n"
                f"{digest}  GoNavi-1.2.6-Linux-Amd64-Arch.pkg.tar.zst\n",
                encoding="utf-8",
            )
            out_dir = root / "aur"
            subprocess.check_call(
                [
                    sys.executable,
                    str(SCRIPT),
                    "--version",
                    "v1.2.6",
                    "--checksums",
                    str(checksums),
                    "--output-dir",
                    str(out_dir),
                ],
                cwd=str(ROOT),
            )

            pkgbuild = (out_dir / "PKGBUILD").read_text(encoding="utf-8")
            srcinfo = (out_dir / ".SRCINFO").read_text(encoding="utf-8")

            self.assertIn("pkgname=gonavi-bin\n", pkgbuild)
            self.assertIn("pkgver=1.2.6\n", pkgbuild)
            self.assertIn("pkgrel=1\n", pkgbuild)
            self.assertIn(
                "depends=('glibc' 'glib2' 'gtk3' 'webkit2gtk-4.1' 'libsoup3' 'libx11' 'gdk-pixbuf2' 'cairo' 'pango' 'hicolor-icon-theme')\n",
                pkgbuild,
            )
            self.assertIn("options=('!strip' '!debug')\n", pkgbuild)
            self.assertIn("provides=('gonavi')\n", pkgbuild)
            self.assertIn("conflicts=('gonavi')\n", pkgbuild)
            self.assertIn(
                'source_x86_64=("https://github.com/Syngnat/GoNavi/releases/download/v${pkgver}/GoNavi-${pkgver}-Linux-Amd64-Arch.pkg.tar.zst")\n',
                pkgbuild,
            )
            self.assertIn(f"sha256sums_x86_64=('{digest}')\n", pkgbuild)

            self.assertIn("pkgbase = gonavi-bin\n", srcinfo)
            self.assertIn("\tpkgver = 1.2.6\n", srcinfo)
            self.assertIn(
                "\tsource_x86_64 = https://github.com/Syngnat/GoNavi/releases/download/v1.2.6/GoNavi-1.2.6-Linux-Amd64-Arch.pkg.tar.zst\n",
                srcinfo,
            )
            self.assertIn(f"\tsha256sums_x86_64 = {digest}\n", srcinfo)
            self.assertIn("\npkgname = gonavi-bin\n", srcinfo)

    def test_rejects_missing_arch_asset_in_checksums(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            checksums = root / "SHA256SUMS"
            checksums.write_text(
                f"{'b' * 64}  GoNavi-1.2.6-Linux-Amd64-WebKit41.tar.gz\n",
                encoding="utf-8",
            )
            result = subprocess.run(
                [
                    sys.executable,
                    str(SCRIPT),
                    "--version",
                    "1.2.6",
                    "--checksums",
                    str(checksums),
                    "--output-dir",
                    str(root / "aur"),
                ],
                cwd=str(ROOT),
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("Arch Linux release asset missing from checksums", result.stderr)

    def test_rejects_non_semver_version(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            checksums = root / "SHA256SUMS"
            checksums.write_text("", encoding="utf-8")
            result = subprocess.run(
                [
                    sys.executable,
                    str(SCRIPT),
                    "--version",
                    "dev-5cc234f",
                    "--checksums",
                    str(checksums),
                    "--output-dir",
                    str(root / "aur"),
                ],
                cwd=str(ROOT),
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("invalid stable version", result.stderr)

    def test_release_workflow_validates_aur_pkgbuild_generation(self) -> None:
        source = RELEASE_WORKFLOW.read_text(encoding="utf-8")
        self.assertIn("Generate Arch Linux AUR PKGBUILD", source)
        self.assertIn("tools/generate-arch-pkgbuild.py", source)


if __name__ == "__main__":
    unittest.main()
