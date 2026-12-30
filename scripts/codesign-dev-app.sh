#!/bin/sh

# Signs a macOS development or local .app bundle with a stable code-signing
# identity so Keychain ACL trust survives rebuilds.
#
# Without a stable identity, an ad-hoc signature binds its designated
# requirement to the binary's cdhash (which changes on every rebuild), and an
# unsigned Wails v3 bundle only has Go's bare linker-signed Mach-O signature
# (failing `codesign --verify` with -67054 because Info.plist and resources are
# not sealed, so macOS securityd cannot even honor "Always Allow").
#
# Identity resolution order:
#   1. GONAVI_MACOS_DEV_SIGNING_IDENTITY (explicit override)
#   2. a dedicated "GoNavi Dev Signing" identity (resolved to its 40-char SHA-1
#      hash so duplicate certs never trigger ambiguous-name errors) — create
#      one without an Apple Developer account via scripts/create-dev-signing-cert.sh
#   3. no stable identity found: fall back to a valid bundle-level ad-hoc
#      signature so the bundle passes verification (Keychain ACL prompts will
#      still recur across rebuilds until a stable identity is configured)
set -eu

app_path=${1:-}
if [ -z "$app_path" ]; then
  echo "GoNavi dev signing: missing app bundle path" >&2
  exit 2
fi

if [ "$(uname -s)" != "Darwin" ]; then
  exit 0
fi

strip_trailing_slashes() {
  while [ "$target_path" != "/" ] && [ "${target_path%/}" != "$target_path" ]; do
    target_path=${target_path%/}
  done
}

target_path=$app_path
strip_trailing_slashes
case "$target_path" in
  *.app/Contents/MacOS/*)
    # Wails passes the packaged executable, but the signing identity must be
    # applied to the complete bundle and its nested code. Use % (shortest suffix)
    # so an ancestor directory containing .app/Contents/MacOS/ is never clipped.
    target_path=${target_path%/Contents/MacOS/*}
    strip_trailing_slashes
    ;;
esac

if [ ! -e "$target_path" ]; then
  echo "GoNavi dev signing: target does not exist: $target_path" >&2
  exit 2
fi

# Clear macOS extended attributes (FinderInfo, ResourceFork, quarantine, etc.)
# that otherwise make codesign fail with "detritus not allowed".
if command -v xattr >/dev/null 2>&1; then
  xattr -cr "$target_path" >/dev/null 2>&1 || true
fi

resolve_dev_signing_sha1() {
  security find-identity -v -p codesigning 2>/dev/null \
    | sed -n 's/^[[:space:]]*[0-9][0-9]*)[[:space:]][[:space:]]*\([0-9A-Fa-f]\{40\}\)[[:space:]][[:space:]]*"GoNavi Dev Signing"[[:space:]]*$/\1/p' \
    | head -n 1 || true
}

identity=$(printf '%s' "${GONAVI_MACOS_DEV_SIGNING_IDENTITY:-}" | sed 's/^[[:space:]]*//; s/[[:space:]]*$//')
identity_label=$identity
if [ -z "$identity" ] || [ "$identity" = "GoNavi Dev Signing" ]; then
  dedicated=$(resolve_dev_signing_sha1)
  if [ -n "$dedicated" ]; then
    identity=$dedicated
    identity_label="GoNavi Dev Signing ($dedicated)"
  fi
fi

codesign_bin=${GONAVI_CODESIGN_BIN:-/usr/bin/codesign}

if [ -z "$identity" ]; then
  echo "GoNavi dev signing: no stable identity found; falling back to ad-hoc bundle signature." >&2
  echo "GoNavi dev signing: run scripts/create-dev-signing-cert.sh (no Apple Developer" >&2
  echo "GoNavi dev signing: account needed) or set GONAVI_MACOS_DEV_SIGNING_IDENTITY to" >&2
  echo "GoNavi dev signing: stop the macOS Keychain prompt on every rebuild." >&2
  "$codesign_bin" --force --deep --sign - "$target_path"
  exit 0
fi

echo "GoNavi dev signing: $identity_label"
"$codesign_bin" --force --deep --sign "$identity" "$target_path"
