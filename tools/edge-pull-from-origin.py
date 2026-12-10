#!/usr/bin/env python3
"""Populate a staged GoNavi edge release by pulling verified assets from a primary HTTPS origin.

The pull helper runs as the restricted deploy user (no root needed), writes only
inside `<root>/.incoming/<generation>/payload`, reuses already-present local
assets with matching SHA-256 digests, and fetches missing files over strict
HTTPS using multi-range concurrency for large archives.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import hashlib
import json
import os
import re
import shutil
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path


MARKER = "gonavi-download-mirror-v1"
SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
USER_AGENT = "GoNavi-EdgePull/1"
RANGE_THRESHOLD_BYTES = 8 * 1024 * 1024
MAX_RETRIES = 4
REQUEST_TIMEOUT_SECONDS = 90


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--staging-dir", type=Path, required=True)
    parser.add_argument("--source-base-url", required=True)
    parser.add_argument("--file-workers", type=int, default=4)
    parser.add_argument("--range-workers", type=int, default=8)
    parser.add_argument(
        "--allow-http-for-test",
        action="store_true",
        help=argparse.SUPPRESS,
    )
    return parser.parse_args()


def fail(message: str) -> None:
    raise ValueError(message)


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def validate_base_url(raw_url: str, *, allow_http: bool) -> str:
    cleaned = raw_url.strip().rstrip("/")
    parsed = urllib.parse.urlsplit(cleaned)
    allowed_schemes = ("https", "http") if allow_http else ("https",)
    if (
        parsed.scheme not in allowed_schemes
        or not parsed.netloc
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
    ):
        fail(f"invalid source base URL: {raw_url!r}")
    return cleaned


def validate_relative_path(raw_path: str) -> str:
    if (
        not raw_path
        or raw_path.startswith("/")
        or raw_path.endswith("/")
        or "\\" in raw_path
        or "\x00" in raw_path
    ):
        fail(f"invalid payload relative path: {raw_path!r}")
    parts = raw_path.split("/")
    if any(part in {"", ".", ".."} for part in parts):
        fail(f"invalid payload relative path segment: {raw_path!r}")
    if parts[0] not in {"gonavi", "drivers"}:
        fail(f"unsupported payload namespace: {raw_path!r}")
    return raw_path


def parse_checksums(path: Path) -> list[tuple[str, str]]:
    entries: list[tuple[str, str]] = []
    seen: set[str] = set()
    for line_number, raw_line in enumerate(path.read_text(encoding="ascii").splitlines(), start=1):
        if not raw_line.strip():
            continue
        parts = raw_line.split("  ", 1)
        if len(parts) != 2:
            fail(f"malformed SHA256SUMS line {line_number}")
        digest, rel_path = parts[0].strip().lower(), parts[1].strip()
        if not SHA256_RE.fullmatch(digest):
            fail(f"invalid sha256 on SHA256SUMS line {line_number}")
        validate_relative_path(rel_path)
        if rel_path in seen:
            fail(f"duplicate path in SHA256SUMS: {rel_path}")
        seen.add(rel_path)
        entries.append((rel_path, digest))
    if not entries:
        fail("SHA256SUMS contains no entries")
    return entries


def index_existing_files_by_name(root: Path) -> dict[str, list[Path]]:
    index: dict[str, list[Path]] = {}
    for namespace in ("gonavi", "drivers"):
        base = root / namespace
        if not base.is_dir():
            continue
        for current_root, _, filenames in os.walk(base):
            current = Path(current_root)
            for name in filenames:
                index.setdefault(name, []).append(current / name)
    return index


def try_reuse_local_file(
    *,
    destination: Path,
    expected_sha256: str,
    existing_by_name: dict[str, list[Path]],
    digest_cache: dict[Path, str],
    cache_lock: threading.Lock,
) -> int | None:
    if destination.is_file() and sha256_file(destination) == expected_sha256:
        os.chmod(destination, 0o644)
        return destination.stat().st_size

    candidates = existing_by_name.get(destination.name, ())
    for candidate in candidates:
        if not candidate.is_file():
            continue
        with cache_lock:
            cached = digest_cache.get(candidate)
        if cached is None:
            try:
                cached = sha256_file(candidate)
            except OSError:
                continue
            with cache_lock:
                digest_cache[candidate] = cached
        if cached != expected_sha256:
            continue
        destination.parent.mkdir(parents=True, exist_ok=True)
        temp_path = destination.with_name(f".{destination.name}.reuse-{os.getpid()}-{threading.get_ident()}.tmp")
        try:
            shutil.copyfile(candidate, temp_path)
            os.chmod(temp_path, 0o644)
            os.replace(temp_path, destination)
            return destination.stat().st_size
        except OSError:
            if temp_path.exists():
                temp_path.unlink(missing_ok=True)
            raise
    return None


def probe_remote_file(url: str) -> tuple[int | None, bool]:
    for attempt in range(1, MAX_RETRIES + 1):
        req = urllib.request.Request(
            url,
            method="HEAD",
            headers={"User-Agent": USER_AGENT, "Cache-Control": "no-cache"},
        )
        try:
            with urllib.request.urlopen(req, timeout=REQUEST_TIMEOUT_SECONDS) as resp:
                length_header = resp.headers.get("Content-Length")
                accept_ranges = (resp.headers.get("Accept-Ranges") or "").lower()
                size = int(length_header) if length_header and length_header.isdigit() else None
                return size, "bytes" in accept_ranges
        except (OSError, urllib.error.URLError) as exc:
            if attempt == MAX_RETRIES:
                raise RuntimeError(f"HEAD failed for {url}: {exc}") from exc
            time.sleep(min(2 * attempt, 10))
    return None, False


def download_single_stream(url: str, temp_path: Path) -> None:
    for attempt in range(1, MAX_RETRIES + 1):
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        try:
            with urllib.request.urlopen(req, timeout=REQUEST_TIMEOUT_SECONDS) as resp:
                with temp_path.open("wb") as handle:
                    shutil.copyfileobj(resp, handle, length=1024 * 1024)
            return
        except (OSError, urllib.error.URLError) as exc:
            if attempt == MAX_RETRIES:
                raise RuntimeError(f"download failed for {url}: {exc}") from exc
            time.sleep(min(2 * attempt, 10))


def download_range_part(url: str, start: int, end: int, part_path: Path) -> int:
    expected = end - start + 1
    for attempt in range(1, MAX_RETRIES + 1):
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": USER_AGENT,
                "Range": f"bytes={start}-{end}",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=REQUEST_TIMEOUT_SECONDS) as resp:
                if resp.status != 206:
                    raise RuntimeError(f"expected HTTP 206 for range {start}-{end}, got {resp.status}")
                with part_path.open("wb") as handle:
                    shutil.copyfileobj(resp, handle, length=256 * 1024)
            actual = part_path.stat().st_size
            if actual != expected:
                raise RuntimeError(
                    f"range {start}-{end} size mismatch: expected {expected}, got {actual}"
                )
            return actual
        except (OSError, urllib.error.URLError, RuntimeError) as exc:
            part_path.unlink(missing_ok=True)
            if attempt == MAX_RETRIES:
                raise RuntimeError(f"range download failed for {url} ({start}-{end}): {exc}") from exc
            time.sleep(min(2 * attempt, 10))
    raise AssertionError("unreachable")


def download_parallel_ranges(url: str, size: int, temp_path: Path, range_workers: int) -> None:
    workers = max(2, min(range_workers, 16))
    chunk = (size + workers - 1) // workers
    ranges: list[tuple[int, int, Path]] = []
    for index in range(workers):
        start = index * chunk
        if start >= size:
            break
        end = min(size - 1, start + chunk - 1)
        part_path = temp_path.with_name(f"{temp_path.name}.part{index}")
        ranges.append((start, end, part_path))

    try:
        with concurrent.futures.ThreadPoolExecutor(max_workers=len(ranges)) as executor:
            futures = [
                executor.submit(download_range_part, url, start, end, part_path)
                for start, end, part_path in ranges
            ]
            for future in concurrent.futures.as_completed(futures):
                future.result()

        with temp_path.open("wb") as output:
            for _, _, part_path in ranges:
                with part_path.open("rb") as part_handle:
                    shutil.copyfileobj(part_handle, output, length=1024 * 1024)
    finally:
        for _, _, part_path in ranges:
            part_path.unlink(missing_ok=True)


def fetch_verified_file(
    *,
    source_base_url: str,
    rel_path: str,
    destination: Path,
    expected_sha256: str,
    range_workers: int,
) -> int:
    quoted_path = "/".join(urllib.parse.quote(segment, safe="") for segment in rel_path.split("/"))
    url = f"{source_base_url}/{quoted_path}"
    destination.parent.mkdir(parents=True, exist_ok=True)
    temp_path = destination.with_name(f".{destination.name}.pull-{os.getpid()}-{threading.get_ident()}.tmp")
    try:
        size, supports_ranges = probe_remote_file(url)
        if size is not None and supports_ranges and size >= RANGE_THRESHOLD_BYTES and range_workers > 1:
            try:
                download_parallel_ranges(url, size, temp_path, range_workers)
            except RuntimeError:
                temp_path.unlink(missing_ok=True)
                download_single_stream(url, temp_path)
        else:
            download_single_stream(url, temp_path)

        actual_sha = sha256_file(temp_path)
        if actual_sha != expected_sha256:
            fail(
                f"sha256 mismatch for {rel_path}: expected {expected_sha256}, got {actual_sha}"
            )
        if size is not None and temp_path.stat().st_size != size:
            fail(
                f"size mismatch for {rel_path}: expected {size}, got {temp_path.stat().st_size}"
            )
        os.chmod(temp_path, 0o644)
        os.replace(temp_path, destination)
        return destination.stat().st_size
    finally:
        temp_path.unlink(missing_ok=True)


def pull_staging_payload(args: argparse.Namespace) -> dict[str, object]:
    root = args.root.resolve()
    if not root.is_absolute() or root == Path(root.anchor):
        fail("mirror root must be an absolute non-root path")
    marker_path = root / ".gonavi-mirror-root"
    if not marker_path.is_file() or marker_path.read_text(encoding="utf-8", errors="replace").strip() != MARKER:
        fail("mirror root marker is missing or invalid")

    staging = args.staging_dir.resolve()
    incoming = (root / ".incoming").resolve()
    try:
        staging.relative_to(incoming)
    except ValueError:
        fail(f"staging directory must stay below {incoming}: {staging}")
    if staging == incoming or not staging.is_dir():
        fail(f"staging directory does not exist: {staging}")

    checksums_path = staging / "SHA256SUMS"
    if not checksums_path.is_file():
        fail(f"missing staging SHA256SUMS: {checksums_path}")

    source_base_url = validate_base_url(args.source_base_url, allow_http=args.allow_http_for_test)
    if args.file_workers < 1 or args.file_workers > 8:
        fail("--file-workers must be between 1 and 8")
    if args.range_workers < 1 or args.range_workers > 16:
        fail("--range-workers must be between 1 and 16")

    entries = parse_checksums(checksums_path)
    payload_dir = staging / "payload"
    payload_dir.mkdir(parents=True, exist_ok=True)
    existing_by_name = index_existing_files_by_name(root)
    digest_cache: dict[Path, str] = {}
    cache_lock = threading.Lock()

    started = time.monotonic()
    reused_files = 0
    reused_bytes = 0
    pending: list[tuple[str, str, Path]] = []
    for rel_path, expected_sha in entries:
        destination = payload_dir / rel_path
        reused_size = try_reuse_local_file(
            destination=destination,
            expected_sha256=expected_sha,
            existing_by_name=existing_by_name,
            digest_cache=digest_cache,
            cache_lock=cache_lock,
        )
        if reused_size is not None:
            reused_files += 1
            reused_bytes += reused_size
        else:
            pending.append((rel_path, expected_sha, destination))

    downloaded_files = 0
    downloaded_bytes = 0
    progress_lock = threading.Lock()

    def run_fetch(item: tuple[str, str, Path]) -> int:
        rel_path, expected_sha, destination = item
        size = fetch_verified_file(
            source_base_url=source_base_url,
            rel_path=rel_path,
            destination=destination,
            expected_sha256=expected_sha,
            range_workers=args.range_workers,
        )
        with progress_lock:
            nonlocal downloaded_files, downloaded_bytes
            downloaded_files += 1
            downloaded_bytes += size
            if downloaded_files == len(pending) or downloaded_files % 10 == 0:
                print(
                    f"[edge-pull] downloaded {downloaded_files}/{len(pending)} files "
                    f"({downloaded_bytes / (1024 * 1024):.1f} MiB)",
                    file=sys.stderr,
                    flush=True,
                )
        return size

    if pending:
        with concurrent.futures.ThreadPoolExecutor(max_workers=args.file_workers) as executor:
            futures = [executor.submit(run_fetch, item) for item in pending]
            for future in concurrent.futures.as_completed(futures):
                future.result()

    elapsed = max(time.monotonic() - started, 0.001)
    effective_mbps = downloaded_bytes * 8 / elapsed / 1_000_000
    return {
        "ok": True,
        "totalFiles": len(entries),
        "reusedFiles": reused_files,
        "reusedBytes": reused_bytes,
        "downloadedFiles": downloaded_files,
        "downloadedBytes": downloaded_bytes,
        "elapsedSeconds": round(elapsed, 2),
        "effectiveMbps": round(effective_mbps, 2),
    }


def main() -> int:
    args = parse_args()
    try:
        summary = pull_staging_payload(args)
    except (OSError, ValueError, RuntimeError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    print(json.dumps(summary, ensure_ascii=True, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
