# Windows 7 SP1 支持指南与构建说明

GoNavi 主线版本面向 Windows 10/11、macOS 与 Linux，采用 Go 1.26 + Wails v3 + WebView2。为满足内网及历史办公机在 **Windows 7 SP1 (x64)** 上运行原生桌面端的需求，本仓库提供独立的 Windows 7 专包链路（轻量包 + 全离线整合包双产物）。

---

## 1. 运行环境要求

- **操作系统**：Windows 7 Service Pack 1 64 位（x64）
- **系统补丁建议**：KB2533623（DLL 安全加载）、KB3063858（安全补丁）
- **WebView2 运行时**：Microsoft Edge WebView2 **109.0.1518.78**（微软官方最后一个支持 Windows 7 的版本）

---

## 2. 两种 Windows 7 发行产物

| 产物文件名 | 说明 | 适用场景 |
|---|---|---|
| `GoNavi-<ver>-Windows-Amd64-Win7-Portable.zip` | **轻量便携包**（不含 WebView2 109，仅含 `GoNavi.exe` 与文档，约 35–40MB） | 机器已安装 WebView2 109，或已手动放置 `WebView2Fixed/` 目录；同时也是 Win7 专包在线自动更新的目标产物（原地更新仅替换 `GoNavi.exe`，保留用户同目录下的 `WebView2Fixed/`） |
| `GoNavi-<ver>-Windows-Amd64-Win7-Offline.zip` | **全离线整合包**（已将 WebView2 109.0.1518.78 x64 Fixed Version 内置于 `WebView2Fixed/` 目录） | 纯内网、无外网或不想安装系统运行库的 Win7 机器，解压即双击运行 |

> CI 的 Dev Build 与正式版会自动构建并上传 **轻量便携包**；全离线整合包体积较大，仍按第 4 节在本地/专用机器打包。

### WebView2 109 运行时自动探测优先级

启动时 `internal/appdata/webview_browser.go` 会按以下顺序自动查找外置/内置 WebView2 运行时，并传给 Wails v3 `WindowsOptions.WebviewBrowserPath`：

1. 环境变量 `GONAVI_WEBVIEW2_BROWSER_PATH`（指向包含 `msedgewebview2.exe` 的目录或父目录）；
2. `GoNavi.exe` 同级的 `WebView2Fixed/`、`WebView2/` 或 `webview2/` 目录（兼容扁平目录及解压后的 `Microsoft.WebView2.FixedVersionRuntime.109.*/` 单层子目录）；
3. GoNavi 数据根目录下的 `WebView2Fixed/` 目录（轻量包用户只需放一次，后续更新本体无需重放）；
4. 系统已安装的 Evergreen WebView2 109 运行时。

若在 Windows 7 上未探测到任何可用 WebView2，启动预检（`cmd/wails3app/webview2_preflight_windows.go`）会弹出原生双语提示框说明上述 3 种解决方式，避免静默闪退。

---

## 3. 核心兼容性处理

1. **Go 运行时层**：
   - 官方 Go 1.21+ 已移除 Windows 7 支持（启动期调用 Win8+ API 会报错）；
   - Win7 专包通过 `scripts/ci-build-wails3-win7.sh` 指定 Win7 补丁版 Go 工具链（如社区 `go-win7`），且保持 `CGO_ENABLED=0` 纯 Go 构建，不降级主线 `go.mod`；
   - 通过 `-X GoNavi-Wails/internal/app.AppBuildVariant=win7` 标记构建变体，使在线更新精准拉取 `-Win7-Portable.zip`，绝不会误覆盖为 Win10/11 二进制。
2. **Win32 API 与 Wails v3 降级层**：
   - `build/windows/wails.exe.manifest` 声明 Windows 7~11 `<compatibility>` SupportedOS GUID 与 DPI 回退；
   - `internal/nativewindow/plugin_child_v3_windows.go` 探测 `SetDefaultDllDirectories` 存在性，兼容未安装 KB2533623 的 Win7；
   - `cmd/wails3app/main.go` 在 Windows 7 上关闭 Wails v3 原生窗口拖放（规避 Wails v3 `webview_window_windows.go` 无 guard 调用 Win10+ `GetDpiForWindow` 导致的拖拽 panic；应用内文件选择与 DOM 拖拽不受影响）。
3. **前端 Chromium 109（WebView2 109）兼容层**：
   - `frontend/vite.config.ts` 及所有插件前端构建配置统一设定 `build.target: 'chrome109'`、`cssTarget: 'chrome109'`；
   - 新增 PostCSS 插件 `frontend/scripts/postcss-color-mix-fallback.mjs`，在构建时自动为全仓 `color-mix(...)`（Chromium 111+）前插一层 Chromium 109 可识别的精确/语义降级声明；Chromium 111+ 继续由后续原 `color-mix()` 声明覆盖，视觉零变化；
   - 为全仓 `grid-template-columns: subgrid`（Chromium 117+）补充显式列轨道降级声明。

---

## 4. 本地构建与双产物打包步骤

### 步骤 1：构建前端（已自动包含 Chromium 109 降级）

```bash
cd frontend
npm ci
npm run build
```

### 步骤 2：使用 Win7 补丁 Go 工具链编译 `GoNavi-Win7.exe`

```bash
GONAVI_WIN7_GO_BIN=/path/to/go-win7/bin/go \
  bash scripts/ci-build-wails3-win7.sh 1.2.6
```

### 步骤 3：打包轻量包 + 全离线整合包（Windows PowerShell）

先准备微软官方 `Microsoft.WebView2.FixedVersionRuntime.109.0.1518.78.x64.cab` 解压后的目录，然后运行：

```powershell
pwsh -File tools/package-windows-win7.ps1 `
  -SourceExe build/bin/GoNavi-Win7.exe `
  -Version 1.2.6 `
  -OutputDir dist/win7 `
  -WebView2FixedDir C:\deps\Microsoft.WebView2.FixedVersionRuntime.109.0.1518.78.x64
```

如仅打包轻量便携包，省略 `-WebView2FixedDir` 参数即可。

### CI 构建

Dev Build 与正式版的 `build_win7` job 会自动产出轻量包（`GoNavi-<ver>-Windows-Amd64-Win7-Portable.zip`），使用固定版本 [`thongtech/go-legacy-win7`](https://github.com/thongtech/go-legacy-win7) `v1.27.5-1`（Windows amd64），并在下载后校验 SHA-256；实现见 `.github/actions/build-windows-win7/action.yml`。升级工具链时必须同时更新 URL、SHA-256，并重新跑第 5 节的真机验收。

---

## 5. 真机验收清单（首次启用或兼容层/工具链变更后必做）

CI 只构建轻量包，不能替代真机验证。首次启用 Win7 产物、升级兼容层或更换工具链后，请在真实 Windows 7 SP1 x64 环境（虚拟机或实机）执行以下验证；日常仅改业务代码时可复用最近一次真机结论：

- [ ] **无 WebView2 环境**：双击轻量包 `GoNavi.exe`，确认弹出友好中文/英文引导框，无崩溃/无白屏。
- [ ] **全离线整合包**：断网环境下解压 `GoNavi-*-Win7-Offline.zip` 并双击 `GoNavi.exe`，确认无需安装任何运行库直接进入主工作台。
- [ ] **UI 视觉核对（Chromium 109）**：切换明暗主题，核对侧边栏、查询编辑器、数据表格、连接弹窗、导入导出弹窗、ER 图等区域无透明卡片/边框丢失/文字错位。
- [ ] **核心功能链路**：新建连接并连接 MySQL / PostgreSQL、执行 SQL、导出数据、在线检查更新（确认仅匹配 `-Win7-Portable.zip` 且原地更新后保留 `WebView2Fixed/` 目录）。
