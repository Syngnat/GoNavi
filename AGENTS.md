# GoNavi 编码规约

> **精简索引**：本文件只保留目录地图、必读入口、验证命令、不可违背硬红线与专题 Skill 路由；详细专题已拆分至 `.agents/skills/` 按需加载。配套入口：`CLAUDE.md`、`.cursor/rules/*.mdc`、[`GO_STYLE.md`](./GO_STYLE.md)（改 `*.go` 必读）、[`FRONTEND_STYLE.md`](./FRONTEND_STYLE.md)（改前端 UI / 动效 / 图表必读）。

## 1. 项目与分层（Wails v3 + Go + React 18，Go module `GoNavi-Wails`，默认分支 `dev`）

| 层 | 位置 | 职责 / 边界 |
|---|---|---|
| 桌面壳 | `cmd/wails3app`（`main.go` 为 v2 回退） | Wails 启动、窗口、菜单；v3 构建 `wails3 task build` / `node scripts/build-wails3.mjs` |
| Wails 绑定 | `internal/app` | 仅做参数校验、只读/鉴权、调领域包、收成 `connection.QueryResult`；禁止写驱动 SQL/协议/渲染 |
| 领域实现 | `internal/db/*_impl.go`、`internal/ai`、`internal/sync`、`internal/connection` | `db.Database` 保持小，特有能力用可选接口；平台差异用 `*_windows.go`/`*_darwin.go`/`*_stub.go` |
| 前端 UI | `frontend/src` | 仅 React 函数组件 + antd 5 + Zustand + 现有 `v2-theme-*.css`；禁止引入 Electron 或新状态/UI 库 |
| 文案与生成物 | `shared/i18n/*.json`、`frontend/wailsjs/` | 六语言同步 + `go generate ./shared/i18n`；`frontend/wailsjs/` **0 行手改** |

## 2. 改代码前必读顺序

1. [`LESSONS.md`](./LESSONS.md)（工程错题本）→ 2. [`docs/code-standards.md`](./docs/code-standards.md)（完成/合并/发版硬标准）→ 3. 对应 [`docs/subsystems/`](./docs/subsystems/README.md) → 4. 改 Go 读 [`GO_STYLE.md`](./GO_STYLE.md)；**改前端（`frontend/src/**`）必读 [`FRONTEND_STYLE.md`](./FRONTEND_STYLE.md)**。

## 3. 【强制】不可违背红线（CI 与 `.agents/hooks.json` 共同执门）

1. **体积与拆分（最高优先级）**：新建生产源文件 ≤ 800 行（推荐 ≤ 400）、函数/组件 ≤ 120 行、测试 ≤ 1500 行。以下 9 个存量债务文件**禁止净增行数**（新逻辑抽独立文件，旧文件仅接线）：
   `QueryEditor.tsx`、`App.tsx`、`store.ts`、`DataGrid.tsx`、`Sidebar.tsx`、`queryEditor/QueryEditorHelpers.ts`、`internal/app/methods_file.go`、`methods_db.go`、`app.go`。
2. **Go 约束**：`context.Context` 为第一参数并透传（连接超时 ≠ 查询超时）；`internal/app` 与 `internal/db` 禁止 `panic`；领域层 `fmt.Errorf("...: %w", err)`；日志走 `internal/logger` 禁打密码/DSN；单测同包表驱动、不连生产库。
3. **前端、动效与 i18n 约束**：改任何界面/面板/图表前必须按 [`FRONTEND_STYLE.md`](./FRONTEND_STYLE.md) 一次性配齐默认清爽实体面与可选 Liquid Glass 质感（`appearance.liquidGlass` 默认关闭、`body[data-liquid-glass="on"]` 下复用 `--gn-glass-*` 且严禁嵌套 `backdrop-filter`）及三档动效（自定义开关用 `<GonaviSlidingActivePill />` 并入 `slidingSurfaceRegistry.ts`、卡片错峰与切页过渡、实时 KPI 用 `<RollingNumber />`、图表统一走 `resolveChartMotionConfig()` 且实时轮询图表用 `{ mode: 'live' }` + `dot={false}` 禁无限脉冲与常驻 `will-change`）、截断文本溢出悬浮全文、危险按钮与刷新隔离；用户可见文案一律 `t()` 走 `shared/i18n` 并同步六语言 + `catalog.zip`；禁止 `any` 作为新代码默认类型；**禁止在 `/* */` 或 JSX `{/* */}` 块注释中写中文**（统一用 `//` 或英文，否则触发 CI i18n 门禁误报）；Vitest 单测按场景拆文件，不往巨型测试文件续堆。
4. **安全与契约**：不提交密钥/凭据；不得绕过 `secretstore`、`connectionReadOnly`、`productionRiskConfirm`、SQL 审计；不随意破坏 Wails 方法签名与 `QueryResult` JSON 契约；未要求时不要 commit/push；PR 不得绕过 `CI Gate`。

## 4. 常用验证命令

- 前端：`cd frontend && npx vitest run <目标测试> && npx tsc --noEmit && npm run build`
- 后端：`go test -count=1 ./internal/<受影响包>/... && go vet ./internal/<受影响包>/...`
- i18n：`go generate ./shared/i18n && go test ./shared/i18n`

## 5. 专题 Skill 路由（按需自动激活，不常驻上下文）

- 同步分支 / 提 PR / 发 dev / 监测 CI → `.agents/skills/gonavi-release-workflow`
- 官方插件开发与 `GoNavi-Plugin-Market` 上架 → `.agents/skills/gonavi-plugin-market`
- macOS 27 构建/链接/SDK 排错 → `.agents/skills/gonavi-macos-toolchain`
- Java 夹具/helper（`tools/jmx-helper`、`internal/jvm/testdata`）→ `.agents/skills/gonavi-java-helper`
- 常驻自动巡检模板 → [`docs/agents/loops.md`](./docs/agents/loops.md)
