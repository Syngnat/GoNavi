#!/usr/bin/env bash
# End-to-end runtime verification for GoNavi's Arch Linux .pkg.tar.zst package.
#
# Runs inside a real `archlinux:latest` container via Docker and verifies:
#   1. `pacman -Syu` + `pacman -U` installs the package and resolves every
#      declared dependency against live Arch Linux repositories
#   2. `pacman -Qi` and `pacman -Qkk` pass with zero altered/missing files
#   3. `ldd -r /usr/bin/gonavi` resolves 100% of shared libraries and symbols
#      (zero `not found` / `undefined symbol`), and every resolved library is
#      owned by an installed Arch package (`pacman -Qo`)
#   4. `desktop-file-validate /usr/share/applications/gonavi.desktop` passes
#   5. Real execution as an unprivileged user:
#      - headless command (`/usr/bin/gonavi mcp-server --help`) exits 0
#      - desktop GUI starts under `xvfb-run` + `dbus-run-session` (GTK3 +
#        WebKitGTK 4.1) and stays alive cleanly without crashing
#   6. `pacman -Rns gonavi` cleanly removes the package
#
# Usage: bash tools/verify-arch-linux-package.sh <path-to-.pkg.tar.zst>
set -euo pipefail

PKG_PATH="${1:?path to .pkg.tar.zst package is required}"
ARCH_IMAGE="${GONAVI_ARCH_VERIFY_IMAGE:-archlinux:latest}"

if [ ! -f "$PKG_PATH" ]; then
  echo "Arch package not found: $PKG_PATH" >&2
  exit 1
fi
if ! command -v docker >/dev/null 2>&1; then
  echo "docker is required to verify the Arch Linux package in a real Arch container" >&2
  exit 1
fi

PKG_ABS="$(cd "$(dirname "$PKG_PATH")" && pwd)/$(basename "$PKG_PATH")"
PKG_DIR="$(dirname "$PKG_ABS")"
PKG_NAME="$(basename "$PKG_ABS")"

echo "==> Verifying Arch Linux package ${PKG_NAME} in ${ARCH_IMAGE}"

docker run --rm -i \
  -v "${PKG_DIR}:/pkg:ro" \
  -e "PKG_NAME=${PKG_NAME}" \
  "${ARCH_IMAGE}" \
  bash -euo pipefail <<'CONTAINER_EOF'
# Container seccomp/landlock rules on some CI kernels conflict with pacman 7 sandbox.
if ! grep -q '^DisableSandbox' /etc/pacman.conf; then
  sed -i '/^\[options\]/a DisableSandbox' /etc/pacman.conf
fi
# Ensure full file extraction so pacman -Qkk verifies docs & licenses too.
sed -i '/^NoExtract/d' /etc/pacman.conf

echo "==> [1/6] Upgrading Arch base & installing /pkg/${PKG_NAME} via pacman -U"
pacman -Syu --noconfirm
pacman -U --noconfirm "/pkg/${PKG_NAME}"

echo "==> [2/6] Verifying ALPM metadata and .MTREE integrity (pacman -Qi / -Qkk)"
qi_output="$(pacman -Qi gonavi)"
echo "$qi_output"
if ! echo "$qi_output" | grep -Eq '^Conflicts With[[:space:]]*:.*\bgonavi-bin\b'; then
  echo "ERROR: pacman -Qi gonavi missing expected conflict with gonavi-bin" >&2
  exit 1
fi
pacman -Qkk gonavi

echo "==> [3/6] Verifying ELF dynamic linking & symbol resolution (ldd -r)"
ldd_output="$(ldd -r /usr/bin/gonavi 2>&1)"
echo "$ldd_output"
if echo "$ldd_output" | grep -Eqi 'not found|undefined symbol|not a dynamic executable'; then
  echo "ERROR: dynamic linking or symbol resolution failed for /usr/bin/gonavi" >&2
  exit 1
fi

# Verify every dynamically resolved shared library belongs to an installed Arch package.
while IFS= read -r so_path; do
  [ -n "$so_path" ] || continue
  resolved="$(realpath "$so_path" 2>/dev/null || echo "$so_path")"
  if ! pacman -Qo "$resolved" >/dev/null 2>&1 && ! pacman -Qo "$so_path" >/dev/null 2>&1; then
    echo "ERROR: shared library not owned by any installed Arch package: $so_path" >&2
    exit 1
  fi
done < <(echo "$ldd_output" | awk '/=> \// { print $3 } /^\t\// { print $1 }' | sort -u)

echo "==> [4/6] Validating desktop integration & legal documents"
pacman -S --noconfirm --needed desktop-file-utils xorg-server-xvfb xorg-xauth dbus mesa ttf-dejavu
dbus-uuidgen --ensure=/etc/machine-id
desktop-file-validate /usr/share/applications/gonavi.desktop
test -s /usr/share/icons/hicolor/256x256/apps/gonavi.png
test -s /usr/share/licenses/gonavi/LICENSE
test -s /usr/share/licenses/gonavi/NOTICE
test -s /usr/share/doc/gonavi/LICENSE
test -s /usr/share/doc/gonavi/NOTICE

echo "==> [5/6] Executing /usr/bin/gonavi as an unprivileged Arch user"
useradd -m gonavitest
su - gonavitest -c 'GONAVI_DATA_ROOT=/tmp/gonavi-cli-test /usr/bin/gonavi mcp-server --help'

cat <<'GUI_EOF' > /tmp/run-gui-smoke.sh
#!/usr/bin/env bash
set -euo pipefail
export HOME=/home/gonavitest
export XDG_CONFIG_HOME=/tmp/gonavi-gui-test/config
export XDG_DATA_HOME=/tmp/gonavi-gui-test/data
export XDG_CACHE_HOME=/tmp/gonavi-gui-test/cache
export XDG_RUNTIME_DIR=/tmp/gonavi-gui-test/runtime
export GONAVI_DATA_ROOT=/tmp/gonavi-gui-test/gonavi
export GDK_BACKEND=x11
export LIBGL_ALWAYS_SOFTWARE=1
export WEBKIT_DISABLE_COMPOSITING_MODE=1
export WEBKIT_DISABLE_DMABUF_RENDERER=1
export WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS=1
mkdir -p "$XDG_CONFIG_HOME" "$XDG_DATA_HOME" "$XDG_CACHE_HOME" "$XDG_RUNTIME_DIR" "$GONAVI_DATA_ROOT"
chmod 700 "$XDG_RUNTIME_DIR"

dbus-run-session -- xvfb-run -a -s '-screen 0 1280x800x24' bash -euo pipefail -c '
  /usr/bin/gonavi >/tmp/gonavi-gui-test/stdout.log 2>/tmp/gonavi-gui-test/stderr.log &
  PID=$!
  sleep 4
  if ! kill -0 "$PID" 2>/dev/null; then
    status=0
    wait "$PID" || status=$?
    echo "ERROR: /usr/bin/gonavi exited prematurely with status ${status}" >&2
    cat /tmp/gonavi-gui-test/stdout.log >&2 || true
    cat /tmp/gonavi-gui-test/stderr.log >&2 || true
    exit 1
  fi
  kill -TERM "$PID" 2>/dev/null || true
  for _ in 1 2 3 4 5; do
    kill -0 "$PID" 2>/dev/null || break
    sleep 1
  done
  kill -KILL "$PID" 2>/dev/null || true
  echo "OK: /usr/bin/gonavi launched and ran cleanly under Xvfb + GTK3 + WebKitGTK 4.1"
'
GUI_EOF
chmod 0755 /tmp/run-gui-smoke.sh
su - gonavitest -c /tmp/run-gui-smoke.sh

echo "==> [6/6] Verifying clean uninstall (pacman -Rns gonavi)"
pacman -Rns --noconfirm gonavi
if [ -e /usr/bin/gonavi ]; then
  echo "ERROR: /usr/bin/gonavi still exists after pacman -Rns" >&2
  exit 1
fi
echo "✅ Arch Linux package runtime verification passed!"
CONTAINER_EOF
