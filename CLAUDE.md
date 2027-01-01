# GoNavi — Claude Code

编码规约精简索引是仓库根目录的 [`AGENTS.md`](./AGENTS.md)，专题流程已按需拆分至 `.agents/skills/`（发布/CI、官方插件仓、macOS 工具链、Java 夹具），硬约束同时由 `.agents/hooks.json` 与 CI 门禁执门。

配套：`.cursor/rules/*.mdc`（Cursor）、`AGENTS.md`（Codex / Antigravity / 通用 Agent）。不要另起一套风格。

必读顺序：

1. [`LESSONS.md`](./LESSONS.md)：已经发生过的工程教训；
2. [`docs/code-standards.md`](./docs/code-standards.md)：合并/发布验收标准；
3. [`docs/subsystems/README.md`](./docs/subsystems/README.md)：按子系统读当前设计；
4. 本文与 [`AGENTS.md`](./AGENTS.md)：仓库硬约束。

语言手册不要混用：

- **前端（React / TS / CSS / 动效 / 图表）**：[`FRONTEND_STYLE.md`](./FRONTEND_STYLE.md)（改任何界面必读，含三档动效、滚动数字、图表动效、截断悬浮、安全操作与主题规范）。
- **Go**：[`GO_STYLE.md`](./GO_STYLE.md)（Uber / Google / Effective Go + 本仓库）。**不是**阿里巴巴 Java 手册。
- **Java**：阿里巴巴 Java 开发手册（仅 `tools/jmx-helper`、`internal/jvm/testdata`）。

硬性底线：

1. 禁止继续膨胀已超标文件（如 `QueryEditor.tsx`、`App.tsx`、`store.ts`、`methods_file.go`、`methods_db.go`）。
2. 能拆包拆包，能拆类拆类，能拆 hook 拆 hook。新逻辑写到新文件，旧上帝文件只接线。
3. 用户可见文案走 `shared/i18n`，禁止手改 `frontend/wailsjs/`。
4. Go 绑定层保持薄，返回 `connection.QueryResult`；驱动实现放 `internal/db`。
