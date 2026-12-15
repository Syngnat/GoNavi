#!/usr/bin/env python3
"""Tests for the GHCR image tag verification gate."""

from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit


ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "tools" / "verify-ghcr-image-tag.py"
RELEASE_WORKFLOW = ROOT / ".github" / "workflows" / "release.yml"
DEV_BUILD_WORKFLOW = ROOT / ".github" / "workflows" / "dev-build.yml"
PUBLISH_WORKFLOW = ROOT / ".github" / "workflows" / "publish-release.yml"
CLI_TEST = ROOT / "tools" / "cli-release-assets.test.py"


def load_script():
    spec = importlib.util.spec_from_file_location("verify_ghcr_image_tag", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


class VerifyGhcrImageTagTest(unittest.TestCase):
    def test_parse_image_reference(self) -> None:
        module = load_script()
        self.assertEqual(
            module.parse_image_reference(
                "ghcr.io/syngnat/gonavi-web-server:1.2.7"
            ),
            ("ghcr.io", "syngnat/gonavi-web-server", "1.2.7"),
        )
        for invalid in (
            "ghcr.io/syngnat/gonavi-web-server",
            "docker.io/syngnat/gonavi-web-server:1.2.7",
            "ghcr.io/Syngnat/GoNavi:1.2.7",
            "ghcr.io/../evil:1.2.7",
            "ghcr.io/syngnat/gonavi-web-server:",
        ):
            with self.subTest(invalid=invalid):
                with self.assertRaises(module.VerifyError):
                    module.parse_image_reference(invalid)

    def test_manifest_platforms_ignores_unknown_attestations(self) -> None:
        module = load_script()
        manifest = {
            "manifests": [
                {"platform": {"os": "linux", "architecture": "amd64"}},
                {"platform": {"os": "linux", "architecture": "arm64"}},
                {"platform": {"os": "unknown", "architecture": "unknown"}},
                {"platform": {"os": "linux", "architecture": "arm"}},
            ]
        }
        self.assertEqual(
            module.manifest_platforms(manifest),
            {"linux/amd64", "linux/arm64", "linux/arm"},
        )
        self.assertEqual(module.manifest_platforms({"config": {}}), set())

    def test_verify_image_against_local_registry(self) -> None:
        with LocalGhcrServer() as server:
            result = self.run_script(server.base_url)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("linux/amd64", result.stdout)
            self.assertIn("linux/arm64", result.stdout)
            self.assertIn("Bearer test-token", server.authorizations)
            self.assertIn("service=ghcr.io", server.token_queries[0])
            self.assertIn(
                "scope=repository%3Asyngnat%2Fgonavi-web-server%3Apull",
                server.token_queries[0],
            )

    def test_verify_image_fails_when_platform_is_missing(self) -> None:
        with LocalGhcrServer(platforms=[("linux", "amd64")]) as server:
            result = self.run_script(server.base_url)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("missing required platforms: linux/arm64", result.stderr)

    def test_verify_image_reports_missing_tag(self) -> None:
        with LocalGhcrServer(manifest_status=404) as server:
            result = self.run_script(server.base_url)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("image tag not found in GHCR", result.stderr)
            self.assertIn("HTTP 404", result.stderr)

    def test_publish_workflow_gates_draft_publish_on_ghcr_image(self) -> None:
        publish = PUBLISH_WORKFLOW.read_text(encoding="utf-8")
        release = RELEASE_WORKFLOW.read_text(encoding="utf-8")
        dev_build = DEV_BUILD_WORKFLOW.read_text(encoding="utf-8")
        cli_test = CLI_TEST.read_text(encoding="utf-8")

        self.assertIn("name: Verify web-server image manifest in GHCR", publish)
        self.assertIn("tools/verify-ghcr-image-tag.py", publish)
        self.assertIn(
            '--image "ghcr.io/syngnat/gonavi-web-server:${version}"', publish
        )
        self.assertIn("if [ ! -f tools/verify-ghcr-image-tag.py ]; then", publish)
        gate_index = publish.index("name: Verify web-server image manifest in GHCR")
        publish_index = publish.index("name: Publish validated draft")
        self.assertLess(gate_index, publish_index)
        for workflow in (release, dev_build):
            self.assertIn("python3 tools/verify-ghcr-image-tag.test.py", workflow)
        self.assertIn('"Verify web-server image manifest in GHCR"', cli_test)

    def run_script(self, registry_base: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            [
                sys.executable,
                str(SCRIPT),
                "--image",
                "ghcr.io/syngnat/gonavi-web-server:1.2.7",
                "--registry-base",
                registry_base,
                "--attempts",
                "1",
                "--timeout",
                "5",
            ],
            capture_output=True,
            text=True,
            encoding="utf-8",
        )


class LocalGhcrServer:
    def __init__(
        self,
        *,
        platforms: list[tuple[str, str]] | None = None,
        manifest_status: int = 200,
    ) -> None:
        self.platforms = platforms or [("linux", "amd64"), ("linux", "arm64")]
        self.manifest_status = manifest_status
        self.authorizations: list[str] = []
        self.token_queries: list[str] = []
        self.server: ThreadingHTTPServer | None = None
        self.thread: threading.Thread | None = None
        self.base_url = ""

    def __enter__(self) -> "LocalGhcrServer":
        owner = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: object) -> None:
                pass

            def do_GET(self) -> None:  # noqa: N802
                parsed = urlsplit(self.path)
                if parsed.path == "/token":
                    owner.token_queries.append(parsed.query)
                    self.respond(200, {"token": "test-token"})
                    return
                if parsed.path == "/v2/syngnat/gonavi-web-server/manifests/1.2.7":
                    owner.authorizations.append(self.headers.get("Authorization", ""))
                    if owner.manifest_status != 200:
                        self.respond(owner.manifest_status, {"errors": [{"code": "MANIFEST_UNKNOWN"}]})
                        return
                    self.respond(
                        200,
                        {
                            "manifests": [
                                {"platform": {"os": os_name, "architecture": arch}}
                                for os_name, arch in owner.platforms
                            ]
                            + [{"platform": {"os": "unknown", "architecture": "unknown"}}]
                        },
                    )
                    return
                self.respond(404, {"error": "not found"})

            def respond(self, status: int, payload: dict) -> None:
                body = json.dumps(payload).encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.base_url = f"http://127.0.0.1:{self.server.server_address[1]}"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        return self

    def __exit__(self, *args: object) -> None:
        assert self.server is not None
        self.server.shutdown()
        self.server.server_close()
        if self.thread is not None:
            self.thread.join(timeout=5)


if __name__ == "__main__":
    unittest.main()
