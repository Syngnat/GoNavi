#!/usr/bin/env bash
# Builds the Windows 7 SP1 x64 Wails v3 desktop binary using a Win7-patched
# Go toolchain (such as go-win7). Official Go >= 1.21 dropped Windows 7 support
# and binaries built with stock Go 1.21+ fail to launch on Windows 7.
#
# Usage:
#   GONAVI_WIN7_GO_BIN=/path/to/go-win7/bin/go \
#     scripts/ci-build-wails3-win7.sh <version> [build_name]
set -euo pipefail

VERSION="${1:?version is required}"
BUILD_NAME="${2:-GoNavi-Win7}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

WIN7_GO="${GONAVI_WIN7_GO_BIN:-}"
if [ -n "$WIN7_GO" ] && command -v cygpath >/dev/null 2>&1; then
  # CI passes a native Windows path (C:\...\go.exe) from PowerShell; Git Bash
  # needs the POSIX form before `-x` / `command -v` can see it.
  WIN7_GO="$(cygpath -u "$WIN7_GO")"
fi
if [ -z "$WIN7_GO" ]; then
  if command -v go-win7 >/dev/null 2>&1; then
    WIN7_GO="$(command -v go-win7)"
  fi
fi

if [ -z "$WIN7_GO" ]; then
  if [ "${GONAVI_WIN7_ALLOW_STOCK_GO:-0}" = "1" ]; then
    WIN7_GO="go"
    echo "⚠️  GONAVI_WIN7_ALLOW_STOCK_GO=1: using stock Go for smoke build (output will NOT launch on Windows 7)" >&2
  else
    cat >&2 <<'EOF'
Error: GONAVI_WIN7_GO_BIN is not set and `go-win7` was not found in PATH.

Go 1.21+ officially dropped Windows 7 support (runtime calls Win8+ APIs such as
ProcessPrng / WaitOnAddress on startup). To build a binary that runs on Windows 7
SP1 x64, point GONAVI_WIN7_GO_BIN to a Win7-patched Go toolchain, for example:
  GONAVI_WIN7_GO_BIN=/path/to/go-win7/bin/go scripts/ci-build-wails3-win7.sh 1.2.6

For non-Win7 compile-only smoke checks, set GONAVI_WIN7_ALLOW_STOCK_GO=1.
EOF
    exit 1
  fi
fi

if [ ! -x "$WIN7_GO" ] && ! command -v "$WIN7_GO" >/dev/null 2>&1; then
  echo "Error: Win7 Go binary is not executable: $WIN7_GO" >&2
  exit 1
fi

OVERLAY_DIR="$(mktemp -d)"
cleanup_win7_overlay() {
  rm -rf "$OVERLAY_DIR"
}
trap cleanup_win7_overlay EXIT

OVERLAY_OUT_DIR="$OVERLAY_DIR"
WIN7_GO_NATIVE="$WIN7_GO"
if command -v cygpath >/dev/null 2>&1; then
  OVERLAY_OUT_DIR="$(cygpath -w "$OVERLAY_DIR")"
  if [[ "$WIN7_GO" == /* ]]; then
    WIN7_GO_NATIVE="$(cygpath -w "$WIN7_GO")"
  fi
fi

# Patch Wails v3 pkg/w32 Win7 incompatibilities (shcore.dll GetDpiForMonitor,
# Win10+ GetDpiForWindow/SetWindowCompositionAttribute, and DWM_E_COMPOSITIONDISABLED)
# through a temporary Go workspace without modifying go.mod/go.sum.
WIN7_GOWORK="$("$WIN7_GO" run ./tools/win7-wails3-overlay -go "$WIN7_GO_NATIVE" -out-dir "$OVERLAY_OUT_DIR" | tr -d '\r')"
echo "==> generated Win7 Wails v3 patched workspace: ${WIN7_GOWORK}"

echo "==> building GoNavi Windows 7 variant version=${VERSION} go=${WIN7_GO}"
GO_BIN="$WIN7_GO" \
GOWORK="$WIN7_GOWORK" \
GONAVI_BUILD_VARIANT="win7" \
CGO_ENABLED="0" \
  bash scripts/ci-build-wails3-release.sh "windows/amd64" "$BUILD_NAME" "$VERSION"
