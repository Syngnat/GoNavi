#!/usr/bin/env python3
"""Determine whether heavy PR-only CI jobs need to run for a change set.

Non-PR events (push to dev/main/release/**, schedule, workflow_dispatch) always
enable every heavy job so releasable branches and nightly sweeps keep full
coverage. On pull requests, unrelated changes skip expensive cross-platform or
Windows MSI installer runs while failing open on empty or unavailable diffs.
"""
from __future__ import annotations

import argparse
import json
import sys

WINDOWS_MSI_EXACT = frozenset({
    ".github/workflows/backend-tests.yml",
    "go.mod",
    "go.sum",
    "main.go",
    "tools/ci-detect-backend-scope.py",
    "tools/windows-release-artifacts.test.py",
})

WINDOWS_MSI_PREFIXES = (
    "build/windows/",
    "cmd/wails3app/",
    "internal/app/app_lifecycle",
    "internal/app/application_icon",
    "internal/app/windows_",
    "internal/appdata/",
    "internal/fileassoc/",
    "tools/windows-msi-lifecycle/",
)

PLATFORM_SENSITIVE_EXACT = frozenset({
    ".github/workflows/backend-tests.yml",
    "Taskfile.yml",
    "go.mod",
    "go.sum",
    "main.go",
    "scripts/build-wails3-dev-app.mjs",
    "scripts/build-wails3.mjs",
    "scripts/ci-build-wails3-release.sh",
    "scripts/codesign-dev-app.sh",
    "scripts/render-darwin-info-plist.py",
    "tools/ci-detect-backend-scope.py",
    "tools/macos-file-associations.test.py",
    "tools/windows-release-artifacts.test.py",
})

PLATFORM_SENSITIVE_PREFIXES = (
    "build/darwin/",
    "build/windows/",
    "cmd/optional-driver-agent/",
    "cmd/wails3app/",
    "internal/ai/",
    "internal/app/",
    "internal/appdata/",
    "internal/connection/",
    "internal/dataexport/",
    "internal/db/",
    "internal/fileassoc/",
    "internal/hivesql/",
    "internal/jvm/",
    "internal/mcpserver/",
    "internal/nativewindow/",
    "internal/plugin/",
    "internal/pluginmarket/",
    "shared/i18n/",
    "tools/jmx-helper/",
    "tools/windows-msi-lifecycle/",
)


def _normalize_path(raw: str) -> str:
    path = raw.strip().replace("\\", "/")
    while path.startswith("./"):
        path = path[2:]
    return path.lstrip("/")


def _matches(path: str, exact: frozenset[str], prefixes: tuple[str, ...]) -> bool:
    return path in exact or any(path.startswith(prefix) for prefix in prefixes)


def compute_scope(event_name: str, changed_files: list[str], fail_open: bool = False) -> dict[str, str]:
    normalized = [_normalize_path(line) for line in changed_files if line.strip()]
    if event_name != "pull_request" or fail_open or not normalized:
        return {
            "run_windows_msi": "true",
            "run_platform_sensitive": "true",
        }

    run_windows_msi = any(_matches(path, WINDOWS_MSI_EXACT, WINDOWS_MSI_PREFIXES) for path in normalized)
    run_platform_sensitive = run_windows_msi or any(
        _matches(path, PLATFORM_SENSITIVE_EXACT, PLATFORM_SENSITIVE_PREFIXES) for path in normalized
    )
    return {
        "run_windows_msi": "true" if run_windows_msi else "false",
        "run_platform_sensitive": "true" if run_platform_sensitive else "false",
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Compute backend-tests PR scope flags.")
    parser.add_argument("--event", required=True, help="GitHub event name (pull_request, push, schedule, ...)")
    parser.add_argument("--fail-open", action="store_true", help="Force all heavy jobs to run.")
    parser.add_argument("--format", choices=("github", "json"), default="github")
    args = parser.parse_args(argv)

    changed_files: list[str] = []
    if args.event == "pull_request" and not args.fail_open:
        changed_files = sys.stdin.read().splitlines()

    result = compute_scope(args.event, changed_files, fail_open=args.fail_open)
    if args.format == "json":
        print(json.dumps(result, sort_keys=True))
    else:
        for key, value in result.items():
            print(f"{key}={value}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
