#!/usr/bin/env python3
"""Verify a GoNavi container image tag exists on GHCR with required platforms."""

from __future__ import annotations

import argparse
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

IMAGE_REFERENCE_RE = re.compile(
    r"^ghcr\.io/(?P<repository>[a-z0-9][a-z0-9._-]*/[a-z0-9][a-z0-9._-]*):"
    r"(?P<tag>[A-Za-z0-9_][A-Za-z0-9._-]{0,127})$"
)
MANIFEST_ACCEPT = ", ".join(
    (
        "application/vnd.oci.image.index.v1+json",
        "application/vnd.docker.distribution.manifest.list.v2+json",
        "application/vnd.oci.image.manifest.v1+json",
        "application/vnd.docker.distribution.manifest.v2+json",
    )
)
DEFAULT_PLATFORMS = ("linux/amd64", "linux/arm64")


class VerifyError(RuntimeError):
    pass


def parse_image_reference(reference: str) -> tuple[str, str, str]:
    match = IMAGE_REFERENCE_RE.fullmatch(reference.strip())
    if not match:
        raise VerifyError(
            "invalid image reference: "
            f"{reference!r}; expected ghcr.io/<owner>/<repository>:<tag>"
        )
    repository = match.group("repository")
    for segment in repository.split("/"):
        if segment in {"", ".", ".."}:
            raise VerifyError(f"invalid image repository: {repository!r}")
    return "ghcr.io", repository, match.group("tag")


def parse_platforms(value: str) -> tuple[str, ...]:
    platforms = tuple(
        dict.fromkeys(item.strip() for item in value.split(",") if item.strip())
    )
    if not platforms:
        raise VerifyError("at least one --platforms entry is required")
    for platform in platforms:
        os_name, sep, arch = platform.partition("/")
        if not sep or not os_name or not arch or "/" in arch:
            raise VerifyError(
                f"invalid platform {platform!r}; expected <os>/<architecture>"
            )
    return platforms


def manifest_platforms(manifest: dict) -> set[str]:
    manifests = manifest.get("manifests") if isinstance(manifest, dict) else None
    if not isinstance(manifests, list):
        return set()
    platforms: set[str] = set()
    for entry in manifests:
        if not isinstance(entry, dict):
            continue
        platform = entry.get("platform")
        if not isinstance(platform, dict):
            continue
        os_name = platform.get("os")
        arch = platform.get("architecture")
        if not isinstance(os_name, str) or not isinstance(arch, str):
            continue
        if os_name == "unknown" or arch == "unknown":
            continue
        platforms.add(f"{os_name}/{arch}")
    return platforms


def http_json(url: str, headers: dict[str, str], timeout: float) -> dict:
    request = urllib.request.Request(
        url, headers={"User-Agent": "gonavi-release-verify", **headers}
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        if response.status != 200:
            raise VerifyError(f"unexpected HTTP {response.status} from {url}")
        payload = json.loads(response.read().decode("utf-8"))
    if not isinstance(payload, dict):
        raise VerifyError(f"unexpected JSON payload from {url}")
    return payload


def fetch_bearer_token(registry_base: str, repository: str, timeout: float) -> str:
    query = urllib.parse.urlencode(
        {"service": "ghcr.io", "scope": f"repository:{repository}:pull"}
    )
    url = f"{registry_base.rstrip('/')}/token?{query}"
    payload = http_json(url, {"Accept": "application/json"}, timeout)
    token = payload.get("token")
    if not isinstance(token, str) or not token:
        raise VerifyError("GHCR token response did not contain a token")
    return token


def fetch_manifest(
    registry_base: str,
    repository: str,
    tag: str,
    token: str,
    timeout: float,
) -> dict:
    url = (
        f"{registry_base.rstrip('/')}/v2/{repository}/manifests/"
        f"{urllib.parse.quote(tag, safe='')}"
    )
    return http_json(
        url,
        {"Accept": MANIFEST_ACCEPT, "Authorization": f"Bearer {token}"},
        timeout,
    )


def verify_image(
    reference: str,
    platforms: tuple[str, ...],
    *,
    registry_base: str = "https://ghcr.io",
    attempts: int = 1,
    retry_seconds: float = 10.0,
    timeout: float = 20.0,
) -> set[str]:
    _, repository, tag = parse_image_reference(reference)
    if attempts < 1:
        raise VerifyError("--attempts must be >= 1")
    if retry_seconds < 0:
        raise VerifyError("--retry-seconds must be >= 0")
    last_error = ""
    for attempt in range(1, attempts + 1):
        try:
            token = fetch_bearer_token(registry_base, repository, timeout)
            manifest = fetch_manifest(registry_base, repository, tag, token, timeout)
            available = manifest_platforms(manifest)
            missing = [platform for platform in platforms if platform not in available]
            if missing:
                found = ", ".join(sorted(available)) or "none"
                raise VerifyError(
                    f"{reference} is missing required platforms: "
                    f"{', '.join(missing)} (found: {found})"
                )
            return available
        except urllib.error.HTTPError as error:
            if error.code == 404:
                last_error = (
                    f"image tag not found in GHCR: {reference} (HTTP 404); "
                    "wait for docker-images workflow to publish it"
                )
            elif 500 <= error.code < 600:
                last_error = f"GHCR registry error for {reference}: HTTP {error.code}"
            else:
                raise VerifyError(
                    f"GHCR registry rejected {reference}: "
                    f"HTTP {error.code} {error.reason}"
                ) from error
        except (
            urllib.error.URLError,
            TimeoutError,
            ConnectionError,
            json.JSONDecodeError,
        ) as error:
            last_error = f"failed to reach GHCR for {reference}: {error}"
        if attempt == attempts:
            raise VerifyError(last_error)
        if retry_seconds:
            time.sleep(retry_seconds)
    raise VerifyError(last_error)


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Verify a GHCR image tag and its multi-architecture manifest"
    )
    parser.add_argument(
        "--image",
        required=True,
        help="Image reference, e.g. ghcr.io/syngnat/gonavi-web-server:1.2.7",
    )
    parser.add_argument(
        "--platforms",
        default=",".join(DEFAULT_PLATFORMS),
        help="Comma-separated required platforms (default: linux/amd64,linux/arm64)",
    )
    parser.add_argument("--attempts", type=int, default=1, help="Number of registry attempts")
    parser.add_argument(
        "--retry-seconds",
        type=float,
        default=10.0,
        help="Delay between attempts when the tag is not found yet",
    )
    parser.add_argument("--timeout", type=float, default=20.0, help="HTTP timeout in seconds")
    parser.add_argument(
        "--registry-base",
        default="https://ghcr.io",
        help=argparse.SUPPRESS,
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    try:
        platforms = parse_platforms(args.platforms)
        available = verify_image(
            args.image,
            platforms,
            registry_base=args.registry_base,
            attempts=args.attempts,
            retry_seconds=args.retry_seconds,
            timeout=args.timeout,
        )
    except VerifyError as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    print(f"verified {args.image}: {', '.join(sorted(available))}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
