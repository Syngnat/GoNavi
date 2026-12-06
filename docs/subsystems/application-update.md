# 应用更新与安装

## 职责与边界

负责检查 GitHub Release、选择稳定/开发通道、下载并校验安装包、启动安装流程，以及在安装后重启应用。不负责驱动更新、插件更新或安全更新；这些分别走各自子系统。

## 真源

- 更新检查与下载：`internal/app/methods_update_check.go`、`methods_update_stage.go`、`update_manifest.go`
- 安装入口：`internal/app/methods_update_install.go`
- Windows 安装器：`internal/app/update_cleanup.go`、`windows_update*.ps1`
- macOS 安装器：`internal/app/methods_update_launch.go`
- Linux 安装器：`internal/app/methods_update_launch.go`
- 重启父进程等待：`internal/app/windows_restart_parent_*.go`
- 前端状态与确认：`frontend/src/hooks/appUpdate/`、`frontend/src/appShell/hooks/useAppQuitAndUpdate.tsx`

## 运行时路径

1. 前端检查更新，后端返回 `UpdateInfo`，下载包按 SHA-256 与大小校验后写入用户缓存目录。
2. 用户确认安装；前端先完成未保存 SQL、标签页和工作台状态处理。
3. `InstallUpdateAndRestart` 暂停同步任务并校验安装包与安装模式。
4. Windows 启动独立 PowerShell/MSI 安装器，Linux 启动脱离会话的脚本；进程退出后由安装器替换并重启。
5. macOS 在**主进程退出前同步执行** `update.sh`：挂载 DMG/解压 ZIP、原地替换 `.app/Contents/`（保留外层 `.app` 目录 inode 以维持 Dock 固定图标书签），并通过由用户会话 `launchd` 托管的轻量后置重启 helper 等待旧 PID 完全退出后再用普通 `open "$TARGET_APP"`（不带 `-n`）重启，最后删除更新缓存。脚本返回成功后才退出旧进程。
6. 该设计既避免将安装包替换动作留在宿主退出后导致被系统回收，又保证 Dock 在旧实例退出并释放固定图标槽位后再启动新实例，避免在 Dock 右侧另开新图标。

macOS 不使用“由 launchd 直接承载耗时 DMG/替换安装流程”的模式。部分环境仍需在主进程内完成挂载与替换以确保可回滚与失败可汇报；`launchd` 仅承载毫秒级 PID 等待与 `open` 重启唤起。

## 状态与不变量

- 安装成功前，旧应用必须保持可运行；安装失败时窗口不关闭，并返回错误与安装日志路径。
- macOS 外层 `.app` 替换优先在 `Contents/` 层完成原地切换，避免改变 Dock 固定图标绑定的目录 inode，且不使用 `open -n` 在旧进程未退出时重复拉起实例。
- 安装包成功校验前不得执行替换；替换失败必须保留备份并回滚。
- 成功路径先启动新进程，再删除更新缓存；失败路径保留安装包与日志。

## 失败语义

- 下载失败、校验失败、安装包缺失：返回失败，不退出应用。
- macOS 挂载/解压、权限替换、目标可执行文件校验失败：脚本非零退出，应用保持打开并显示错误。
- 新进程启动失败：旧应用保持运行；目标包已替换时，下次手动启动仍会使用新版本。
- 旧进程超过 120 秒未退出：新进程放弃启动，避免多个实例长期等待。

## 验证

```bash
go test ./internal/app -run 'Update|Mac|RestartParent'
go build ./...
```

macOS 变更需在真实 `.app` 上验证：DMG 挂载、替换 `/Applications/GoNavi.app`、自动重启和版本号变化。
