# GoNavi Arch Linux packaging

GoNavi ships a native Arch Linux `x86_64` package (`GoNavi-<version>-Linux-Amd64-Arch.pkg.tar.zst`)
built against `gtk3` and `webkit2gtk-4.1` with each GitHub Release.

## Direct installation with pacman

Download `GoNavi-<version>-Linux-Amd64-Arch.pkg.tar.zst` (and optionally verify it
against `SHA256SUMS`) from the [GitHub Releases](https://github.com/Syngnat/GoNavi/releases/latest)
page, then install directly with `pacman`:

```bash
sudo pacman -U GoNavi-<version>-Linux-Amd64-Arch.pkg.tar.zst
```

Runtime dependencies (`glibc`, `glib2`, `gtk3`, `webkit2gtk-4.1`, `libsoup3`,
`libx11`, `gdk-pixbuf2`, `cairo`, `pango`, `hicolor-icon-theme`) are declared
in `.PKGINFO` and resolved automatically by `pacman`.

Updates for pacman-managed installations at `/usr/bin/gonavi` should be applied
through `pacman -U` (or AUR) rather than in-app binary replacement.

## Runtime verification in a real Arch Linux container

The Arch package embeds a standard, non-UPX ELF64 executable compressed at the
package layer with `zstd -19`, so `ldd`, `pacman -Qkk`, and hardened Arch
kernels work out of the box. Every PR (`backend-tests.yml`), dev build
(`dev-build.yml`), and stable release (`release.yml`) verifies the built
`.pkg.tar.zst` inside a real `archlinux:latest` container via:

```bash
bash tools/verify-arch-linux-package.sh GoNavi-<version>-Linux-Amd64-Arch.pkg.tar.zst
```

This runs `pacman -Syu`, `pacman -U`, `pacman -Qkk`, `ldd -r /usr/bin/gonavi`
(zero missing libraries or undefined symbols), `pacman -Qo` ownership checks,
`desktop-file-validate`, unprivileged CLI execution, an `xvfb-run` GTK3 +
WebKitGTK 4.1 GUI launch smoke test, and clean `pacman -Rns` removal.

## Generating AUR `PKGBUILD` and `.SRCINFO` (`gonavi-bin`)

Generate the AUR recipe only from a stable release's `SHA256SUMS`:

```bash
python3 tools/generate-arch-pkgbuild.py \
  --version 1.2.6 \
  --checksums SHA256SUMS \
  --output-dir dist/aur-gonavi-bin
```

The generator writes both `PKGBUILD` and `.SRCINFO` referencing the immutable
`GoNavi-<version>-Linux-Amd64-Arch.pkg.tar.zst` release asset and its verified
SHA-256 digest. Do not hand-edit URLs or `sha256sums_x86_64` values.
