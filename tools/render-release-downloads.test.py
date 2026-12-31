#!/usr/bin/env python3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "tools" / "render-release-downloads.py"
REPO_URL = "https://github.com/Syngnat/GoNavi"


class RenderReleaseDownloadsTest(unittest.TestCase):
    def run_script(
        self,
        assets: Path,
        *,
        channel: str,
        version: str,
        tag: str,
        extra_dirs: tuple[Path, ...] = (),
    ) -> str:
        output = assets.parent / "downloads.md"
        command = [
            sys.executable,
            str(SCRIPT),
        ]
        for directory in (assets, *extra_dirs):
            command += ["--assets-dir", str(directory)]
        command += [
            "--channel",
            channel,
            "--version",
            version,
            "--tag",
            tag,
            "--output",
            str(output),
        ]
        subprocess.check_call(command, cwd=str(ROOT))
        return output.read_text(encoding="utf-8")

    def write_assets(self, directory: Path, names: list[str]) -> None:
        directory.mkdir(parents=True, exist_ok=True)
        for name in names:
            (directory / name).write_bytes(b"x" * 1024)

    def test_renders_full_system_table_with_direct_links(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            assets = root / "release-assets"
            self.write_assets(
                assets,
                [
                    "GoNavi-1.2.6-Windows-Amd64-Installer.msi",
                    "GoNavi-1.2.6-Windows-Amd64-Portable.exe",
                    "GoNavi-1.2.6-Windows-Amd64-Portable.zip",
                    "GoNavi-1.2.6-Windows-Arm64-Installer.msi",
                    "GoNavi-1.2.6-Windows-Arm64-Portable.exe",
                    "GoNavi-1.2.6-Windows-Arm64-Portable.zip",
                    "GoNavi-1.2.6-Windows-Amd64-Win7-Portable.zip",
                    "GoNavi-1.2.6-Windows-Amd64-Win7-Offline.zip",
                    "GoNavi-1.2.6-MacOS-Arm64.dmg",
                    "GoNavi-1.2.6-MacOS-Amd64.dmg",
                    "GoNavi-1.2.6-Linux-Amd64.tar.gz",
                    "GoNavi-1.2.6-Linux-Amd64-WebKit41.tar.gz",
                    "GoNavi-1.2.6-Linux-Amd64-WebKit41.AppImage",
                    "GoNavi-1.2.6-Linux-Arm64.tar.gz",
                    "SHA256SUMS",
                ],
            )
            body = self.run_script(
                assets, channel="stable", version="1.2.6", tag="v1.2.6"
            )

            self.assertIn("## 📥 下载 GoNavi 1.2.6", body)
            self.assertIn("这是正式版（Latest）", body)
            self.assertIn(f"{REPO_URL}/releases/tag/dev-latest", body)
            self.assertIn("Windows 10/11", body)
            self.assertIn("x64（Intel / AMD）", body)
            self.assertIn("ARM64（骁龙 X 等）", body)
            self.assertIn("Apple 芯片（M1 / M2 / M3 / M4）", body)
            self.assertIn("Intel 芯片", body)
            self.assertIn("Ubuntu 24.04+ / Debian 13+", body)
            self.assertIn("Ubuntu 22.04 / Debian 12 等", body)
            self.assertIn("Windows 7 SP1", body)
            self.assertIn("x64（仅 Win7 专包）", body)
            win7_row = next(line for line in body.splitlines() if "**Windows 7 SP1**" in line)
            self.assertIn(
                f"| [Win7 离线整合包 .zip]({REPO_URL}/releases/download/v1.2.6/GoNavi-1.2.6-Windows-Amd64-Win7-Offline.zip) · 1.0 KB | "
                f"[Win7 轻量包 .zip]({REPO_URL}/releases/download/v1.2.6/GoNavi-1.2.6-Windows-Amd64-Win7-Portable.zip) · 1.0 KB |",
                win7_row,
            )
            self.assertIn(
                "首次使用推荐「Win7 离线整合包 .zip」（已内置 WebView2 109，解压即用）",
                body,
            )
            self.assertIn(
                f"{REPO_URL}/blob/dev/docs/windows7-support.md",
                body,
            )

            msi_url = f"{REPO_URL}/releases/download/v1.2.6/GoNavi-1.2.6-Windows-Amd64-Installer.msi"
            self.assertIn(f"[安装版 .msi]({msi_url})", body)
            self.assertIn(
                f"[便携版 .exe]({REPO_URL}/releases/download/v1.2.6/GoNavi-1.2.6-Windows-Amd64-Portable.exe)",
                body,
            )
            self.assertIn(
                f"[WebKitGTK 4.1 版 .tar.gz]({REPO_URL}/releases/download/v1.2.6/GoNavi-1.2.6-Linux-Amd64-WebKit41.tar.gz)",
                body,
            )
            self.assertIn(
                f"[WebKitGTK 4.1 AppImage]({REPO_URL}/releases/download/v1.2.6/GoNavi-1.2.6-Linux-Amd64-WebKit41.AppImage)",
                body,
            )
            self.assertIn("1.0 KB", body)
            self.assertIn("`sha256sum -c SHA256SUMS`", body)
            self.assertIn(f"{REPO_URL}/releases/download/v1.2.6/SHA256SUMS", body)
            self.assertNotIn("<details>", body)

    def test_dev_channel_points_users_to_stable_release(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            assets = Path(tmp) / "release-assets"
            self.write_assets(
                assets, ["GoNavi-dev-5cc234f-MacOS-Arm64.dmg"]
            )
            body = self.run_script(
                assets, channel="dev", version="dev-5cc234f", tag="dev-latest"
            )

            self.assertIn("Dev Build 开发测试版", body)
            self.assertIn(f"{REPO_URL}/releases/latest", body)
            self.assertIn(
                f"{REPO_URL}/releases/download/dev-latest/GoNavi-dev-5cc234f-MacOS-Arm64.dmg",
                body,
            )
            self.assertNotIn("Windows 10/11", body)
            self.assertNotIn("Linux x64", body)
            self.assertNotIn("Docker 部署", body)

    def test_cli_section_renders_only_when_cli_assets_exist(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            assets = root / "release-assets"
            cli_assets = root / "cli-assets"
            self.write_assets(assets, ["GoNavi-1.2.6-MacOS-Arm64.dmg"])
            self.write_assets(
                cli_assets,
                [
                    "gonavi-cli_1.2.6_darwin_arm64.tar.gz",
                    "gonavi-cli_1.2.6_windows_amd64.zip",
                ],
            )
            body = self.run_script(
                assets,
                channel="stable",
                version="1.2.6",
                tag="v1.2.6",
                extra_dirs=(cli_assets,),
            )

            self.assertIn("命令行版 CLI", body)
            self.assertIn(
                f"[下载 .tar.gz]({REPO_URL}/releases/download/v1.2.6/gonavi-cli_1.2.6_darwin_arm64.tar.gz)",
                body,
            )
            self.assertIn(
                f"[下载 .zip]({REPO_URL}/releases/download/v1.2.6/gonavi-cli_1.2.6_windows_amd64.zip)",
                body,
            )
            self.assertNotIn("gonavi-cli_1.2.6_linux_amd64.tar.gz", body)

    def test_unrecognised_assets_are_ignored_without_crashing(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            assets = Path(tmp) / "release-assets"
            self.write_assets(
                assets,
                [
                    "latest.json",
                    "LICENSE",
                    "GoNavi-1.2.6-Linux-Amd64-unknown.bin",
                ],
            )
            body = self.run_script(
                assets, channel="stable", version="1.2.6", tag="v1.2.6"
            )

            self.assertIn("未找到可识别的 GUI 安装包", body)
            self.assertNotIn("latest.json", body)
            self.assertNotIn("LICENSE", body)

    def test_version_with_hyphen_matches_the_right_platform(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            assets = Path(tmp) / "release-assets"
            self.write_assets(
                assets, ["GoNavi-dev-5cc234f-Linux-Amd64-WebKit41.tar.gz"]
            )
            body = self.run_script(
                assets, channel="dev", version="dev-5cc234f", tag="dev-latest"
            )

            self.assertIn("Linux x64", body)
            self.assertIn("WebKitGTK 4.1 版 .tar.gz", body)
            self.assertNotIn("**Windows 10/11**", body)

    def test_linux_packages_advertise_headless_binary_and_docker_templates(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            assets = Path(tmp) / "release-assets"
            self.write_assets(
                assets,
                [
                    "GoNavi-1.2.6-Linux-Amd64.tar.gz",
                    "GoNavi-1.2.6-Linux-Arm64.tar.gz",
                ],
            )
            body = self.run_script(
                assets, channel="stable", version="1.2.6", tag="v1.2.6"
            )

            self.assertIn("无头服务器（纯 Go 二进制 / Docker）", body)
            self.assertIn(
                "Amd64 / Amd64-WebKit41 / Arm64 任一",
                body,
            )
            self.assertIn(
                "内已附带纯 Go 无头 Web Server 二进制",
                body,
            )
            self.assertIn("方式 A：直接运行纯 Go 无头二进制", body)
            self.assertIn("方式 B：Docker Compose", body)
            self.assertIn(
                "`ghcr.io/syngnat/gonavi-web-server:1.2.6`",
                body,
            )
            self.assertIn(
                "tar -xzf GoNavi-1.2.6-Linux-Amd64.tar.gz",
                body,
            )
            self.assertIn(
                "# ARM64 机器请改用 GoNavi-1.2.6-Linux-Arm64.tar.gz",
                body,
            )
            self.assertIn("chmod +x gonavi-web-server-linux-amd64", body)
            self.assertIn(
                "./gonavi-web-server-linux-amd64 web-server --addr 127.0.0.1:34116",
                body,
            )
            self.assertIn("GONAVI_DATA_ROOT=/var/lib/gonavi", body)
            self.assertIn("cd docker", body)
            self.assertIn("cp .env.example .env", body)
            self.assertIn("docker compose up -d", body)
            self.assertNotIn("DockerDeploy", body)

    def test_dev_linux_package_advertises_arm64_headless_binary_and_dev_tag(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            assets = Path(tmp) / "release-assets"
            self.write_assets(
                assets,
                ["GoNavi-dev-5cc234f-Linux-Arm64.tar.gz"],
            )
            body = self.run_script(
                assets, channel="dev", version="dev-5cc234f", tag="dev-latest"
            )

            self.assertIn("无头服务器（纯 Go 二进制 / Docker）", body)
            self.assertIn(
                "`ghcr.io/syngnat/gonavi-web-server:dev-latest`",
                body,
            )
            self.assertIn(
                "tar -xzf GoNavi-dev-5cc234f-Linux-Arm64.tar.gz",
                body,
            )
            self.assertIn("chmod +x gonavi-web-server-linux-arm64", body)
            self.assertIn(
                "./gonavi-web-server-linux-arm64 web-server --addr 127.0.0.1:34116",
                body,
            )
            self.assertIn("cd docker", body)

    def test_win7_falls_back_to_portable_when_offline_bundle_is_absent(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            assets = Path(tmp) / "release-assets"
            self.write_assets(
                assets,
                ["GoNavi-1.2.6-Windows-Amd64-Win7-Portable.zip"],
            )
            body = self.run_script(
                assets, channel="stable", version="1.2.6", tag="v1.2.6"
            )

            win7_row = next(line for line in body.splitlines() if "**Windows 7 SP1**" in line)
            self.assertIn(
                f"| [Win7 轻量包 .zip]({REPO_URL}/releases/download/v1.2.6/GoNavi-1.2.6-Windows-Amd64-Win7-Portable.zip) · 1.0 KB | — |",
                win7_row,
            )

    def test_renders_arch_linux_package_row_and_pacman_hint(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            assets = Path(tmp) / "release-assets"
            self.write_assets(
                assets,
                [
                    "GoNavi-1.2.6-Linux-Amd64-Arch.pkg.tar.zst",
                    "GoNavi-1.2.6-Linux-Amd64-WebKit41.tar.gz",
                    "GoNavi-1.2.6-Linux-Amd64-WebKit41.AppImage",
                ],
            )
            body = self.run_script(
                assets, channel="stable", version="1.2.6", tag="v1.2.6"
            )

            arch_row = next(
                line for line in body.splitlines() if "Arch Linux / Manjaro / EndeavourOS" in line
            )
            self.assertIn(
                f"[Arch 安装包 .pkg.tar.zst]({REPO_URL}/releases/download/v1.2.6/GoNavi-1.2.6-Linux-Amd64-Arch.pkg.tar.zst) · 1.0 KB",
                arch_row,
            )
            self.assertIn(
                "sudo pacman -U GoNavi-1.2.6-Linux-Amd64-Arch.pkg.tar.zst",
                body,
            )


if __name__ == "__main__":
    unittest.main()
