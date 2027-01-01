#!/usr/bin/env python3
"""Render a "which package should I download" table for GitHub release bodies.

The release page lists every asset in one flat, alphabetically sorted block.
That is hard to scan for end users, especially when the same release ships
Windows installer/portable variants, two macOS architectures and several Linux
WebKitGTK flavours.  This script turns the staged release assets into a small
Markdown table whose cells are direct download links.

Usage:
  python3 tools/render-release-downloads.py \\
    --assets-dir release-assets \\
    --assets-dir cli-assets \\
    --channel stable \\
    --version 1.2.6 \\
    --tag v1.2.6 \\
    --output /tmp/downloads.md
"""

from __future__ import annotations

import argparse
import re
import sys
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import quote

DEFAULT_REPO = "Syngnat/GoNavi"
DEFAULT_REPOSITORY_URL = f"https://github.com/{DEFAULT_REPO}"

# GoNavi-<version>-<OS>-<arch>[-<variant>].<extension>
# The version group is lazy so "dev-5cc234f" is kept together instead of being
# mistaken for a bare "dev" followed by an unrecognised platform.
GUI_ASSET_RE = re.compile(
    r"^GoNavi-(?P<version>.+?)-(?P<os>Windows|MacOS|Linux)-"
    r"(?P<arch>Amd64|Arm64)[.-](?P<rest>.+)$"
)
CLI_ASSET_RE = re.compile(
    r"^gonavi-cli_(?P<version>.+?)_(?P<os>darwin|linux|windows)_"
    r"(?P<arch>amd64|arm64)\.(?:tar\.gz|zip)$"
)

FORMAT_LABELS = {
    "msi": "安装版 .msi",
    "exe": "便携版 .exe",
    "zip": "便携版 .zip",
    "dmg": "安装包 .dmg",
    "tarball": "压缩包 .tar.gz",
    "appimage": "AppImage",
    "webkit41_tarball": "WebKitGTK 4.1 版 .tar.gz",
    "webkit41_appimage": "WebKitGTK 4.1 AppImage",
    "arch_pkg": "Arch 安装包 .pkg.tar.zst",
    "win7_portable": "Win7 轻量包 .zip",
    "win7_offline": "Win7 离线整合包 .zip",
}


@dataclass(frozen=True)
class Asset:
    name: str
    size: int
    kind: str


@dataclass(frozen=True)
class RowSpec:
    os: str
    arch: str
    system: str
    cpu: str
    preferred: tuple[str, ...]
    alternatives: tuple[str, ...] = ()


ROWS: tuple[RowSpec, ...] = (
    RowSpec(
        os="Windows",
        arch="Amd64",
        system="Windows 10/11",
        cpu="x64（Intel / AMD）",
        preferred=("msi", "exe", "zip"),
        alternatives=("exe", "zip"),
    ),
    RowSpec(
        os="Windows",
        arch="Arm64",
        system="Windows 10/11",
        cpu="ARM64（骁龙 X 等）",
        preferred=("msi", "exe", "zip"),
        alternatives=("exe", "zip"),
    ),
    RowSpec(
        os="Windows",
        arch="Amd64",
        system="Windows 7 SP1",
        cpu="x64（仅 Win7 专包）",
        preferred=("win7_offline", "win7_portable"),
        alternatives=("win7_portable",),
    ),
    RowSpec(
        os="MacOS",
        arch="Arm64",
        system="macOS",
        cpu="Apple 芯片（M1 / M2 / M3 / M4）",
        preferred=("dmg",),
    ),
    RowSpec(
        os="MacOS",
        arch="Amd64",
        system="macOS",
        cpu="Intel 芯片",
        preferred=("dmg",),
    ),
    RowSpec(
        os="Linux",
        arch="Amd64",
        system="Linux x64",
        cpu="Arch Linux / Manjaro / EndeavourOS",
        preferred=("arch_pkg",),
        alternatives=(),
    ),
    RowSpec(
        os="Linux",
        arch="Amd64",
        system="Linux x64",
        cpu="Ubuntu 24.04+ / Debian 13+",
        preferred=("webkit41_tarball", "webkit41_appimage"),
        alternatives=("webkit41_appimage",),
    ),
    RowSpec(
        os="Linux",
        arch="Amd64",
        system="Linux x64",
        cpu="Ubuntu 22.04 / Debian 12 等",
        preferred=("tarball", "appimage"),
        alternatives=("appimage",),
    ),
    RowSpec(
        os="Linux",
        arch="Arm64",
        system="Linux ARM64",
        cpu="aarch64（树莓派 / 桌面 Linux）",
        preferred=("tarball",),
    ),
)

CLI_ROWS: tuple[tuple[str, str, str, str], ...] = (
    ("windows", "amd64", "Windows", "x64"),
    ("windows", "arm64", "Windows", "ARM64"),
    ("darwin", "amd64", "macOS", "Intel"),
    ("darwin", "arm64", "macOS", "Apple 芯片"),
    ("linux", "amd64", "Linux", "x64"),
    ("linux", "arm64", "Linux", "ARM64"),
)


def format_size(size: int) -> str:
    value = float(max(size, 0))
    for unit in ("B", "KB", "MB", "GB"):
        if value < 1024 or unit == "GB":
            if unit == "B":
                return f"{int(value)} B"
            return f"{value:.1f} {unit}"
        value /= 1024
    return f"{value:.1f} GB"


def classify_gui_asset(rest: str, os_name: str) -> str:
    if os_name == "Windows":
        return {
            "Installer.msi": "msi",
            "Portable.exe": "exe",
            "Portable.zip": "zip",
            "Win7-Portable.zip": "win7_portable",
            "Win7-Offline.zip": "win7_offline",
        }.get(rest, "")
    if os_name == "MacOS":
        return "dmg" if rest == "dmg" else ""
    if os_name == "Linux":
        return {
            "tar.gz": "tarball",
            "AppImage": "appimage",
            "WebKit41.tar.gz": "webkit41_tarball",
            "WebKit41.AppImage": "webkit41_appimage",
            "Arch.pkg.tar.zst": "arch_pkg",
        }.get(rest, "")
    return ""


def collect_assets(asset_dirs: list[Path]) -> tuple[
    dict[tuple[str, str], dict[str, Asset]], dict[tuple[str, str], Asset]
]:
    gui: dict[tuple[str, str], dict[str, Asset]] = {}
    cli: dict[tuple[str, str], Asset] = {}
    seen: set[str] = set()

    for directory in asset_dirs:
        if not directory.is_dir():
            continue
        for path in sorted(directory.iterdir()):
            if not path.is_file() or path.name in seen:
                continue
            seen.add(path.name)

            gui_match = GUI_ASSET_RE.match(path.name)
            if gui_match:
                kind = classify_gui_asset(gui_match.group("rest"), gui_match.group("os"))
                if not kind:
                    continue
                key = (gui_match.group("os"), gui_match.group("arch"))
                gui.setdefault(key, {})[kind] = Asset(
                    name=path.name,
                    size=path.stat().st_size,
                    kind=kind,
                )
                continue

            cli_match = CLI_ASSET_RE.match(path.name)
            if cli_match:
                key = (cli_match.group("os"), cli_match.group("arch"))
                cli[key] = Asset(
                    name=path.name,
                    size=path.stat().st_size,
                    kind="cli",
                )

    return gui, cli


def download_url(repository_url: str, tag: str, asset_name: str) -> str:
    base = repository_url.rstrip("/")
    return f"{base}/releases/download/{quote(tag, safe='')}/{quote(asset_name, safe='')}"


def render_link(repository_url: str, tag: str, asset: Asset, label: str) -> str:
    return f"[{label}]({download_url(repository_url, tag, asset.name)}) · {format_size(asset.size)}"


def docker_image_tag(version: str) -> str:
    return "dev-latest" if version.startswith("dev-") else version


def select_linux_docker_sample(
    gui: dict[tuple[str, str], dict[str, Asset]],
) -> tuple[Asset | None, str | None]:
    amd64 = gui.get(("Linux", "Amd64"), {})
    arm64 = gui.get(("Linux", "Arm64"), {})
    sample = amd64.get("tarball") or amd64.get("webkit41_tarball") or arm64.get("tarball")
    arm64_asset = arm64.get("tarball")
    arm64_name = arm64_asset.name if arm64_asset else None
    return sample, arm64_name


def linux_headless_binary_name(archive_name: str) -> str:
    if "-Arm64." in archive_name or archive_name.endswith("-Arm64"):
        return "gonavi-web-server-linux-arm64"
    return "gonavi-web-server-linux-amd64"


def render_headless_section(
    *, version: str, archive_name: str, arm64_name: str | None
) -> list[str]:
    image = f"ghcr.io/syngnat/gonavi-web-server:{docker_image_tag(version)}"
    binary = linux_headless_binary_name(archive_name)
    lines = [
        "",
        "### 🖥️ 无头服务器（纯 Go 二进制 / Docker）",
        "",
        "Linux `tar.gz` 安装包（Amd64 / Amd64-WebKit41 / Arm64 任一）内已附带纯 Go 无头 Web Server 二进制 `gonavi-web-server-linux-amd64` / `gonavi-web-server-linux-arm64` 与 `docker/` 部署模板：",
        "",
        "**方式 A：直接运行纯 Go 无头二进制（无需 Docker、无需 GTK/WebKit）**",
        "",
        "```bash",
        f"tar -xzf {archive_name}",
    ]
    if arm64_name and arm64_name != archive_name:
        lines.append(f"# ARM64 机器请改用 {arm64_name}")
    lines += [
        f"chmod +x {binary}",
        "GONAVI_DATA_ROOT=/var/lib/gonavi \\",
        "GONAVI_WEB_PASSWORD='换成至少6位强密码' \\",
        f"./{binary} web-server --addr 127.0.0.1:34116",
        "```",
        "",
        "**方式 B：Docker Compose（可选）**",
        "",
        "```bash",
        f"tar -xzf {archive_name}",
        "cd docker",
        "cp .env.example .env",
        "# 按需设置 GONAVI_WEB_PASSWORD / GONAVI_WEB_BIND_IP / GONAVI_WEB_HTTP_PORT",
        "docker compose up -d",
        "```",
        "",
        f"预构建镜像：`{image}`（`linux/amd64`、`linux/arm64`）；更多说明见包内 `docker/README.md`。",
    ]
    return lines


def render_download_table(
    *,
    repository_url: str,
    tag: str,
    channel: str,
    version: str,
    gui: dict[tuple[str, str], dict[str, Asset]],
    cli: dict[tuple[str, str], Asset],
    has_checksums: bool,
) -> str:
    lines: list[str] = [
        f"## 📥 下载 GoNavi {version}",
        "",
    ]

    if channel == "dev":
        lines += [
            "> 🧪 本页是 **Dev Build 开发测试版**，普通用户请下载 "
            f"[最新正式版]({repository_url}/releases/latest)，不要使用测试版。",
            "> 下表按系统列出本次构建的安装包，**点击即可直接下载**，无需再到页面底部翻 Assets 列表。",
        ]
    else:
        lines += [
            "> ✅ **这是正式版（Latest）**：日常使用请下载本页安装包。"
            f"想尝鲜可查看 [Dev Build]({repository_url}/releases/tag/dev-latest)。",
            "> 下表按系统列出安装包，**点击即可直接下载**，无需再到页面底部翻 Assets 列表。",
        ]

    lines += [
        "",
        "> 不确定架构？Windows：设置 → 系统 → 系统信息 → 系统类型；"
        "macOS：左上角苹果菜单 → 关于本机 → 芯片；Linux：终端执行 `uname -m`"
        "（`x86_64` 选 x64，`aarch64` 选 ARM64）。",
        "",
        "| 你的系统 | 处理器 / 发行版 | 推荐下载 | 其他格式 |",
        "| --- | --- | --- | --- |",
    ]

    rendered_rows = 0
    for spec in ROWS:
        assets = gui.get((spec.os, spec.arch), {})
        primary_kind = next((kind for kind in spec.preferred if kind in assets), "")
        if not primary_kind:
            continue
        primary = assets[primary_kind]
        alternative_kinds = [
            kind
            for kind in spec.alternatives
            if kind in assets and kind != primary_kind
        ]
        alternatives = " · ".join(
            render_link(repository_url, tag, assets[kind], FORMAT_LABELS[kind])
            for kind in alternative_kinds
        ) or "—"
        lines.append(
            f"| **{spec.system}** | {spec.cpu} | "
            f"{render_link(repository_url, tag, primary, FORMAT_LABELS[primary_kind])} | "
            f"{alternatives} |"
        )
        rendered_rows += 1

    if rendered_rows == 0:
        lines.append("| — | — | 本次发布未找到可识别的 GUI 安装包 | — |")

    lines += [
        "",
        "> Linux 说明：Ubuntu 24.04+ / Debian 13+ 使用 `WebKitGTK 4.1` 构建；"
        "Ubuntu 22.04 / Debian 12 等使用默认构建。",
    ]
    arch_asset = gui.get(("Linux", "Amd64"), {}).get("arch_pkg")
    if arch_asset is not None:
        lines.append(
            f"> Arch Linux 系发行版（Arch / Manjaro / EndeavourOS 等）下载后可直接执行 "
            f"`sudo pacman -U {arch_asset.name}` 安装（自动解析 `gtk3` / `webkit2gtk-4.1` 依赖）。"
        )
    if ("Linux", "Arm64") in gui:
        lines.append(
            "> Linux ARM64 的 `tar.gz` 是桌面 GUI 构建（需要 GTK3 / WebKitGTK 4.0）；"
            "无头服务器可直接使用包内自带的纯 Go 无头二进制或 `docker/` 模板（见下方），无需运行 GUI 二进制。"
        )
    if any(
        kind in {"win7_portable", "win7_offline"}
        for assets in gui.values()
        for kind in assets
    ):
        lines.append(
            "> Windows 7 请使用 Win7 专包：首次使用推荐「Win7 离线整合包 .zip」（已内置 WebView2 109，解压即用）；"
            "已有 WebView2 109 或后续应用内更新使用「Win7 轻量包 .zip」"
            f"（详见 [Windows 7 支持指南]({repository_url}/blob/dev/docs/windows7-support.md)）。"
        )
    lines.append("> 下方 Assets 列表是完整文件清单（含 CLI、校验文件等）；普通用户按上表下载即可。")

    docker_sample, arm64_name = select_linux_docker_sample(gui)
    if docker_sample is not None:
        lines += render_headless_section(
            version=version,
            archive_name=docker_sample.name,
            arm64_name=arm64_name,
        )

    if cli:
        lines += [
            "",
            "<details>",
            "<summary>命令行版 CLI（可选，供脚本 / 服务器使用）</summary>",
            "",
            "| 系统 | 架构 | 下载 |",
            "| --- | --- | --- |",
        ]
        for os_name, arch, system, cpu in CLI_ROWS:
            asset = cli.get((os_name, arch))
            if not asset:
                continue
            lines.append(
                f"| **{system}** | {cpu} | "
                f"{render_link(repository_url, tag, asset, '下载 .tar.gz' if not asset.name.endswith('.zip') else '下载 .zip')} |"
            )
        lines += ["", "</details>"]

    if has_checksums:
        lines += [
            "",
            f"校验文件：[SHA256SUMS]({download_url(repository_url, tag, 'SHA256SUMS')})"
            "（下载后执行 `sha256sum -c SHA256SUMS`）。",
        ]

    return "\n".join(lines) + "\n"


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Render a click-to-download table for a GitHub release body"
    )
    parser.add_argument(
        "--assets-dir",
        action="append",
        type=Path,
        default=[],
        help="Directory containing staged release assets (repeatable)",
    )
    parser.add_argument("--channel", choices=("stable", "dev"), default="stable")
    parser.add_argument("--version", required=True, help="Displayed version, e.g. 1.2.6 or dev-5cc234f")
    parser.add_argument("--tag", required=True, help="GitHub release tag used in download URLs")
    parser.add_argument("--repository-url", default=DEFAULT_REPOSITORY_URL)
    parser.add_argument("--output", type=Path, required=True)
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    if not args.assets_dir:
        print("error: at least one --assets-dir is required", file=sys.stderr)
        return 2

    gui, cli = collect_assets(args.assets_dir)
    has_checksums = any(
        (directory / "SHA256SUMS").is_file() for directory in args.assets_dir
    )
    body = render_download_table(
        repository_url=args.repository_url.rstrip("/"),
        tag=args.tag,
        channel=args.channel,
        version=args.version,
        gui=gui,
        cli=cli,
        has_checksums=has_checksums,
    )

    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(body, encoding="utf-8")
    print(
        f"wrote {args.output} ({len(body)} chars, "
        f"{sum(len(v) for v in gui.values())} GUI assets, {len(cli)} CLI assets)"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
