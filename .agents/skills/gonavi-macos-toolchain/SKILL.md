---
name: gonavi-macos-toolchain
description: >-
  Troubleshoot macOS 27 build, cgo link, tapi, or SDKROOT failures in GoNavi
  (such as `ld: tapi error: malformed file`, `unknown architecture`, or
  `wails3 build` link errors on macOS). Activate ONLY when diagnosing or fixing
  macOS build, link, or codesign failures.
---

# GoNavi macOS 开发机工具链排错手册

> 本手册记录 macOS 开发机构建环境约定，只在 macOS 构建/链接失败时启用。

## 1. 当前配置：`xcode-select` 指向 CommandLineTools

```text
xcode-select -p   →  /Library/Developer/CommandLineTools
clang / ld        →  CLT 自带的 clang 与 ld
默认 sysroot      →  /Library/Developer/CommandLineTools/SDKs/MacOSX.sdk
                     （即 MacOSX27.0.sdk 的别名，版本 27.0）
```

**原因**：宿主是 macOS 27，clang 据此选择 **27.0 版本的 SDK**；该 SDK 的 `.tbd` 声明了 `arm64e.x1-macos` 架构标记，**Xcode 的旧 `ld` 不认识它**，导致链接失败：

```text
ld: tapi error: malformed file
.../MacOSX27.0.sdk/usr/lib/libSystem.B.tbd:4:20: error: unknown architecture
```

纯编译（`go build ./internal/...`）不受影响，只有需要链接的目标会失败（`go build ./...` 含 main、`go test` cgo 路径、`wails3 build` / `wails3 dev`、`wails build`、直接 `cc`）。CLT 是 27.0 全套（clang + ld + SDK 同源同版本），与宿主匹配。

## 2. 禁止再加 `SDKROOT` workaround

不要把 `export SDKROOT=...` 写回 `~/.zshrc` 或任何 rc 文件：
- 非交互式 shell（脚本 / CI / 编辑器 task / agent 工具）读不到 `~/.zshrc`；
- 它会把 SDK 钉在旧版本，掩盖真实版本错配。
- 若确需临时指定，仅用单条命令前缀 `SDKROOT=... <命令>`。

## 3. 需要 `xcodebuild` 时

```bash
sudo xcode-select --switch /Applications/Xcode.app/Contents/Developer
```

`codesign` 为系统自带 `/usr/bin/codesign`（三架构齐全），不随 `xcode-select` 变化，`build-release.sh` / `scripts/codesign-dev-app.sh` 正常可用。

## 4. 排查顺序

1. `xcode-select -p` → 确认指向 CLT；
2. `xcrun --show-sdk-path` 与 `xcrun --show-sdk-version` → 确认 SDK 版本与宿主一致；
3. `env -i PATH=/usr/bin:/bin xcrun --show-sdk-path` → 排除 rc 文件干扰；
4. 对照实验：同一份 C 代码分别用 CLT 与 Xcode 编译，定位是工具链旧还是 SDK 坏。

> 注：clang 的 SDK 版本取自宿主系统版本；当 `MacOSX.sdk` 别名指向的版本与宿主不符时，解析会回落到带版本号目录（`MacOSX27.0.sdk`），改软链接别名无法改变实际 SDK。
