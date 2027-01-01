# 应用更新与安装

## 职责与边界

负责检查 GitHub Release、选择稳定/开发通道、下载并校验安装包、启动安装流程，以及在安装后重启应用。不负责驱动更新、插件更新或安全更新；这些分别走各自子系统。

## 真源

- 更新检查与下载：`internal/app/methods_update_check.go`、`methods_update_stage.go`、`update_manifest.go`
- 安装入口：`internal/app/methods_update_install.go`
- Windows 安装器：`build/windows/installer.wxs`、`build/windows/apply-brand-icon.ps1`、`internal/app/update_cleanup.go`、`windows_msi_update*.ps1`、`windows_shortcut_repair.ps1`、`windows_desktop_shortcut_state.ps1`、`windows_installer_brand_icon_mode*.go`、`tools/windows-msi-lifecycle/`
- macOS 安装器：`internal/app/methods_update_launch.go`
- Linux 安装器：`internal/app/methods_update_launch.go`
- 重启父进程等待：`internal/app/windows_restart_parent_*.go`
- 前端状态与确认：`frontend/src/hooks/appUpdate/`、`frontend/src/appShell/hooks/useAppQuitAndUpdate.tsx`

## 运行时路径

1. 前端检查更新，后端返回 `UpdateInfo`，下载包按 SHA-256 与大小校验后写入用户缓存目录。
2. 用户确认安装；前端先完成未保存 SQL、标签页和工作台状态处理。
3. `InstallUpdateAndRestart` 暂停同步任务并校验安装包与安装模式。
4. Windows 启动独立 PowerShell/MSI 安装器，Linux 启动脱离会话的脚本；进程退出后由安装器替换并重启。Windows MSI 更新前由 `windows_msi_update.ps1` 备份公共/用户桌面的 `GoNavi.lnk`，仅当存在指向当前目标的可匹配条目时传 `INSTALLDESKTOPSHORTCUT=1`，否则传 `0`；更新后只恢复未匹配或被改动/删除的条目，不删除用户在更新期间新建的快捷方式。
5. macOS 在**主进程退出前同步执行** `update.sh`：挂载 DMG/解压 ZIP、原地替换 `.app/Contents/`（保留外层 `.app` 目录 inode 以维持 Dock 固定图标书签），并通过由用户会话 `launchd` 托管的轻量后置重启 helper 等待旧 PID 完全退出后再用普通 `open "$TARGET_APP"`（不带 `-n`）重启，最后删除更新缓存。脚本返回成功后才退出旧进程。
6. 该设计既避免将安装包替换动作留在宿主退出后导致被系统回收，又保证 Dock 在旧实例退出并释放固定图标槽位后再启动新实例，避免在 Dock 右侧另开新图标。

macOS 不使用“由 launchd 直接承载耗时 DMG/替换安装流程”的模式。部分环境仍需在主进程内完成挂载与替换以确保可回滚与失败可汇报；`launchd` 仅承载毫秒级 PID 等待与 `open` 重启唤起。

## 状态与不变量

- 安装成功前，旧应用必须保持可运行；安装失败时窗口不关闭，并返回错误与安装日志路径。
- Windows 主版本升级由 `DesktopShortcutComponent` 管理，并同时设置 `NeverOverwrite="yes"` 与 `MajorUpgrade Schedule="afterInstallExecute"`：新版本先安装并在旧产品仍存在时通过 `DesktopShortcutInstalled` keypath 认领组件，不重写已有 `.lnk`；旧产品卸载随后只减少组件引用，不删除或重建快捷方式。实测顺序为 `InstallFiles -> RemoveExistingProducts -> ApplyPersistedBrandIcon`，`REINSTALLMODE=amus` 不会绕过 `NeverOverwrite`。这样不会丢掉 Windows Explorer 保存在 `.lnk` 之外的桌面图标坐标。
- 升级前的 AppSearch 会用 `DESKTOPSHORTCUTEXISTS`（桌面 `GoNavi.lnk` 文件搜索）、`MAINEXECUTABLEINSTALLED` / `COMPATMAINEXECUTABLEINSTALLED`（按组件 GUID 搜索主程序组件）和 `DESKTOPSHORTCUTINSTALLED`（64 位 `DesktopShortcutInstalled` 注册表值）判断快捷方式所有权。已安装同架构 `DesktopShortcutComponent` 时保持组件身份并由 `NeverOverwrite` 跳过重写；早于独立 `DesktopShortcutComponent` 的旧版本把快捷方式放在 `MainExecutable` 组件内，升级时由同 GUID 的 `MainExecutable` 保留原 `.lnk`，新组件不安装也不重建；`ApplyPersistedBrandIcon` 随后只原位修正目标或图标，文件 ID 不变。
- x64 与 Arm64 MSI 共用 UpgradeCode，历史版本使用两套不同的 `ComponentGuid` / `DesktopShortcutComponentGuid`。新版每个架构包同时传入另一架构的 GUID 作为 `CompatComponentGuid` / `CompatDesktopShortcutComponentGuid`：检测到旧异架构主程序组件时，安装同 GUID、同 `GoNavi.exe` keypath 的锚点组件（源文件为 3 字节安装标记且 `NeverOverwrite="yes"`，不会覆盖真实 exe，也不重复打包主程序）；检测到旧异架构快捷方式组件时安装 `CompatDesktopShortcutComponent`。另用跨架构固定 GUID 的 `DesktopShortcutOwnershipComponent` 在真正卸载时清理公共桌面快捷方式和 `DesktopShortcutInstalled` 值。这样异架构旧产品卸载时共享组件不会被移除，桌面 `.lnk` 文件 ID 在新旧版本和跨架构升级中保持稳定，无需先卸载再安装。
- 安装期 `apply-brand-icon.ps1` 以 SYSTEM 权限维护公共开始菜单和（仅当 `INSTALLDESKTOPSHORTCUT=1` 时）公共桌面快捷方式：目标缺失或安装目录变化时原位改指 `[INSTALLFOLDER]GoNavi.exe`，用户删除且安装参数允许时重建，并把带显式规则的 DACL 重置为父目录继承 ACL（清除 v1.1.0–v1.2.6 遗留的 `BUILTIN\Users:(M)`，不清除正常继承权限）。桌面 `.lnk` 始终保持文件身份；品牌图标切换时 Start Menu 仍使用整文件替换以刷新图标缓存。
- 运行时快捷方式修复不再删除用户桌面的同名/同目标 `GoNavi*.lnk`；桌面图标原位保存，Start Menu 使用整文件替换。MSI 模式下已有的用户级 `Syngnat.GoNavi` 开始菜单快捷方式在安装目录变化后也会原位改指当前 exe；便携模式只处理目标匹配的快捷方式。
- 更新器恢复备份前先比较文件内容，内容一致时跳过以保留当前文件身份；目标仍存在且内容不同时 `Copy-Item -Force` 原位覆盖，不会额外替换文件身份。若目标在 MSI 更新中确实被删除，复制恢复只能创建新文件 ID（Windows 无法为已删除文件恢复原 ID），但正常同架构与跨架构升级不会走到删除路径。
- 边界：用户主动删除桌面 `.lnk` 后，在线更新传 `INSTALLDESKTOPSHORTCUT=0` 时安装期不会重建；手动运行 MSI（默认值为 `1`）时 `ApplyPersistedBrandIcon` 会恢复快捷方式，但新文件必然取得新的文件 ID。已有快捷方式（包括用户改成指向其他程序、与当前安装 exe 不匹配的 `GoNavi.lnk`）在 `INSTALLDESKTOPSHORTCUT=0` 的在线更新中也会保留原文件身份和目标。同架构与跨架构原地升级、以及早于独立 `DesktopShortcutComponent` 的旧版本首次升级均保留已有 `.lnk` 文件身份。
- macOS 外层 `.app` 替换优先在 `Contents/` 层完成原地切换，避免改变 Dock 固定图标绑定的目录 inode，且不使用 `open -n` 在旧进程未退出时重复拉起实例。
- Windows 主动退出路径（`ForceQuitApplication`、重启、更新退出）必须通过 Wails 正常关闭监听器等待每个 WebView2 宿主的原生窗口销毁后再结束消息循环；`PostShutdown` 仅作为残留窗口的同步销毁兜底。更新脚本按 `HasExited` 区分“仍在运行”与“退出码已置位但线程残留”的半退出宿主，并立即强制清理，避免等满 90 秒后放弃安装且不重启。
- 安装包成功校验前不得执行替换；替换失败必须保留备份并回滚。
- Linux Wails v3 构建（`scripts/ci-build-wails3-release.sh`）默认注入 `AppBuildVariant=webkit41`，`resolveLinuxReleaseArtifactSuffix` 优先依据编译期变体识别 `-WebKit41`，避免以 `/usr/bin/gonavi` 安装后误选 WebKitGTK 4.0 包；`InstallUpdateAndRestart` 在 Linux 退出前经 `ensureLinuxUpdateTargetWritable` 拦截 `/usr/bin/*` 等系统包管理器受管路径或只读目录（提示通过 `pacman -U` / AUR 升级，避免越权替换破坏 `pacman -Qkk` 校验），便携 `.tar.gz` 更新脚本支持按 `gonavi-build-linux-*` 回退查找桌面二进制。
- 成功路径先启动新进程，再删除更新缓存；失败路径保留安装包与日志。

## 失败语义

- 下载失败、校验失败、安装包缺失：返回失败，不退出应用。
- macOS 挂载/解压、权限替换、目标可执行文件校验失败：脚本非零退出，应用保持打开并显示错误。
- 新进程启动失败：旧应用保持运行；目标包已替换时，下次手动启动仍会使用新版本。
- 旧进程超过 120 秒未退出：新进程放弃启动，避免多个实例长期等待。

## 验证

```bash
go test ./internal/app -run 'Update|Mac|RestartParent|WindowsShortcut|WindowsInstallerBrandIcon|ApplyBrandIcon'
go test -tags wails3 ./internal/app -run 'WindowsShortcut|WindowsInstallerBrandIcon|ApplyBrandIcon'
python tools/windows-release-artifacts.test.py
go build ./...
```

macOS 变更需在真实 `.app` 上验证：DMG 挂载、替换 `/Applications/GoNavi.app`、自动重启和版本号变化。
Windows 安装器变更用真实 WiX 6.0.2 + `msiexec` 生命周期任务验证：`.github/workflows/backend-tests.yml` 的 `windows-msi-lifecycle` job 会构建真实 `GoNavi.exe`，运行 `tools/windows-msi-lifecycle/run.ps1`，覆盖新装、同架构/换目录升级、用交换 x64/Arm64 组件 GUID 对模拟的跨架构往返升级、旧版 v1.2.x 快捷方式组件升级、早于 `DesktopShortcutComponent` 的旧版升级、缺失快捷方式 `INSTALLDESKTOPSHORTCUT=0/1`、删除后恢复、原位改目标、ACL 清理和卸载清理；所有场景都断言桌面 `.lnk` 文件 ID（除主动删除后恢复外）与真实 exe 哈希。CI 运行在 x64 Windows runner 上，真实 ARM64 设备上的 MSI 安装仍需发布前实机确认。
