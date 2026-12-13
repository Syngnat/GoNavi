#!/usr/bin/env python3

from __future__ import annotations

import hashlib
import http.server
import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
PULL_SCRIPT = ROOT / "tools" / "edge-pull-from-origin.py"


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


class RangeStaticHandler(http.server.BaseHTTPRequestHandler):
    files: dict[str, bytes] = {}
    range_requests: list[str] = []
    get_requests: list[str] = []

    def log_message(self, format: str, *args: object) -> None:
        return

    def do_HEAD(self) -> None:
        key = self.path.lstrip("/")
        payload = self.files.get(key)
        if payload is None:
            self.send_response(404)
            self.end_headers()
            return
        self.send_response(200)
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Accept-Ranges", "bytes")
        self.end_headers()

    def do_GET(self) -> None:
        key = self.path.lstrip("/")
        payload = self.files.get(key)
        if payload is None:
            self.send_response(404)
            self.end_headers()
            return
        self.get_requests.append(key)
        range_header = self.headers.get("Range")
        if range_header and range_header.startswith("bytes="):
            self.range_requests.append(f"{key}:{range_header}")
            start_str, end_str = range_header.removeprefix("bytes=").split("-", 1)
            start = int(start_str)
            end = int(end_str) if end_str else len(payload) - 1
            chunk = payload[start : end + 1]
            self.send_response(206)
            self.send_header("Content-Length", str(len(chunk)))
            self.send_header("Content-Range", f"bytes {start}-{end}/{len(payload)}")
            self.send_header("Accept-Ranges", "bytes")
            self.end_headers()
            self.wfile.write(chunk)
            return
        self.send_response(200)
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Accept-Ranges", "bytes")
        self.end_headers()
        self.wfile.write(payload)


class EdgePullFromOriginTest(unittest.TestCase):
    def run_pull(
        self,
        root: Path,
        staging: Path,
        source_url: str,
        *,
        allow_http: bool = True,
        extra: list[str] | None = None,
    ) -> subprocess.CompletedProcess[str]:
        cmd = [
            sys.executable,
            str(PULL_SCRIPT),
            "--root",
            str(root),
            "--staging-dir",
            str(staging),
            "--source-base-url",
            source_url,
        ]
        if allow_http:
            cmd.append("--allow-http-for-test")
        if extra:
            cmd.extend(extra)
        return subprocess.run(cmd, text=True, capture_output=True, check=False, timeout=30)

    def test_reuses_local_matching_assets_and_pulls_missing_files_with_parallel_ranges(self) -> None:
        reused_bytes = b"already-installed-driver-archive" * 100
        small_bytes = b"small-new-release-manifest"
        large_bytes = os.urandom(9 * 1024 * 1024 + 137)

        reused_rel = "drivers/dev/releases/download/dev-new/mysql-driver.zip"
        small_rel = "gonavi/dev/releases/latest/latest-dev.json"
        large_rel = "gonavi/dev/releases/download/dev-new/GoNavi-large.zip"

        RangeStaticHandler.files = {
            reused_rel: reused_bytes,
            small_rel: small_bytes,
            large_rel: large_bytes,
        }
        RangeStaticHandler.range_requests = []
        RangeStaticHandler.get_requests = []

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), RangeStaticHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                (root / ".gonavi-mirror-root").write_text("gonavi-download-mirror-v1\n", encoding="utf-8")
                old_driver = root / "drivers/dev/releases/download/dev-old/mysql-driver.zip"
                old_driver.parent.mkdir(parents=True)
                old_driver.write_bytes(reused_bytes)

                staging = root / ".incoming" / "dev-test-1"
                staging.mkdir(parents=True)
                (staging / "SHA256SUMS").write_text(
                    "\n".join(
                        [
                            f"{sha256_bytes(reused_bytes)}  {reused_rel}",
                            f"{sha256_bytes(small_bytes)}  {small_rel}",
                            f"{sha256_bytes(large_bytes)}  {large_rel}",
                        ]
                    )
                    + "\n",
                    encoding="ascii",
                )

                port = server.server_address[1]
                result = self.run_pull(root, staging, f"http://127.0.0.1:{port}", extra=["--range-workers", "4"])
                self.assertEqual(result.returncode, 0, result.stderr)
                summary = json.loads(result.stdout)
                self.assertTrue(summary["ok"])
                self.assertEqual(summary["reusedFiles"], 1)
                self.assertEqual(summary["reusedBytes"], len(reused_bytes))
                self.assertEqual(summary["downloadedFiles"], 2)
                self.assertEqual(summary["downloadedBytes"], len(small_bytes) + len(large_bytes))

                self.assertEqual((staging / "payload" / reused_rel).read_bytes(), reused_bytes)
                self.assertEqual((staging / "payload" / small_rel).read_bytes(), small_bytes)
                self.assertEqual((staging / "payload" / large_rel).read_bytes(), large_bytes)
                self.assertNotIn(reused_rel, RangeStaticHandler.get_requests)
                self.assertEqual(
                    sum(1 for entry in RangeStaticHandler.range_requests if entry.startswith(f"{large_rel}:")),
                    4,
                )
        finally:
            server.shutdown()
            server.server_close()

    def test_rejects_sha256_mismatch_and_plaintext_http_by_default(self) -> None:
        payload = b"corrupted-remote-payload"
        rel = "gonavi/releases/download/v1.0.0/GoNavi.zip"
        RangeStaticHandler.files = {rel: payload}
        RangeStaticHandler.range_requests = []
        RangeStaticHandler.get_requests = []

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), RangeStaticHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                (root / ".gonavi-mirror-root").write_text("gonavi-download-mirror-v1\n", encoding="utf-8")
                staging = root / ".incoming" / "stable-test-1"
                staging.mkdir(parents=True)
                (staging / "SHA256SUMS").write_text(
                    f"{'0' * 64}  {rel}\n",
                    encoding="ascii",
                )
                port = server.server_address[1]

                http_rejected = self.run_pull(root, staging, f"http://127.0.0.1:{port}", allow_http=False)
                self.assertNotEqual(http_rejected.returncode, 0)
                self.assertIn("invalid source base URL", http_rejected.stderr)

                sha_rejected = self.run_pull(root, staging, f"http://127.0.0.1:{port}", allow_http=True)
                self.assertNotEqual(sha_rejected.returncode, 0)
                self.assertIn("sha256 mismatch", sha_rejected.stderr)
                self.assertFalse((staging / "payload" / rel).exists())
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
