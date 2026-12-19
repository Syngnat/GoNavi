#!/usr/bin/env python3
"""Contract tests for Docker deployment templates bundled in Linux archives."""

from __future__ import annotations

import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "tools" / "stage-docker-release-templates.py"
RELEASE_WORKFLOW = ROOT / ".github" / "workflows" / "release.yml"
DEV_WORKFLOW = ROOT / ".github" / "workflows" / "dev-build.yml"
DEV_PUBLISH_WORKFLOW = ROOT / ".github" / "workflows" / "dev-publish.yml"
PUBLISH_WORKFLOW = ROOT / ".github" / "workflows" / "publish-release.yml"
WEB_IMAGE_REPO = "ghcr.io/syngnat/gonavi-web-server"


class StageDockerReleaseTemplatesTest(unittest.TestCase):
    def run_stager(
        self, version: str, output_dir: Path, source_root: Path | None = None
    ) -> subprocess.CompletedProcess[str]:
        command = [
            sys.executable,
            str(SCRIPT),
            "--version",
            version,
            "--output-dir",
            str(output_dir),
        ]
        if source_root is not None:
            command += ["--source-root", str(source_root)]
        return subprocess.run(command, capture_output=True, text=True)

    def test_stable_templates_are_staged_for_linux_archives(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            output_dir = Path(tmp) / "docker"
            result = self.run_stager("1.2.7", output_dir)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(
                sorted(path.name for path in output_dir.iterdir()),
                [".env.example", "README.md", "docker-compose.yml"],
            )

            compose = (output_dir / "docker-compose.yml").read_text(encoding="utf-8")
            self.assertEqual(
                compose.replace("\r\n", "\n"),
                (ROOT / "docker-compose.web-server.yml")
                .read_text(encoding="utf-8")
                .replace("\r\n", "\n"),
            )
            self.assertIn("GONAVI_WEB_BIND_IP:-0.0.0.0", compose)

            env_example = (output_dir / ".env.example").read_text(encoding="utf-8")
            self.assertIn("GONAVI_HOST_DATA_ROOT=/opt/gonavi/data", env_example)
            self.assertIn(
                f"GONAVI_WEB_IMAGE={WEB_IMAGE_REPO}:1.2.7", env_example
            )
            self.assertIn("GONAVI_WEB_BIND_IP=127.0.0.1", env_example)
            self.assertIn("GONAVI_WEB_PASSWORD=\n", env_example.replace("\r\n", "\n"))
            self.assertNotIn("/absolute/path/to/gonavi-data", env_example)
            self.assertNotIn(f"{WEB_IMAGE_REPO}:latest", env_example)

            readme = (output_dir / "README.md").read_text(encoding="utf-8")
            for expected in (
                "1.2.7",
                f"{WEB_IMAGE_REPO}:1.2.7",
                "gonavi-web-server-linux-amd64",
                "gonavi-web-server-linux-arm64",
                "不装 Docker",
                "方式一：直接运行纯 Go 无头二进制",
                "cd docker",
                "docker compose up -d",
                "docker compose up -d --force-recreate",
                "GONAVI_WEB_BIND_IP",
                "GONAVI_WEB_HTTP_PORT",
                "GONAVI_WEB_PASSWORD",
                "10001:10001",
                "ssh -L 34116:127.0.0.1:34116",
                "/__gonavi/healthz",
                "linux/amd64",
                "linux/arm64",
                "docker save",
                "docker load",
            ):
                self.assertIn(expected, readme)

    def test_dev_version_uses_dev_latest_image_tag(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            output_dir = Path(tmp) / "docker"
            result = self.run_stager("dev-5cc234f", output_dir)
            self.assertEqual(result.returncode, 0, result.stderr)
            env_example = (output_dir / ".env.example").read_text(encoding="utf-8")
            self.assertIn(
                f"GONAVI_WEB_IMAGE={WEB_IMAGE_REPO}:dev-latest", env_example
            )
            readme = (output_dir / "README.md").read_text(encoding="utf-8")
            self.assertIn(f"{WEB_IMAGE_REPO}:dev-latest", readme)

    def test_version_prefix_is_normalized_and_output_is_stable(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            first_dir = root / "first"
            second_dir = root / "second"
            first = self.run_stager("v1.2.7", first_dir)
            second = self.run_stager("1.2.7", second_dir)
            self.assertEqual(first.returncode, 0, first.stderr)
            self.assertEqual(second.returncode, 0, second.stderr)
            for name in ("docker-compose.yml", ".env.example", "README.md"):
                self.assertEqual(
                    (first_dir / name).read_bytes(),
                    (second_dir / name).read_bytes(),
                )

    def test_invalid_versions_are_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            output_dir = Path(tmp) / "docker"
            for version in ("", "v", "../1.2.7", "1.2.7/evil", "1..2"):
                with self.subTest(version=version):
                    result = self.run_stager(version, output_dir)
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn("invalid release version", result.stderr)
            self.assertFalse(output_dir.exists())

    def test_env_template_drift_fails_loudly(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source_root = root / "source"
            source_root.mkdir()
            for name in (
                "docker-compose.web-server.yml",
                "docker.web-server.env.example",
            ):
                shutil.copy2(ROOT / name, source_root / name)
            env_path = source_root / "docker.web-server.env.example"
            env_path.write_text(
                env_path.read_text(encoding="utf-8").replace(
                    f"GONAVI_WEB_IMAGE={WEB_IMAGE_REPO}:latest",
                    "GONAVI_WEB_IMAGE=example.invalid/changed:latest",
                ),
                encoding="utf-8",
            )
            result = self.run_stager("1.2.7", root / "out", source_root)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("GONAVI_WEB_IMAGE", result.stderr)

    def test_linux_packaging_steps_stage_templates_before_tar(self) -> None:
        for workflow in (RELEASE_WORKFLOW, DEV_WORKFLOW):
            with self.subTest(workflow=workflow.name):
                source = workflow.read_text(encoding="utf-8")
                self.assertIn(
                    "python3 ../../tools/stage-docker-release-templates.py", source
                )
                self.assertIn('--version "$VERSION"', source)
                self.assertIn("--output-dir docker", source)
                package_step = source.index("name: Package Linux")
                rm_index = source.index("rm -rf docker", package_step)
                web_build_index = source.index(
                    'echo "📦 正在构建纯 Go 无头 Web Server', package_step
                )
                stage_index = source.index(
                    "python3 ../../tools/stage-docker-release-templates.py",
                    package_step,
                )
                tar_index = source.index(
                    'tar -czvf "$TAR_NAME" "$TARGET" "$WEB_TARGET" docker -C ../.. LICENSE NOTICE',
                    stage_index,
                )
                self.assertIn('WEB_ARCH="${PLATFORM##*/}"', source)
                self.assertIn('WEB_TARGET="gonavi-web-server-linux-${WEB_ARCH}"', source)
                self.assertIn('CGO_ENABLED=0 GOOS=linux GOARCH="$WEB_ARCH"', source)
                self.assertIn("go generate ./shared/i18n", source)
                self.assertIn(
                    'go build -trimpath -ldflags="-s -w -X GoNavi-Wails/internal/app.AppVersion=',
                    source,
                )
                self.assertNotIn('upx --best --lzma --force "$WEB_TARGET"', source)
                self.assertLess(web_build_index, stage_index)
                self.assertLess(rm_index, stage_index)
                self.assertLess(stage_index, tar_index)
                self.assertIn(
                    "python3 tools/stage-docker-release-templates.test.py", source
                )

        for workflow in (
            RELEASE_WORKFLOW,
            DEV_WORKFLOW,
            DEV_PUBLISH_WORKFLOW,
            PUBLISH_WORKFLOW,
        ):
            with self.subTest(no_extra_asset=workflow.name):
                source = workflow.read_text(encoding="utf-8")
                self.assertNotIn("DockerDeploy", source)
                self.assertNotIn("package-docker-release-assets.py", source)

        renderer = (ROOT / "tools" / "render-release-downloads.py").read_text(
            encoding="utf-8"
        )
        self.assertIn("Amd64 / Amd64-WebKit41 / Arm64 任一", renderer)
        self.assertIn("内已附带纯 Go 无头 Web Server 二进制", renderer)


if __name__ == "__main__":
    unittest.main()
