#!/usr/bin/env python3
"""Create or update a GitHub Release with throttled, retryable asset uploads.

Designed for releases with hundreds of assets (such as GoNavi-DriverAgents)
where ``gh release create ... <281 files>`` triggers GitHub's secondary rate
limit (HTTP 403) and drops the partial release on failure.
"""

from __future__ import annotations

import argparse
import http.client
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Mapping

API_BASE_URL = "https://api.github.com"
API_VERSION = "2022-11-28"
USER_AGENT = "GoNavi-Release-Uploader"
DEFAULT_MIN_INTERVAL_SECONDS = 1.0
DEFAULT_MAX_RETRIES = 6
DEFAULT_TIMEOUT_SECONDS = 300.0
MAX_RETRY_DELAY_SECONDS = 300.0
ASSETS_PER_PAGE = 100
RELEASES_PER_PAGE = 100
RETRYABLE_HTTP_STATUSES = {429, 500, 502, 503, 504}
RATE_LIMIT_BODY_MARKERS = (
    "secondary rate limit",
    "rate limit",
    "abuse detection",
)


@dataclass(frozen=True)
class HttpResponse:
    status: int
    headers: Mapping[str, str]
    body: bytes

    def json(self) -> Any:
        if not self.body:
            return None
        return json.loads(self.body.decode("utf-8"))

    def text(self) -> str:
        return self.body.decode("utf-8", errors="replace")


class GitHubApiError(RuntimeError):
    def __init__(self, status: int, message: str, body: str = "") -> None:
        super().__init__(message)
        self.status = status
        self.body = body


TransportFn = Callable[
    [str, str, Mapping[str, str], bytes | Path | None, float],
    HttpResponse,
]


def _header_get(headers: Mapping[str, str], key: str) -> str:
    lower = key.lower()
    for name, value in headers.items():
        if name.lower() == lower:
            return str(value).strip()
    return ""


def _parse_positive_float(raw: str) -> float | None:
    if not raw:
        return None
    try:
        value = float(raw)
    except ValueError:
        return None
    return value if value > 0 else None


def is_retryable_status(status: int, headers: Mapping[str, str], body_text: str) -> bool:
    if status in RETRYABLE_HTTP_STATUSES:
        return True
    if status != 403:
        return False
    if _header_get(headers, "Retry-After"):
        return True
    if _header_get(headers, "X-RateLimit-Remaining") == "0":
        return True
    lowered = body_text.lower()
    return any(marker in lowered for marker in RATE_LIMIT_BODY_MARKERS)


def compute_retry_delay(
    attempt: int,
    status: int | None,
    headers: Mapping[str, str],
    now_epoch: float,
) -> float:
    retry_after = _parse_positive_float(_header_get(headers, "Retry-After"))
    if retry_after is not None:
        return min(retry_after + 5.0, MAX_RETRY_DELAY_SECONDS)

    if status == 403 and _header_get(headers, "X-RateLimit-Remaining") == "0":
        reset_at = _parse_positive_float(_header_get(headers, "X-RateLimit-Reset"))
        if reset_at is not None:
            wait = max(reset_at - now_epoch + 5.0, 10.0)
            return min(wait, MAX_RETRY_DELAY_SECONDS)

    if status in (403, 429):
        return min(60.0 * attempt, MAX_RETRY_DELAY_SECONDS)

    return min(5.0 * (2 ** (attempt - 1)), 60.0)


def strip_upload_url_template(upload_url: str) -> str:
    return re.sub(r"\{[^{}]*\}$", "", upload_url.strip())


def is_already_exists_422(status: int, body_text: str) -> bool:
    if status != 422:
        return False
    return "already_exists" in body_text.lower()


def default_transport(
    method: str,
    url: str,
    headers: Mapping[str, str],
    payload: bytes | Path | None,
    timeout: float,
) -> HttpResponse:
    req_headers = dict(headers)
    if isinstance(payload, Path):
        size = payload.stat().st_size
        req_headers["Content-Length"] = str(size)
        with payload.open("rb") as stream:
            request = urllib.request.Request(url, data=stream, headers=req_headers, method=method)
            return _send_request(request, timeout)

    request = urllib.request.Request(url, data=payload, headers=req_headers, method=method)
    return _send_request(request, timeout)


def _send_request(request: urllib.request.Request, timeout: float) -> HttpResponse:
    try:
        with urllib.request.urlopen(request, timeout=timeout) as resp:
            return HttpResponse(
                status=int(resp.status),
                headers=dict(resp.headers.items()),
                body=resp.read(),
            )
    except urllib.error.HTTPError as err:
        try:
            body = err.read()
        finally:
            err.close()
        return HttpResponse(
            status=int(err.code),
            headers=dict(err.headers.items()) if err.headers else {},
            body=body,
        )


class GitHubReleaseClient:
    def __init__(
        self,
        repo: str,
        token: str,
        *,
        min_interval_seconds: float = DEFAULT_MIN_INTERVAL_SECONDS,
        max_retries: int = DEFAULT_MAX_RETRIES,
        timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS,
        transport: TransportFn = default_transport,
        sleep_fn: Callable[[float], None] = time.sleep,
        monotonic_fn: Callable[[], float] = time.monotonic,
        time_fn: Callable[[], float] = time.time,
        log_fn: Callable[[str], None] = print,
    ) -> None:
        self.repo = repo.strip()
        self.token = token
        self.min_interval_seconds = max(0.0, float(min_interval_seconds))
        self.max_retries = max(0, int(max_retries))
        self.timeout_seconds = float(timeout_seconds)
        self._transport = transport
        self._sleep = sleep_fn
        self._monotonic = monotonic_fn
        self._time = time_fn
        self._log = log_fn
        self._last_write_at: float | None = None

    def _base_headers(self, extra: Mapping[str, str] | None = None) -> dict[str, str]:
        headers = {
            "Accept": "application/vnd.github+json",
            "Authorization": f"Bearer {self.token}",
            "X-GitHub-Api-Version": API_VERSION,
            "User-Agent": USER_AGENT,
        }
        if extra:
            headers.update(extra)
        return headers

    def _throttle_write(self) -> None:
        if self.min_interval_seconds <= 0:
            return
        now = self._monotonic()
        if self._last_write_at is not None:
            remaining = self.min_interval_seconds - (now - self._last_write_at)
            if remaining > 0:
                self._sleep(remaining)
        self._last_write_at = self._monotonic()

    def request(
        self,
        method: str,
        url: str,
        *,
        headers: Mapping[str, str] | None = None,
        payload: bytes | Path | None = None,
        is_write: bool = False,
        expected_statuses: set[int] | None = None,
        allow_statuses: set[int] | None = None,
    ) -> HttpResponse:
        req_headers = self._base_headers(headers)
        ok_statuses = expected_statuses or {200, 201, 204}
        passthrough = allow_statuses or set()

        for attempt in range(1, self.max_retries + 2):
            if is_write:
                self._throttle_write()
            try:
                response = self._transport(method, url, req_headers, payload, self.timeout_seconds)
            except (urllib.error.URLError, TimeoutError, ConnectionError, OSError, http.client.HTTPException) as err:
                if attempt > self.max_retries:
                    raise GitHubApiError(0, f"{method} {url} failed after {attempt} attempts: {err}") from err
                delay = compute_retry_delay(attempt, None, {}, self._time())
                self._log(
                    f"⚠️ Transient network error on {method} {url} (attempt {attempt}/{self.max_retries + 1}): "
                    f"{err}; sleeping {delay:.1f}s"
                )
                self._sleep(delay)
                continue

            if response.status in ok_statuses or response.status in passthrough:
                return response

            body_text = response.text()
            if is_retryable_status(response.status, response.headers, body_text) and attempt <= self.max_retries:
                delay = compute_retry_delay(attempt, response.status, response.headers, self._time())
                self._log(
                    f"⏳ HTTP {response.status} on {method} {url} (attempt {attempt}/{self.max_retries + 1}); "
                    f"backing off {delay:.1f}s"
                )
                self._sleep(delay)
                continue

            raise GitHubApiError(
                response.status,
                f"GitHub API {method} {url} failed with HTTP {response.status}: {body_text[:500]}",
                body_text,
            )

        raise GitHubApiError(0, f"GitHub API {method} {url} exhausted retries")

    def find_release_by_tag(self, tag: str) -> dict[str, Any] | None:
        encoded_tag = urllib.parse.quote(tag, safe="")
        url = f"{API_BASE_URL}/repos/{self.repo}/releases/tags/{encoded_tag}"
        resp = self.request("GET", url, expected_statuses={200}, allow_statuses={404})
        if resp.status == 200:
            data = resp.json()
            if isinstance(data, dict):
                return data

        page = 1
        while True:
            list_url = f"{API_BASE_URL}/repos/{self.repo}/releases?per_page={RELEASES_PER_PAGE}&page={page}"
            list_resp = self.request("GET", list_url, expected_statuses={200})
            releases = list_resp.json()
            if not isinstance(releases, list) or not releases:
                return None
            for release in releases:
                if isinstance(release, dict) and release.get("tag_name") == tag:
                    return release
            if len(releases) < RELEASES_PER_PAGE:
                return None
            page += 1

    def create_draft_release(
        self,
        tag: str,
        title: str,
        body: str,
        *,
        prerelease: bool = False,
        target_commitish: str | None = None,
    ) -> dict[str, Any]:
        url = f"{API_BASE_URL}/repos/{self.repo}/releases"
        payload_body: dict[str, Any] = {
            "tag_name": tag,
            "name": title,
            "body": body,
            "draft": True,
            "prerelease": bool(prerelease),
        }
        # target_commitish 决定新建 tag 指向哪个 commit，进而决定 release 的
        # created_at（GitHub 用被 tag 的 commit 时间作为 release 创建时间）。
        # assets-only 仓库（如 GoNavi-DriverAgents）的默认分支可能只有 initial
        # commit；不传这个字段时 tag 会落在旧 commit 上，/releases 页面按创建
        # 时间排序，release 就排不到最上面。
        if target_commitish:
            payload_body["target_commitish"] = target_commitish
        payload = json.dumps(payload_body).encode("utf-8")
        resp = self.request(
            "POST",
            url,
            headers={"Content-Type": "application/json"},
            payload=payload,
            is_write=True,
            expected_statuses={201},
        )
        return resp.json()

    def list_release_assets(self, release_id: int) -> dict[str, dict[str, Any]]:
        assets_by_name: dict[str, dict[str, Any]] = {}
        page = 1
        while True:
            url = (
                f"{API_BASE_URL}/repos/{self.repo}/releases/{release_id}/assets"
                f"?per_page={ASSETS_PER_PAGE}&page={page}"
            )
            resp = self.request("GET", url, expected_statuses={200})
            batch = resp.json()
            if not isinstance(batch, list) or not batch:
                break
            for asset in batch:
                if isinstance(asset, dict) and isinstance(asset.get("name"), str):
                    assets_by_name[asset["name"]] = asset
            if len(batch) < ASSETS_PER_PAGE:
                break
            page += 1
        return assets_by_name

    def delete_asset(self, asset_id: int) -> None:
        url = f"{API_BASE_URL}/repos/{self.repo}/releases/assets/{asset_id}"
        self.request("DELETE", url, is_write=True, expected_statuses={204}, allow_statuses={404})

    def upload_asset(self, release_id: int, upload_base_url: str, asset_path: Path) -> dict[str, Any]:
        encoded_name = urllib.parse.quote(asset_path.name, safe="")
        upload_url = f"{upload_base_url}?name={encoded_name}"
        expected_size = asset_path.stat().st_size

        for collision_try in range(2):
            resp = self.request(
                "POST",
                upload_url,
                headers={"Content-Type": "application/octet-stream"},
                payload=asset_path,
                is_write=True,
                expected_statuses={201},
                allow_statuses={422},
            )
            if resp.status == 201:
                uploaded = resp.json()
                if (
                    not isinstance(uploaded, dict)
                    or uploaded.get("state") != "uploaded"
                    or int(uploaded.get("size", -1)) != expected_size
                ):
                    raise GitHubApiError(
                        201,
                        f"Uploaded asset verification failed for {asset_path.name}: {uploaded!r}",
                    )
                return uploaded

            body_text = resp.text()
            if collision_try == 0 and is_already_exists_422(resp.status, body_text):
                self._log(f"♻️ Asset {asset_path.name} already exists remotely (HTTP 422); deleting and retrying")
                current_assets = self.list_release_assets(release_id)
                existing = current_assets.get(asset_path.name)
                if existing and existing.get("id") is not None:
                    self.delete_asset(int(existing["id"]))
                    continue
            raise GitHubApiError(
                resp.status,
                f"Uploading {asset_path.name} failed with HTTP {resp.status}: {body_text[:500]}",
                body_text,
            )

        raise GitHubApiError(422, f"Uploading {asset_path.name} still collided after deleting existing asset")

    def publish_release(
        self,
        release_id: int,
        title: str,
        body: str,
        *,
        latest: bool,
        prerelease: bool = False,
    ) -> dict[str, Any]:
        url = f"{API_BASE_URL}/repos/{self.repo}/releases/{release_id}"
        payload = json.dumps(
            {
                "draft": False,
                "name": title,
                "body": body,
                "prerelease": bool(prerelease),
                "make_latest": "true" if (latest and not prerelease) else "false",
            }
        ).encode("utf-8")
        resp = self.request(
            "PATCH",
            url,
            headers={"Content-Type": "application/json"},
            payload=payload,
            is_write=True,
            expected_statuses={200},
        )
        return resp.json()


def collect_local_assets(assets_dir: Path) -> list[Path]:
    if not assets_dir.is_dir():
        raise ValueError(f"assets directory does not exist: {assets_dir}")
    assets = sorted(
        (entry for entry in assets_dir.iterdir() if entry.is_file()),
        key=lambda path: path.name,
    )
    if not assets:
        raise ValueError(f"no release assets found in {assets_dir}")
    return assets


def sync_release_assets(
    client: GitHubReleaseClient,
    *,
    tag: str,
    title: str,
    notes: str,
    assets_dir: Path,
    replace_existing: bool = False,
    latest: bool = True,
    prerelease: bool = False,
    target_commitish: str | None = None,
) -> str:
    local_assets = collect_local_assets(assets_dir)
    release = client.find_release_by_tag(tag)

    if release is not None and not release.get("draft", False):
        if not replace_existing:
            client._log(f"🧭 Driver Agents release {tag} already exists; preserving immutable assets.")
            return "preserved"
        client._log(f"♻️ Replacing stale Driver Agents release {tag} assets ({len(local_assets)} files).")
    elif release is not None and release.get("draft", False):
        client._log(f"♻️ Resuming existing draft release {tag} (id={release['id']}, {len(local_assets)} local files).")
    else:
        release = client.create_draft_release(tag, title, notes, prerelease=prerelease, target_commitish=target_commitish)
        client._log(f"📝 Created draft release {tag} (id={release['id']}); uploading {len(local_assets)} files.")

    release_id = int(release["id"])
    upload_base_url = strip_upload_url_template(str(release["upload_url"]))
    existing_assets = client.list_release_assets(release_id)

    uploaded_count = 0
    skipped_count = 0
    replaced_count = 0
    total = len(local_assets)

    for index, asset_path in enumerate(local_assets, start=1):
        local_size = asset_path.stat().st_size
        existing = existing_assets.get(asset_path.name)
        if existing is not None:
            existing_valid = existing.get("state") == "uploaded" and int(existing.get("size", -1)) == local_size
            if existing_valid and not replace_existing:
                skipped_count += 1
                continue
            client.delete_asset(int(existing["id"]))
            replaced_count += 1

        client.upload_asset(release_id, upload_base_url, asset_path)
        uploaded_count += 1
        if uploaded_count % 20 == 0 or index == total:
            client._log(
                f"📦 Upload progress {index}/{total}: uploaded={uploaded_count}, "
                f"replaced={replaced_count}, skipped={skipped_count}"
            )

    final_assets = client.list_release_assets(release_id)
    missing_or_corrupt: list[str] = []
    for asset_path in local_assets:
        remote = final_assets.get(asset_path.name)
        expected_size = asset_path.stat().st_size
        if remote is None or remote.get("state") != "uploaded" or int(remote.get("size", -1)) != expected_size:
            missing_or_corrupt.append(asset_path.name)
    if missing_or_corrupt:
        preview = ", ".join(missing_or_corrupt[:10])
        raise RuntimeError(
            f"Final release asset verification failed for {len(missing_or_corrupt)} files: {preview}"
        )

    if release.get("draft", False):
        effective_latest = False if prerelease else latest
        client.publish_release(release_id, title, notes, latest=effective_latest, prerelease=prerelease)
        client._log(f"✅ Published release {tag} with {total} verified assets.")
        return "published"

    client._log(f"✅ Replaced release {tag} with {total} verified assets.")
    return "replaced"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", required=True, help="owner/repo, for example Syngnat/GoNavi-DriverAgents")
    parser.add_argument("--tag", required=True, help="release tag, for example v1.2.6")
    parser.add_argument("--title", required=True, help="release title")
    parser.add_argument("--notes-file", type=Path, required=True, help="path to release notes markdown file")
    parser.add_argument("--assets-dir", type=Path, required=True, help="directory containing release assets")
    parser.add_argument("--replace-existing", action="store_true", help="replace assets on an already-published release")
    parser.add_argument("--prerelease", action="store_true", help="mark release as a prerelease")
    parser.add_argument("--no-latest", action="store_true", help="do not mark published release as latest")
    parser.add_argument(
        "--target-commitish",
        default=None,
        help="branch or commit SHA in the target repo that a NEW tag points at; sets release created_at so it sorts on top of /releases",
    )
    parser.add_argument("--min-interval-seconds", type=float, default=DEFAULT_MIN_INTERVAL_SECONDS)
    parser.add_argument("--max-retries", type=int, default=DEFAULT_MAX_RETRIES)
    parser.add_argument("--token-env", default="GH_TOKEN", help="environment variable holding the GitHub token")
    args = parser.parse_args()

    token = os.environ.get(args.token_env, "").strip()
    if not token:
        print(f"❌ Missing GitHub token in environment variable {args.token_env}", file=sys.stderr)
        return 2

    notes = args.notes_file.read_text(encoding="utf-8")
    client = GitHubReleaseClient(
        args.repo,
        token,
        min_interval_seconds=args.min_interval_seconds,
        max_retries=args.max_retries,
    )
    sync_release_assets(
        client,
        tag=args.tag,
        title=args.title,
        notes=notes,
        assets_dir=args.assets_dir,
        replace_existing=args.replace_existing,
        latest=not args.no_latest,
        prerelease=args.prerelease,
        target_commitish=args.target_commitish,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
