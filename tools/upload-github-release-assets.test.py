#!/usr/bin/env python3
"""Unit tests for throttled, retryable GitHub Release asset uploads."""

from __future__ import annotations

import http.server
import importlib.util
import json
import sys
import tempfile
import threading
import unittest
import urllib.parse
from pathlib import Path
from typing import Any, Mapping


ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "tools" / "upload-github-release-assets.py"
SPEC = importlib.util.spec_from_file_location("upload_github_release_assets", SCRIPT)
assert SPEC and SPEC.loader
MODULE = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = MODULE
SPEC.loader.exec_module(MODULE)


class FakeGitHubReleasesServer:
    """In-memory mock of the GitHub Releases & Assets API with pagination and fault injection."""

    def __init__(self) -> None:
        self.releases: dict[int, dict[str, Any]] = {}
        self.assets: dict[int, list[dict[str, Any]]] = {}
        self.next_release_id = 100
        self.next_asset_id = 1000
        self.upload_faults: dict[str, list[Any]] = {}
        self.calls: list[tuple[str, str]] = []

    def add_release(
        self,
        *,
        tag: str,
        draft: bool,
        assets: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        release_id = self.next_release_id
        self.next_release_id += 1
        release = {
            "id": release_id,
            "tag_name": tag,
            "name": f"GoNavi Driver Agents {tag}",
            "body": f"Notes for {tag}",
            "draft": draft,
            "prerelease": False,
            "upload_url": f"https://uploads.github.com/repos/Syngnat/GoNavi-DriverAgents/releases/{release_id}/assets{{?name,label}}",
        }
        self.releases[release_id] = release
        self.assets[release_id] = []
        for item in assets or []:
            asset = dict(item)
            asset.setdefault("id", self.next_asset_id)
            self.next_asset_id += 1
            asset.setdefault("state", "uploaded")
            self.assets[release_id].append(asset)
        return release

    def transport(
        self,
        method: str,
        url: str,
        headers: Mapping[str, str],
        payload: bytes | Path | None,
        timeout: float,
    ) -> Any:
        del headers, timeout
        self.calls.append((method, url))
        parsed = urllib.parse.urlparse(url)
        path = parsed.path
        query = urllib.parse.parse_qs(parsed.query)

        if parsed.netloc == "uploads.github.com" and method == "POST":
            return self._handle_upload(path, query, payload)

        if method == "GET" and "/releases/tags/" in path:
            tag = urllib.parse.unquote(path.rsplit("/releases/tags/", 1)[1])
            for release in self.releases.values():
                if release["tag_name"] == tag and not release["draft"]:
                    return self._json_response(200, release)
            return self._json_response(404, {"message": "Not Found"})

        if method == "GET" and path.endswith("/releases"):
            page = int(query.get("page", ["1"])[0])
            per_page = int(query.get("per_page", ["100"])[0])
            items = list(self.releases.values())
            start = (page - 1) * per_page
            return self._json_response(200, items[start : start + per_page])

        if method == "POST" and path.endswith("/releases"):
            assert isinstance(payload, (bytes, bytearray))
            body = json.loads(payload.decode("utf-8"))
            release = self.add_release(tag=body["tag_name"], draft=bool(body.get("draft", False)))
            release["name"] = body.get("name", "")
            release["body"] = body.get("body", "")
            release["prerelease"] = bool(body.get("prerelease", False))
            if "target_commitish" in body:
                release["target_commitish"] = body["target_commitish"]
            return self._json_response(201, release)

        if method == "GET" and path.endswith("/assets"):
            release_id = int(path.split("/releases/")[1].split("/assets")[0])
            page = int(query.get("page", ["1"])[0])
            per_page = int(query.get("per_page", ["100"])[0])
            items = self.assets.get(release_id, [])
            start = (page - 1) * per_page
            return self._json_response(200, items[start : start + per_page])

        if method == "DELETE" and "/releases/assets/" in path:
            asset_id = int(path.rsplit("/releases/assets/", 1)[1])
            for release_assets in self.assets.values():
                for idx, asset in enumerate(release_assets):
                    if asset["id"] == asset_id:
                        release_assets.pop(idx)
                        return MODULE.HttpResponse(204, {}, b"")
            return self._json_response(404, {"message": "Not Found"})

        if method == "PATCH" and "/releases/" in path:
            release_id = int(path.rsplit("/releases/", 1)[1])
            assert isinstance(payload, (bytes, bytearray))
            body = json.loads(payload.decode("utf-8"))
            release = self.releases[release_id]
            release["draft"] = bool(body.get("draft", release["draft"]))
            release["name"] = body.get("name", release["name"])
            release["body"] = body.get("body", release["body"])
            if "prerelease" in body:
                release["prerelease"] = bool(body["prerelease"])
            release["make_latest"] = body.get("make_latest")
            return self._json_response(200, release)

        raise AssertionError(f"Unexpected request: {method} {url}")

    def _handle_upload(self, path: str, query: dict[str, list[str]], payload: bytes | Path | None) -> Any:
        release_id = int(path.split("/releases/")[1].split("/assets")[0])
        name = query["name"][0]
        if self.upload_faults.get(name):
            fault = self.upload_faults[name].pop(0)
            if isinstance(fault, Exception):
                raise fault
            return fault

        for existing in self.assets[release_id]:
            if existing["name"] == name:
                return self._json_response(
                    422,
                    {"message": "Validation Failed", "errors": [{"code": "already_exists", "field": "name"}]},
                )

        assert isinstance(payload, Path)
        size = payload.stat().st_size
        asset = {
            "id": self.next_asset_id,
            "name": name,
            "size": size,
            "state": "uploaded",
        }
        self.next_asset_id += 1
        self.assets[release_id].append(asset)
        return self._json_response(201, asset)

    @staticmethod
    def _json_response(status: int, data: Any, headers: Mapping[str, str] | None = None) -> Any:
        return MODULE.HttpResponse(status, headers or {}, json.dumps(data).encode("utf-8"))


class UploadGitHubReleaseAssetsTests(unittest.TestCase):
    def _make_client(
        self,
        server: FakeGitHubReleasesServer,
        *,
        min_interval_seconds: float = 1.0,
        max_retries: int = 4,
    ) -> tuple[Any, list[float]]:
        sleeps: list[float] = []
        clock = [1000.0]

        def fake_monotonic() -> float:
            return clock[0]

        def fake_sleep(seconds: float) -> None:
            sleeps.append(seconds)
            clock[0] += seconds

        client = MODULE.GitHubReleaseClient(
            "Syngnat/GoNavi-DriverAgents",
            "test-token",
            min_interval_seconds=min_interval_seconds,
            max_retries=max_retries,
            transport=server.transport,
            sleep_fn=fake_sleep,
            monotonic_fn=fake_monotonic,
            time_fn=lambda: 1_700_000_000.0,
            log_fn=lambda _msg: None,
        )
        return client, sleeps

    def test_creates_draft_uploads_paginated_assets_and_publishes(self) -> None:
        server = FakeGitHubReleasesServer()
        client, sleeps = self._make_client(server, min_interval_seconds=1.0)
        with tempfile.TemporaryDirectory() as tmp:
            assets_dir = Path(tmp)
            # 205 files spans 3 GitHub API asset pages (100 + 100 + 5).
            for i in range(205):
                (assets_dir / f"driver-{i:03d}.zip").write_bytes(f"payload-{i}".encode("utf-8"))

            outcome = MODULE.sync_release_assets(
                client,
                tag="v1.2.6",
                title="GoNavi Driver Agents v1.2.6",
                notes="assets",
                assets_dir=assets_dir,
            )

        self.assertEqual(outcome, "published")
        release = next(iter(server.releases.values()))
        self.assertFalse(release["draft"])
        self.assertEqual(release["make_latest"], "true")
        self.assertEqual(len(server.assets[release["id"]]), 205)
        # 1 draft create + 205 uploads + 1 publish = 207 writes -> 206 throttle sleeps of 1.0s.
        self.assertEqual(len(sleeps), 206)
        self.assertTrue(all(abs(s - 1.0) < 1e-6 for s in sleeps))

    def test_retries_secondary_rate_limit_403_with_and_without_retry_after(self) -> None:
        server = FakeGitHubReleasesServer()
        server.upload_faults["opensearch-driver-agent-windows-amd64.zip"] = [
            MODULE.HttpResponse(
                403,
                {"Retry-After": "45"},
                b'{"message":"You have exceeded a secondary rate limit."}',
            ),
            MODULE.HttpResponse(
                403,
                {},
                b'{"message":"You have exceeded a secondary rate limit."}',
            ),
        ]
        client, sleeps = self._make_client(server, min_interval_seconds=0.0, max_retries=4)
        with tempfile.TemporaryDirectory() as tmp:
            assets_dir = Path(tmp)
            (assets_dir / "opensearch-driver-agent-windows-amd64.zip").write_bytes(b"zip-bytes")

            outcome = MODULE.sync_release_assets(
                client,
                tag="v1.2.6",
                title="GoNavi Driver Agents v1.2.6",
                notes="assets",
                assets_dir=assets_dir,
            )

        self.assertEqual(outcome, "published")
        # First retry honors Retry-After=45 (+5s buffer = 50s); second falls back to 60 * attempt(2) = 120s.
        self.assertEqual(sleeps, [50.0, 120.0])

    def test_non_rate_limit_403_fails_fast_and_keeps_release_draft(self) -> None:
        server = FakeGitHubReleasesServer()
        server.upload_faults["a.zip"] = [
            MODULE.HttpResponse(403, {}, b'{"message":"Resource not accessible by integration"}'),
        ]
        client, sleeps = self._make_client(server, min_interval_seconds=0.0, max_retries=4)
        with tempfile.TemporaryDirectory() as tmp:
            assets_dir = Path(tmp)
            (assets_dir / "a.zip").write_bytes(b"abc")

            with self.assertRaises(MODULE.GitHubApiError) as ctx:
                MODULE.sync_release_assets(
                    client,
                    tag="v1.2.6",
                    title="GoNavi Driver Agents v1.2.6",
                    notes="assets",
                    assets_dir=assets_dir,
                )

        self.assertEqual(ctx.exception.status, 403)
        self.assertEqual(sleeps, [])
        release = next(iter(server.releases.values()))
        self.assertTrue(release["draft"])

    def test_resumes_existing_draft_skipping_complete_and_repairing_corrupt_assets(self) -> None:
        server = FakeGitHubReleasesServer()
        draft = server.add_release(
            tag="v1.2.6",
            draft=True,
            assets=[
                {"name": "a.zip", "size": 5, "state": "uploaded"},
                {"name": "b.zip", "size": 999, "state": "uploaded"},
                {"name": "c.zip", "size": 4, "state": "starter"},
            ],
        )
        client, _ = self._make_client(server, min_interval_seconds=0.0)
        with tempfile.TemporaryDirectory() as tmp:
            assets_dir = Path(tmp)
            (assets_dir / "a.zip").write_bytes(b"12345")
            (assets_dir / "b.zip").write_bytes(b"1234")
            (assets_dir / "c.zip").write_bytes(b"1234")
            (assets_dir / "d.zip").write_bytes(b"123456")

            outcome = MODULE.sync_release_assets(
                client,
                tag="v1.2.6",
                title="GoNavi Driver Agents v1.2.6",
                notes="assets",
                assets_dir=assets_dir,
            )

        self.assertEqual(outcome, "published")
        self.assertFalse(draft["draft"])
        uploaded_names = [
            urllib.parse.parse_qs(urllib.parse.urlparse(url).query)["name"][0]
            for method, url in server.calls
            if method == "POST" and "uploads.github.com" in url
        ]
        # a.zip skipped; b.zip (size mismatch), c.zip (starter), d.zip (missing) uploaded.
        self.assertEqual(uploaded_names, ["b.zip", "c.zip", "d.zip"])
        by_name = {asset["name"]: asset for asset in server.assets[draft["id"]]}
        self.assertEqual({k: (v["size"], v["state"]) for k, v in by_name.items()}, {
            "a.zip": (5, "uploaded"),
            "b.zip": (4, "uploaded"),
            "c.zip": (4, "uploaded"),
            "d.zip": (6, "uploaded"),
        })

    def test_preserves_published_release_when_replace_existing_is_false(self) -> None:
        server = FakeGitHubReleasesServer()
        release = server.add_release(
            tag="v1.2.6",
            draft=False,
            assets=[{"name": "old.zip", "size": 3, "state": "uploaded"}],
        )
        client, _ = self._make_client(server, min_interval_seconds=0.0)
        with tempfile.TemporaryDirectory() as tmp:
            assets_dir = Path(tmp)
            (assets_dir / "new.zip").write_bytes(b"new-bytes")

            outcome = MODULE.sync_release_assets(
                client,
                tag="v1.2.6",
                title="GoNavi Driver Agents v1.2.6",
                notes="assets",
                assets_dir=assets_dir,
                replace_existing=False,
            )

        self.assertEqual(outcome, "preserved")
        self.assertEqual([a["name"] for a in server.assets[release["id"]]], ["old.zip"])

    def test_replaces_published_release_assets_when_replace_existing_is_true(self) -> None:
        server = FakeGitHubReleasesServer()
        release = server.add_release(
            tag="v1.2.6",
            draft=False,
            assets=[{"name": "a.zip", "size": 5, "state": "uploaded"}],
        )
        client, _ = self._make_client(server, min_interval_seconds=0.0)
        with tempfile.TemporaryDirectory() as tmp:
            assets_dir = Path(tmp)
            (assets_dir / "a.zip").write_bytes(b"12345")
            (assets_dir / "b.zip").write_bytes(b"678")

            outcome = MODULE.sync_release_assets(
                client,
                tag="v1.2.6",
                title="GoNavi Driver Agents v1.2.6",
                notes="assets",
                assets_dir=assets_dir,
                replace_existing=True,
            )

        self.assertEqual(outcome, "replaced")
        self.assertEqual(len(server.releases), 1)
        by_name = {asset["name"]: asset["size"] for asset in server.assets[release["id"]]}
        self.assertEqual(by_name, {"a.zip": 5, "b.zip": 3})

    def test_recovers_from_422_already_exists_after_timeout(self) -> None:
        server = FakeGitHubReleasesServer()
        draft = server.add_release(tag="v1.2.6", draft=True)
        # Simulate a previous timed-out upload that actually persisted on the server.
        server.upload_faults["a.zip"] = [
            TimeoutError("read timed out"),
        ]
        # Pre-seed an orphan starter asset after the first call fails.
        original_transport = server.transport

        def transport_with_orphan(method: str, url: str, headers: Mapping[str, str], payload: Any, timeout: float) -> Any:
            try:
                return original_transport(method, url, headers, payload, timeout)
            except TimeoutError:
                server.assets[draft["id"]].append(
                    {"id": 9999, "name": "a.zip", "size": 1, "state": "starter"}
                )
                raise

        client = MODULE.GitHubReleaseClient(
            "Syngnat/GoNavi-DriverAgents",
            "test-token",
            min_interval_seconds=0.0,
            max_retries=2,
            transport=transport_with_orphan,
            sleep_fn=lambda _s: None,
            monotonic_fn=lambda: 0.0,
            time_fn=lambda: 0.0,
            log_fn=lambda _msg: None,
        )
        with tempfile.TemporaryDirectory() as tmp:
            assets_dir = Path(tmp)
            (assets_dir / "a.zip").write_bytes(b"hello-world")

            outcome = MODULE.sync_release_assets(
                client,
                tag="v1.2.6",
                title="GoNavi Driver Agents v1.2.6",
                notes="assets",
                assets_dir=assets_dir,
            )

        self.assertEqual(outcome, "published")
        self.assertEqual(server.assets[draft["id"]][0]["size"], 11)
        self.assertEqual(server.assets[draft["id"]][0]["state"], "uploaded")

    def test_default_transport_streams_file_payload_over_http(self) -> None:
        received: dict[str, Any] = {}

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length", "0"))
                received["length"] = length
                received["body"] = self.rfile.read(length)
                received["content_type"] = self.headers.get("Content-Type")
                self.send_response(201)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"id":1,"state":"uploaded"}')

            def log_message(self, format: str, *args: Any) -> None:
                del format, args

        httpd = http.server.HTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        try:
            with tempfile.TemporaryDirectory() as tmp:
                file_path = Path(tmp) / "sample.bin"
                file_path.write_bytes(b"streamed-binary-data")
                url = f"http://127.0.0.1:{httpd.server_port}/upload?name=sample.bin"
                resp = MODULE.default_transport(
                    "POST",
                    url,
                    {"Content-Type": "application/octet-stream"},
                    file_path,
                    10.0,
                )
        finally:
            httpd.shutdown()
            httpd.server_close()

        self.assertEqual(resp.status, 201)
        self.assertEqual(received["length"], 20)
        self.assertEqual(received["body"], b"streamed-binary-data")
        self.assertEqual(received["content_type"], "application/octet-stream")

    def test_creates_and_publishes_prerelease_without_marking_latest(self) -> None:
        server = FakeGitHubReleasesServer()
        client, _ = self._make_client(server, min_interval_seconds=0.0)
        with tempfile.TemporaryDirectory() as tmp:
            assets_dir = Path(tmp)
            (assets_dir / "driver-a.zip").write_bytes(b"payload-a")

            outcome = MODULE.sync_release_assets(
                client,
                tag="dev-latest",
                title="GoNavi Driver Agents (dev-237cd53)",
                notes="dev notes",
                assets_dir=assets_dir,
                prerelease=True,
                latest=True,
            )

        self.assertEqual(outcome, "published")
        release = next(iter(server.releases.values()))
        self.assertFalse(release["draft"])
        self.assertTrue(release["prerelease"])
        self.assertEqual(release["make_latest"], "false")

    def test_target_commitish_is_forwarded_to_create_release_payload(self) -> None:
        # assets-only 仓库的 dev-latest tag 必须指向新 commit，否则 release
        # created_at 是旧的，/releases 页面按创建时间排序就排不到最上面。
        server = FakeGitHubReleasesServer()
        client, _ = self._make_client(server, min_interval_seconds=0.0)
        with tempfile.TemporaryDirectory() as tmp:
            assets_dir = Path(tmp)
            (assets_dir / "driver-a.zip").write_bytes(b"payload-a")

            outcome = MODULE.sync_release_assets(
                client,
                tag="dev-latest",
                title="GoNavi Driver Agents (dev-237cd53)",
                notes="dev notes",
                assets_dir=assets_dir,
                prerelease=True,
                latest=True,
                target_commitish="dev",
            )

        self.assertEqual(outcome, "published")
        release = next(iter(server.releases.values()))
        self.assertEqual(release.get("target_commitish"), "dev")

        # 不传时不应出现该字段（保持旧行为）
        server2 = FakeGitHubReleasesServer()
        client2, _ = self._make_client(server2, min_interval_seconds=0.0)
        with tempfile.TemporaryDirectory() as tmp:
            assets_dir = Path(tmp)
            (assets_dir / "driver-a.zip").write_bytes(b"payload-a")
            MODULE.sync_release_assets(
                client2,
                tag="dev-latest",
                title="t",
                notes="n",
                assets_dir=assets_dir,
                prerelease=True,
                latest=False,
            )
        release2 = next(iter(server2.releases.values()))
        self.assertNotIn("target_commitish", release2)

    def test_dev_publish_pins_driver_tag_to_marker_branch(self) -> None:
        workflow = (ROOT / ".github" / "workflows" / "dev-publish.yml").read_text(encoding="utf-8")
        marker_script = (ROOT / "tools" / "advance-driver-agents-marker.sh").read_text(encoding="utf-8")
        # 先推 marker 分支，再让 dev-latest tag 指向它
        self.assertIn("- name: Advance DriverAgents dev marker branch", workflow)
        self.assertIn("bash tools/advance-driver-agents-marker.sh", workflow)
        self.assertIn("http.extraheader=", marker_script)
        self.assertNotIn("x-access-token:${DRIVER_TOKEN}@", marker_script)
        self.assertIn("push --force origin dev", marker_script)
        self.assertIn("--target-commitish dev", workflow)
        marker_idx = workflow.index("- name: Advance DriverAgents dev marker branch")
        create_idx = workflow.index("- name: Create Dev Driver Agents Pre-release")
        self.assertLess(marker_idx, create_idx)

    def test_release_workflow_uses_throttled_uploader(self) -> None:
        workflow = (ROOT / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
        self.assertIn("upload-github-release-assets.py", workflow)
        self.assertNotIn('gh release create "$RELEASE_TAG" "${DRIVER_RELEASE_ASSETS[@]}"', workflow)

    def test_dev_build_workflow_uses_throttled_uploader_and_safe_reset_order(self) -> None:
        # dev 渠道的发布阶段已拆到 dev-publish.yml。
        workflow = "\n".join(
            (ROOT / path).read_text(encoding="utf-8")
            for path in (".github/workflows/dev-build.yml", ".github/workflows/dev-publish.yml")
        )
        self.assertIn("python3 tools/upload-github-release-assets.test.py", workflow)
        self.assertIn("python3 tools/upload-github-release-assets.py", workflow)
        self.assertIn("--prerelease", workflow)
        self.assertIn("--no-latest", workflow)
        self.assertNotIn('gh release create dev-latest "${DRIVER_RELEASE_ASSETS[@]}"', workflow)
        driver_create_idx = workflow.index("- name: Create Dev Driver Agents Pre-release")
        app_reset_idx = workflow.index("- name: Reset Previous Dev Release")
        self.assertLess(
            driver_create_idx,
            app_reset_idx,
            "Driver pre-release upload must succeed before resetting the main app dev-latest release",
        )
        driver_reset_section = workflow.split("- name: Reset Previous Driver Dev Release", 1)[1].split(
            "- name: Create Dev Driver Agents Pre-release", 1
        )[0]
        self.assertIn("release.draft", driver_reset_section)
        self.assertIn("context.sha", driver_reset_section)

    def test_publish_workflow_validates_manual_release_on_main_and_waits_for_completion(self) -> None:
        workflow = (ROOT / ".github" / "workflows" / "publish-release.yml").read_text(encoding="utf-8")
        self.assertIn("trustedManualBranches", workflow)
        self.assertIn("[repository.data.default_branch, 'main']", workflow)
        self.assertIn("waitForRunCompletion", workflow)


if __name__ == "__main__":
    unittest.main()
