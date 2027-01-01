#!/usr/bin/env python3
"""Build a pacman-installable Arch Linux .pkg.tar.zst package for GoNavi.

The resulting archive follows the ALPM package layout produced by makepkg:
  1. .PKGINFO metadata first
  2. gzip-compressed .MTREE manifest second (for `pacman -Qk` integrity checks)
  3. payload files under usr/ (binary, desktop entry, icon, LICENSE, NOTICE)

No Arch container or external download is required; only Python 3 and zstd.
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import io
import os
import re
import shutil
import struct
import subprocess
import sys
import tarfile
import tempfile
import time
import zlib
from dataclasses import dataclass
from pathlib import Path


PKG_NAME = "gonavi"
PKG_BASE = "gonavi"
PKG_DESC = "Cross-platform database management workbench built with Wails and React"
PKG_URL = "https://github.com/Syngnat/GoNavi"
PKG_PACKAGER = "Syngnat <yangguofeng919@gmail.com>"
PKG_LICENSE = "Apache-2.0"
PKG_DEPENDS = (
    "glibc",
    "glib2",
    "gtk3",
    "webkit2gtk-4.1",
    "libsoup3",
    "libx11",
    "gdk-pixbuf2",
    "cairo",
    "pango",
    "hicolor-icon-theme",
)
PKG_OPTDEPENDS = (
    "xdg-utils: open external links and URLs",
    "gnome-keyring: system keyring integration",
)
# ALPM implicitly provides pkgname itself; emitting self-provides triggers namcap warnings.
PKG_PROVIDES: tuple[str, ...] = ()
PKG_CONFLICTS = ("gonavi-bin",)
SUPPORTED_ARCHES = ("x86_64", "aarch64")
ELF_MACHINE_BY_ARCH = {
    "x86_64": 62,   # EM_X86_64
    "aarch64": 183, # EM_AARCH64
}
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
TARGET_ICON_SIZE = 256

DESKTOP_ENTRY_CONTENT = "\n".join(
    [
        "[Desktop Entry]",
        "Name=GoNavi",
        "Exec=gonavi %u",
        "Icon=gonavi",
        "Type=Application",
        "Categories=Development;Database;",
        "Comment=Cross-platform database management workbench",
        "MimeType=x-scheme-handler/gonavi;text/x-sql;",
        "StartupWMClass=gonavi",
        "",
    ]
).encode("utf-8")

SEMVER_RE = re.compile(r"^\d+\.\d+\.\d+$")
PRERELEASE_RE = re.compile(r"^(\d+\.\d+\.\d+)-([A-Za-z][A-Za-z0-9._]*)$")
DEV_VERSION_RE = re.compile(r"^dev-([0-9a-fA-F]{7,40})$")
ARCH_UPSTREAM_VER_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._+]*$")


@dataclass(frozen=True)
class PayloadFile:
    arcname: str
    data: bytes
    mode: int


def normalize_arch_pkgver(version: str, pkgrel: int = 1) -> str:
    """Convert a GoNavi release version into an ALPM-valid `<pkgver>-<pkgrel>`."""
    if pkgrel < 1:
        raise ValueError(f"pkgrel must be >= 1, got {pkgrel}")
    raw = (version or "").strip()
    if raw.lower().startswith("v") and len(raw) > 1 and raw[1].isdigit():
        raw = raw[1:]
    if not raw:
        raise ValueError("version must not be empty")

    if SEMVER_RE.fullmatch(raw):
        upstream = raw
    elif (pre_match := PRERELEASE_RE.fullmatch(raw)) is not None:
        # Concatenate pre-release suffix without a dot (e.g. 1.2.6rc1-1) so
        # ALPM vercmp orders pre-releases strictly before stable 1.2.6-1.
        upstream = f"{pre_match.group(1)}{pre_match.group(2)}"
    else:
        dev_match = DEV_VERSION_RE.fullmatch(raw)
        if dev_match:
            # Prefix with 0.0.0.dev.<sha> so pacman vercmp always treats any
            # stable semver release (e.g. 1.x.y-1) as newer than a dev build.
            upstream = f"0.0.0.dev.{dev_match.group(1).lower()}"
        else:
            upstream = raw.replace("-", ".")
            if not ARCH_UPSTREAM_VER_RE.fullmatch(upstream):
                raise ValueError(f"cannot normalize version into ALPM pkgver: {version!r}")

    return f"{upstream}-{pkgrel}"


def read_png_ihdr(png_bytes: bytes) -> tuple[int, int, int, int, int, int, int]:
    """Read and validate PNG IHDR metadata (width, height, bit_depth, color_type, ...)."""
    if len(png_bytes) < 33 or not png_bytes.startswith(PNG_SIGNATURE):
        raise ValueError("icon is not a valid PNG file")
    length, chunk_type = struct.unpack(">I4s", png_bytes[8:16])
    if chunk_type != b"IHDR" or length != 13:
        raise ValueError("icon PNG missing valid IHDR chunk")
    return struct.unpack(">IIBBBBB", png_bytes[16:29])


def _paeth_predictor(a: int, b: int, c: int) -> int:
    p = a + b - c
    pa = abs(p - a)
    pb = abs(p - b)
    pc = abs(p - c)
    if pa <= pb and pa <= pc:
        return a
    if pb <= pc:
        return b
    return c


def _png_chunk(chunk_type: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(chunk_type)
    crc = zlib.crc32(data, crc) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + chunk_type + data + struct.pack(">I", crc)


def normalize_icon_png_256(icon_bytes: bytes) -> bytes:
    """Ensure the icon installed under hicolor/256x256/apps is an exact 256x256 PNG."""
    width, height, bit_depth, color_type, compression, filter_method, interlace = read_png_ihdr(icon_bytes)
    if width == TARGET_ICON_SIZE and height == TARGET_ICON_SIZE:
        return icon_bytes
    if (
        width != height
        or width < TARGET_ICON_SIZE
        or width % TARGET_ICON_SIZE != 0
        or bit_depth != 8
        or color_type not in (2, 6)
        or compression != 0
        or filter_method != 0
        or interlace != 0
    ):
        raise ValueError(
            f"icon PNG must be {TARGET_ICON_SIZE}x{TARGET_ICON_SIZE} or an integer square multiple "
            f"8-bit non-interlaced RGB/RGBA PNG, got {width}x{height} "
            f"(bit_depth={bit_depth}, color_type={color_type}, interlace={interlace})"
        )

    idat_parts: list[bytes] = []
    pos = 8
    while pos + 12 <= len(icon_bytes):
        chunk_len, chunk_type = struct.unpack(">I4s", icon_bytes[pos : pos + 8])
        data_start = pos + 8
        data_end = data_start + chunk_len
        if data_end + 4 > len(icon_bytes):
            raise ValueError("icon PNG contains truncated chunk")
        if chunk_type == b"IDAT":
            idat_parts.append(icon_bytes[data_start:data_end])
        elif chunk_type == b"IEND":
            break
        pos = data_end + 4

    bpp = 4 if color_type == 6 else 3
    stride = width * bpp
    raw = zlib.decompress(b"".join(idat_parts))
    if len(raw) != height * (stride + 1):
        raise ValueError("icon PNG decompressed image size mismatch")

    rows: list[bytearray] = []
    prev = bytearray(stride)
    offset = 0
    for _ in range(height):
        filt = raw[offset]
        offset += 1
        row = bytearray(raw[offset : offset + stride])
        offset += stride
        if filt == 0:
            pass
        elif filt == 1:
            for i in range(bpp, stride):
                row[i] = (row[i] + row[i - bpp]) & 0xFF
        elif filt == 2:
            for i in range(stride):
                row[i] = (row[i] + prev[i]) & 0xFF
        elif filt == 3:
            for i in range(stride):
                left = row[i - bpp] if i >= bpp else 0
                row[i] = (row[i] + ((left + prev[i]) >> 1)) & 0xFF
        elif filt == 4:
            for i in range(stride):
                left = row[i - bpp] if i >= bpp else 0
                up = prev[i]
                up_left = prev[i - bpp] if i >= bpp else 0
                row[i] = (row[i] + _paeth_predictor(left, up, up_left)) & 0xFF
        else:
            raise ValueError(f"unsupported PNG scanline filter: {filt}")
        rows.append(row)
        prev = row

    scale = width // TARGET_ICON_SIZE
    area = scale * scale
    half_area = area // 2
    out_scanlines = bytearray()
    for dy in range(TARGET_ICON_SIZE):
        out_scanlines.append(0)
        src_rows = rows[dy * scale : (dy + 1) * scale]
        for dx in range(TARGET_ICON_SIZE):
            base_x = dx * scale * bpp
            for ch in range(bpp):
                total = 0
                for srow in src_rows:
                    for sx in range(scale):
                        total += srow[base_x + sx * bpp + ch]
                out_scanlines.append((total + half_area) // area)

    ihdr = struct.pack(">IIBBBBB", TARGET_ICON_SIZE, TARGET_ICON_SIZE, 8, color_type, 0, 0, 0)
    compressed = zlib.compress(bytes(out_scanlines), level=9)
    return PNG_SIGNATURE + _png_chunk(b"IHDR", ihdr) + _png_chunk(b"IDAT", compressed) + _png_chunk(b"IEND", b"")


def escape_mtree_path(path: str) -> str:
    """Escape characters that mtree treats as delimiters or non-printable."""
    escaped: list[str] = []
    for ch in path:
        code = ord(ch)
        if ch in {"\\", "#"} or code <= 0x20 or code >= 0x7F:
            escaped.append(f"\\{code:03o}")
        else:
            escaped.append(ch)
    return "".join(escaped)


def collect_parent_dirs(files: list[PayloadFile]) -> list[str]:
    dirs: set[str] = set()
    for item in files:
        parts = item.arcname.split("/")[:-1]
        for depth in range(1, len(parts) + 1):
            dirs.add("/".join(parts[:depth]))
    return sorted(dirs)


def build_pkginfo(
    *,
    pkgver: str,
    arch: str,
    build_date: int,
    installed_size: int,
) -> bytes:
    lines = [
        "# Generated by tools/package-arch-linux.py",
        f"pkgname = {PKG_NAME}",
        f"pkgbase = {PKG_BASE}",
        f"pkgver = {pkgver}",
        f"pkgdesc = {PKG_DESC}",
        f"url = {PKG_URL}",
        f"builddate = {build_date}",
        f"packager = {PKG_PACKAGER}",
        f"size = {installed_size}",
        f"arch = {arch}",
        f"license = {PKG_LICENSE}",
    ]
    for dep in PKG_DEPENDS:
        lines.append(f"depend = {dep}")
    for opt in PKG_OPTDEPENDS:
        lines.append(f"optdepend = {opt}")
    for prov in PKG_PROVIDES:
        lines.append(f"provides = {prov}")
    for conflict in PKG_CONFLICTS:
        lines.append(f"conflict = {conflict}")
    return ("\n".join(lines) + "\n").encode("utf-8")


def build_mtree(
    *,
    pkginfo_bytes: bytes,
    dirs: list[str],
    files: list[PayloadFile],
    build_date: int,
) -> bytes:
    """Render a gzip-compressed ALPM .MTREE manifest matching bsdtar/makepkg."""
    lines = [
        "#mtree",
        "/set type=file uid=0 gid=0 mode=644",
    ]

    def file_line(relpath: str, data: bytes, mode: int) -> str:
        md5_hex = hashlib.md5(data).hexdigest()
        sha256_hex = hashlib.sha256(data).hexdigest()
        parts = [f"./{escape_mtree_path(relpath)}", f"time={build_date}.0"]
        if mode != 0o644:
            parts.append(f"mode={mode:o}")
        parts.extend(
            [
                f"size={len(data)}",
                f"md5digest={md5_hex}",
                f"sha256digest={sha256_hex}",
            ]
        )
        return " ".join(parts)

    lines.append(file_line(".PKGINFO", pkginfo_bytes, 0o644))

    entries: dict[str, tuple[str, PayloadFile | None]] = {}
    for directory in dirs:
        entries[directory] = ("dir", None)
    for item in files:
        entries[item.arcname] = ("file", item)

    for relpath in sorted(entries):
        kind, payload = entries[relpath]
        if kind == "dir":
            lines.append(
                f"./{escape_mtree_path(relpath)} time={build_date}.0 mode=755 type=dir"
            )
        else:
            assert payload is not None
            lines.append(file_line(payload.arcname, payload.data, payload.mode))

    raw_mtree = ("\n".join(lines) + "\n").encode("utf-8")
    return gzip.compress(raw_mtree, compresslevel=9, mtime=0)


def add_tar_bytes(
    archive: tarfile.TarFile,
    name: str,
    data: bytes,
    mode: int,
    build_date: int,
) -> None:
    info = tarfile.TarInfo(name=name)
    info.type = tarfile.REGTYPE
    info.size = len(data)
    info.mode = mode
    info.uid = 0
    info.gid = 0
    info.uname = "root"
    info.gname = "root"
    info.mtime = build_date
    archive.addfile(info, io.BytesIO(data))


def add_tar_dir(archive: tarfile.TarFile, name: str, build_date: int) -> None:
    info = tarfile.TarInfo(name=name)
    info.type = tarfile.DIRTYPE
    info.size = 0
    info.mode = 0o755
    info.uid = 0
    info.gid = 0
    info.uname = "root"
    info.gname = "root"
    info.mtime = build_date
    archive.addfile(info)


def resolve_zstd_binary() -> str:
    binary = shutil.which("zstd")
    if not binary:
        raise RuntimeError("zstd executable not found in PATH")
    return binary


def read_required_file(path: Path, label: str) -> bytes:
    if not path.is_file():
        raise ValueError(f"{label} file not found: {path}")
    data = path.read_bytes()
    if not data:
        raise ValueError(f"{label} file is empty: {path}")
    return data


def validate_arch_elf_binary(binary_bytes: bytes, arch: str) -> None:
    """Validate that the packaged binary is an unpacked 64-bit little-endian ELF
    matching the target Arch CPU architecture.

    UPX-packed CGO binaries break `ldd` / `DT_NEEDED` inspection, inflate private
    anonymous RSS at launch, and can fail under hardened Linux kernels; Arch
    packages rely on `.pkg.tar.zst` zstd compression instead.
    """
    if len(binary_bytes) < 64 or not binary_bytes.startswith(b"\x7fELF"):
        raise ValueError("binary is not a valid ELF executable")
    ei_class = binary_bytes[4]
    ei_data = binary_bytes[5]
    if ei_class != 2 or ei_data != 1:
        raise ValueError(
            f"binary must be 64-bit little-endian ELF (got class={ei_class}, data={ei_data})"
        )
    e_machine = struct.unpack_from("<H", binary_bytes, 18)[0]
    expected_machine = ELF_MACHINE_BY_ARCH[arch]
    if e_machine != expected_machine:
        raise ValueError(
            f"ELF architecture mismatch for {arch}: e_machine={e_machine}, want {expected_machine}"
        )
    if b"UPX!" in binary_bytes[:4096] or b"UPX!" in binary_bytes[-4096:]:
        raise ValueError(
            "Arch Linux package requires an unpacked ELF binary (do not run UPX before package-arch-linux.py)"
        )


def build_arch_package(
    *,
    binary_path: Path,
    version: str,
    icon_path: Path,
    license_path: Path,
    notice_path: Path,
    output_path: Path,
    pkgrel: int = 1,
    arch: str = "x86_64",
    build_date: int | None = None,
    zstd_level: int = 3,
) -> Path:
    if arch not in SUPPORTED_ARCHES:
        raise ValueError(f"unsupported Arch architecture: {arch!r}")
    if zstd_level < 1 or zstd_level > 19:
        raise ValueError(f"zstd compression level must be 1..19, got {zstd_level}")

    pkgver = normalize_arch_pkgver(version, pkgrel=pkgrel)
    if build_date is None:
        env_epoch = os.environ.get("SOURCE_DATE_EPOCH", "").strip()
        build_date = int(env_epoch) if env_epoch.isdigit() else int(time.time())

    binary_bytes = read_required_file(binary_path, "binary")
    validate_arch_elf_binary(binary_bytes, arch)
    icon_bytes = normalize_icon_png_256(read_required_file(icon_path, "icon"))
    license_bytes = read_required_file(license_path, "LICENSE")
    notice_bytes = read_required_file(notice_path, "NOTICE")

    payload_files = [
        PayloadFile("usr/bin/gonavi", binary_bytes, 0o755),
        PayloadFile("usr/share/applications/gonavi.desktop", DESKTOP_ENTRY_CONTENT, 0o644),
        PayloadFile("usr/share/doc/gonavi/LICENSE", license_bytes, 0o644),
        PayloadFile("usr/share/doc/gonavi/NOTICE", notice_bytes, 0o644),
        PayloadFile("usr/share/icons/hicolor/256x256/apps/gonavi.png", icon_bytes, 0o644),
        PayloadFile("usr/share/licenses/gonavi/LICENSE", license_bytes, 0o644),
        PayloadFile("usr/share/licenses/gonavi/NOTICE", notice_bytes, 0o644),
    ]
    payload_dirs = collect_parent_dirs(payload_files)
    installed_size = sum(len(item.data) for item in payload_files)

    pkginfo_bytes = build_pkginfo(
        pkgver=pkgver,
        arch=arch,
        build_date=build_date,
        installed_size=installed_size,
    )
    mtree_bytes = build_mtree(
        pkginfo_bytes=pkginfo_bytes,
        dirs=payload_dirs,
        files=payload_files,
        build_date=build_date,
    )

    zstd_bin = resolve_zstd_binary()
    output_path.parent.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(prefix="gonavi-arch-pkg-") as tmp_dir:
        tar_path = Path(tmp_dir) / "package.pkg.tar"
        staged_zst = Path(tmp_dir) / "package.pkg.tar.zst"

        with tarfile.open(tar_path, mode="w", format=tarfile.PAX_FORMAT) as archive:
            # libalpm scans metadata dotfiles strictly before payload paths.
            add_tar_bytes(archive, ".PKGINFO", pkginfo_bytes, 0o644, build_date)
            add_tar_bytes(archive, ".MTREE", mtree_bytes, 0o644, build_date)

            ordered_entries: dict[str, tuple[str, PayloadFile | None]] = {}
            for directory in payload_dirs:
                ordered_entries[directory] = ("dir", None)
            for item in payload_files:
                ordered_entries[item.arcname] = ("file", item)

            for relpath in sorted(ordered_entries):
                kind, payload = ordered_entries[relpath]
                if kind == "dir":
                    add_tar_dir(archive, relpath, build_date)
                else:
                    assert payload is not None
                    add_tar_bytes(archive, payload.arcname, payload.data, payload.mode, build_date)

        subprocess.run(
            [
                zstd_bin,
                "-T0",
                f"-{zstd_level}",
                "-q",
                "-f",
                str(tar_path),
                "-o",
                str(staged_zst),
            ],
            check=True,
        )
        verify_arch_package(staged_zst, expected_pkgver=pkgver, expected_arch=arch)
        shutil.move(str(staged_zst), str(output_path))

    return output_path


def verify_arch_package(
    package_path: Path,
    *,
    expected_pkgver: str | None = None,
    expected_arch: str | None = None,
) -> None:
    """Verify structural integrity of a built .pkg.tar.zst package."""
    zstd_bin = resolve_zstd_binary()
    decompressed = subprocess.run(
        [zstd_bin, "-d", "-c", str(package_path)],
        check=True,
        capture_output=True,
    )
    with tarfile.open(fileobj=io.BytesIO(decompressed.stdout), mode="r:") as archive:
        members = archive.getmembers()
        names = [member.name for member in members]
        if len(names) < 2 or names[0] != ".PKGINFO" or names[1] != ".MTREE":
            raise ValueError(f"invalid ALPM metadata order: {names[:4]!r}")

        pkginfo_file = archive.extractfile(members[0])
        mtree_file = archive.extractfile(members[1])
        if pkginfo_file is None or mtree_file is None:
            raise ValueError("missing .PKGINFO or .MTREE content")
        pkginfo_text = pkginfo_file.read().decode("utf-8")
        mtree_text = gzip.decompress(mtree_file.read()).decode("utf-8")

        if f"pkgname = {PKG_NAME}\n" not in pkginfo_text:
            raise ValueError(".PKGINFO missing pkgname")
        if f"provides = {PKG_NAME}\n" in pkginfo_text:
            raise ValueError(".PKGINFO must not self-provide pkgname")
        if "conflicts = " in pkginfo_text:
            raise ValueError(".PKGINFO must use singular 'conflict =' (libalpm ignores 'conflicts =')")
        for conflict in PKG_CONFLICTS:
            if f"conflict = {conflict}\n" not in pkginfo_text:
                raise ValueError(f".PKGINFO missing conflict = {conflict}")
        if expected_pkgver and f"pkgver = {expected_pkgver}\n" not in pkginfo_text:
            raise ValueError(f".PKGINFO pkgver mismatch; expected {expected_pkgver}")
        if expected_arch and f"arch = {expected_arch}\n" not in pkginfo_text:
            raise ValueError(f".PKGINFO arch mismatch; expected {expected_arch}")
        if not mtree_text.startswith("#mtree\n"):
            raise ValueError(".MTREE missing #mtree header")

        by_name = {member.name: member for member in members}
        required_files = {
            "usr/bin/gonavi": 0o755,
            "usr/share/applications/gonavi.desktop": 0o644,
            "usr/share/icons/hicolor/256x256/apps/gonavi.png": 0o644,
            "usr/share/licenses/gonavi/LICENSE": 0o644,
            "usr/share/licenses/gonavi/NOTICE": 0o644,
            "usr/share/doc/gonavi/LICENSE": 0o644,
            "usr/share/doc/gonavi/NOTICE": 0o644,
        }
        for relpath, expected_mode in required_files.items():
            member = by_name.get(relpath)
            if member is None or not member.isfile() or member.size <= 0:
                raise ValueError(f"missing or empty required file in package: {relpath}")
            if (member.mode & 0o777) != expected_mode:
                raise ValueError(
                    f"unexpected mode for {relpath}: {member.mode & 0o777:o}, want {expected_mode:o}"
                )
            if f"./{relpath} " not in mtree_text:
                raise ValueError(f".MTREE missing entry for {relpath}")

        icon_extracted = archive.extractfile(by_name["usr/share/icons/hicolor/256x256/apps/gonavi.png"])
        if icon_extracted is None:
            raise ValueError("unable to read icon from package")
        icon_w, icon_h = read_png_ihdr(icon_extracted.read())[:2]
        if icon_w != TARGET_ICON_SIZE or icon_h != TARGET_ICON_SIZE:
            raise ValueError(
                f"hicolor/256x256 icon dimensions mismatch: got {icon_w}x{icon_h}, want {TARGET_ICON_SIZE}x{TARGET_ICON_SIZE}"
            )
        if expected_arch:
            bin_extracted = archive.extractfile(by_name["usr/bin/gonavi"])
            if bin_extracted is None:
                raise ValueError("unable to read usr/bin/gonavi from package")
            validate_arch_elf_binary(bin_extracted.read(), expected_arch)


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--binary", required=True, type=Path, help="Path to GoNavi Linux desktop executable")
    parser.add_argument("--version", required=True, help="Release version, e.g. 1.2.6 or dev-5cc234f")
    parser.add_argument("--icon", required=True, type=Path, help="Path to 256x256 PNG application icon")
    parser.add_argument("--license", required=True, type=Path, help="Path to LICENSE file")
    parser.add_argument("--notice", required=True, type=Path, help="Path to NOTICE file")
    parser.add_argument("--output", required=True, type=Path, help="Destination .pkg.tar.zst path")
    parser.add_argument("--pkgrel", type=int, default=1, help="Arch package release number (default: 1)")
    parser.add_argument("--arch", choices=SUPPORTED_ARCHES, default="x86_64", help="Target Arch CPU architecture")
    parser.add_argument("--build-date", type=int, default=None, help="Unix build timestamp override")
    parser.add_argument("--zstd-level", type=int, default=3, help="zstd compression level 1..19 (default: 3)")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    try:
        out = build_arch_package(
            binary_path=args.binary,
            version=args.version,
            icon_path=args.icon,
            license_path=args.license,
            notice_path=args.notice,
            output_path=args.output,
            pkgrel=args.pkgrel,
            arch=args.arch,
            build_date=args.build_date,
            zstd_level=args.zstd_level,
        )
    except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    print(f"wrote {out} ({out.stat().st_size} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
