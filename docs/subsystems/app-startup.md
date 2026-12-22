# 应用启动与首屏

## 职责与边界

- 负责：原生窗口首屏显示、启动期资源读取与解压缓存、精简启动语言包、首帧后的非关键工作调度。
- 不负责：数据库连接建立、插件业务执行、更新检查与设置面板内部逻辑；这些模块仍按需加载或由各自子系统管理。

## 真源

- 入口与语言包：`frontend/src/bootstrap.ts`、`frontend/src/i18n/catalog.ts`、`frontend/src/i18n/provider.tsx`、`frontend/scripts/startup-catalog-plugin.mjs`
- 窗口与首屏：`frontend/src/utils/earlyMainWindowReveal.ts`、`frontend/src/utils/mainWindowRuntime.ts`、`frontend/src/utils/mainWindowStartup.ts`、`frontend/src/main.tsx`、`cmd/wails3app/main.go`
- Wails v3 兼容层：`frontend/src/platform/wails3Bridge.ts`
- 启动期资源缓存：`frontend/disk_assets.go`、`frontend/resilient_disk_assets.go`、`frontend/disk_assets_lock_*.go`、`frontend/bundle.go`
- 懒加载页签预加载恢复：`frontend/src/utils/lazyWithPreloadRetry.ts`、`frontend/src/components/WorkbenchTabContent.tsx`
- 首帧后调度：`frontend/src/utils/postStartupWork.ts`
- 持久化读取：`frontend/src/store/persistIdentity.ts`、`frontend/src/store/storeConstants.ts`

## 运行时路径

```text
index.html 内联主题/启动遮罩
  -> bootstrap.ts 安装 Wails3 bridge，读取持久化语言与窗口状态
  -> frontend.Assets 命中磁盘缓存时直接读目录，否则先从内存 FS 提供资源并后台写盘
  -> Windows 主窗口先恢复持久化位置/尺寸、设置与主题一致的背景色并显示启动遮罩
  -> bootstrap.ts 请求精简 startup-catalog，等待可见后的两帧再动态导入主包
  -> main.tsx 恢复 React 状态，完成首屏握手并撤掉启动遮罩
  -> 首帧后后台加载完整语言包、插件数据源发现、字体与下载源测速
```

## 状态与不变量

- Windows 主窗口在 React 挂载前显示启动遮罩；非 Windows 与 Web 模式保持原有顺序。
- `_wails` 就绪通过值监听、`wails:runtime-config-ready` 事件和有限定时兜底共同驱动，不能用隐藏页面的定时器忙轮询。
- 启动遮罩撤除前必须完成窗口几何 settle 和可见后的内容绘制；主窗口显示前必须设置与主题匹配的原生背景色。
- 启动语言包只包含初始包实际引用的键；完整语言包在首屏绘制后加载并触发一次翻译刷新。
- 启动资源缓存使用内容哈希目录、临时目录写入和 `.complete` 标记原子发布；磁盘缓存读盘缺失或被外部清理时自动回退内置 `tar.br` 并后台自愈重建，重建完成后释放临时内存副本。
- 旧版本缓存目录清理前先尝试对 `.complete` 获取独占锁，避免 macOS/Linux 上多实例或升级重叠期间误删正在运行实例的磁盘缓存。
- 非关键启动工作通过 `scheduleAfterStartupPaint` 延后，不能阻塞首屏；窗口隐藏时由有界定时器兜底。
- 解析持久化状态时同时兼容 Zustand `{ state, version }` 包装和旧版裸状态对象。

## 失败语义

- 早期显示窗口失败：`earlyMainWindowReveal` 返回 `false`，由 `useAppStartupEffects` 和 `main.tsx` 的常规握手继续恢复窗口。
- 启动语言包请求失败：回退到完整语言包加载；主包入口失败时保留启动遮罩并展示错误。
- 磁盘缓存运行中被删或损坏：按需回退内置包提供资源并触发后台重建；若磁盘持续不可写则按冷却时间退避，期间继续由内存回退包服务，不向前端返回 404。
- 懒加载页签 CSS/JS 预加载瞬时失败：清理失效 `<link>` 后重试一次；仍失败时交由页签 ErrorBoundary 展示，且下次重开页签时重建 lazy 实例避免永久卡在失败态。
- Wails 运行时尚未注入：通过属性监听或事件唤醒，最长 1 秒轮询兜底；窗口侧由 Go 的 5 秒显示兜底避免永久不可见。
- 首帧后任务失败：仅影响各自功能（完整语言包、字体、测速或插件发现），不撤销已经完成的首屏。

## 验证

```bash
go test ./frontend -count=1
go vet ./frontend

cd frontend
npx tsc --noEmit
npx vitest run src/store/persistIdentity.test.ts src/utils/earlyMainWindowReveal.test.ts src/utils/mainWindowStartup.test.ts src/utils/mainWindowDisplayPlacement.test.ts src/platform/wails3Bridge.test.ts src/platform/wails3Bridge.lateRuntime.test.ts src/i18n src/plugins/api.test.ts src/pluginPages/usePluginPageTarget.test.tsx src/components/BrandIconPicker.test.tsx src/components/BrandIconPicker.failure.test.tsx
npm run build
```

Windows 真实启动需使用构建出的 `GoNavi.exe` 验证启动遮罩、窗口恢复和首屏可见时间；首次升级还需覆盖缓存目录不存在场景。

## 已知边界 / 未确认

- 早期显示窗口目前只对 Windows 主窗口启用；macOS 和 Linux 仍走原有隐藏窗口握手顺序。
- 启动语言包由构建期静态扫描初始模块生成，运行时新增的动态键由完整语言包补齐。
- 后台缓存提升是进程级 best-effort 任务，不保证进程提前退出时完成写盘。
- 资源缓存与启动耗时仍受本机磁盘、WebView2 初始化及系统负载影响，不能把单次测量当作跨机器性能承诺。
