# GoNavi 前端开发、交互与动效规范手册

本手册是 GoNavi 前端（`frontend/src/**`）的唯一权威规约，与 [`GO_STYLE.md`](./GO_STYLE.md) 并列。

**AI 与开发者入口**：[`AGENTS.md`](./AGENTS.md)、[`CLAUDE.md`](./CLAUDE.md)、[`.cursor/rules/gonavi-frontend.mdc`](./.cursor/rules/gonavi-frontend.mdc)、[`docs/code-standards.md`](./docs/code-standards.md) 均指向本文件；**凡新增或改动任何前端页面、弹窗、列表、监控面板或图表前，必须先核对本手册，无需用户逐次提醒。**

标记：**【强制】** 必须执行（并由单测/CI 门禁执门）；**【推荐】** 默认执行；**【禁止】** 红线一票否决。

---

## 1. 组件架构、状态与体积拆分

**【强制】**

1. 仅使用 React 18 函数组件 + antd 5 + Zustand + 现有 `v2-theme-*.css`；禁止引入 Electron 或新的 UI/状态库。
2. 新建生产源文件建议 ≤ 400 行、硬上限 **800 行**；单个组件/函数 ≤ 120 行；测试文件 ≤ 1500 行。
3. 禁止净增存量债务文件：`QueryEditor.tsx`、`App.tsx`、`store.ts`、`DataGrid.tsx`、`Sidebar.tsx`、`queryEditor/QueryEditorHelpers.ts`。新能力必须拆分到特性子目录（如 `components/redisViewer/`、`components/redisMonitor/`）。
4. 数据解析、格式化、过滤排序等纯逻辑必须抽离到无 React 依赖的 `.ts` 模块并配单测；新增 Zustand 状态写独立 slice。
5. 新代码禁止以 `any` 作为默认类型；`frontend/wailsjs/` **0 行手改**。

---

## 2. 【强制】动效规范（GoNavi 三档动效系统）

> GoNavi 全局内置 **灵动（`fluid`）/ 干脆（`snappy`）/ 精简（`reduced`）** 三档动效与 **低配模式（`gn-low-spec`）**。
> **任何新增或重设计的前端面板、交互控件与数据图表，交付时必须一次性补齐以下全部动效项，严禁“先做静态界面、等用户提醒再补动效”。**

### 2.1 交付前 6 项动效强制自查表

| 序号 | 动效维度 | 强制实现方式 | 关键真源 |
|---|---|---|---|
| 1 | **滑动选择器 & 树选中高亮** | 所有自定义 Tabs、分段切换（Segmented）、过滤胶囊，**必须使用实体滑块原语 `<GonaviSlidingActivePill />`**（真实白底/下划线物理弹簧滑移，并同步登记 `slidingSurfaceRegistry.ts` 作为兜底）；原生 `antd-radio-group` / `antd-tabs` / 目录树走 `slidingSurfaceRegistry.ts`，禁止静态硬切 | `ui-kit/primitives/SlidingActivePill.tsx`、`motion/slidingSurfaceRegistry.ts` |
| 2 | **入场与切页过渡** | 卡片/KPI/图表网格用 `--gn-stagger-step` 错峰淡入；同结构多标签切页必须在舞台容器挂 `key={activeTab}` 确保每次切换重放淡入滑入 | `frontend/src/styles/motion/motionTokens.css`、`motionPrimitives.css` |
| 3 | **触觉交互微动效** | 按钮、图标钮、胶囊、卡片统一使用 `motionTokens.css` 变量（`--gn-dur-instant/fast/base`、`--gn-ease-out/pop`、`--gn-motion-hover-lift`、`--gn-motion-press-scale`、`--gn-motion-icon-hover-scale`） | `controlsAndWorkspacesMotion.css` |
| 4 | **数据图表与实时监控动效** | **【禁止】绕过 `resolveChartMotionConfig()` 直接写死图表动画！** 静态/按需图表走 `resolveChartMotionConfig(level)`（`fluid`: 420ms、`snappy`: 220ms、`reduced`/`gn-low-spec`: 关闭）；**实时轮询流式图表必须传 `{ mode: 'live' }` 并配 `dot={false}`**（关闭每次轮询重播 20 条 rAF 与无限 SVG 脉冲，动效由入场错峰与 `<RollingNumber />` 承担；后台静默轮询不转刷新图标） | `frontend/src/utils/chartMotion.ts`、`components/common/RollingNumber.tsx` |
| 5 | **弹窗 / 浮层 / 编辑器零闪烁** | 禁止在 `.ant-modal-mask` / `.ant-drawer-mask` 挂静态 `animation`；禁止直接动画化 `rc-trigger` 浮层根节点；Monaco 初始化后首帧同步就绪不闪白；编辑弹窗用 `defaultValue` + `destroyOnHidden` | `menuOverlayMotion.css`、`useAppAntdTheme.motion.test.ts` |
| 6 | **拖拽 60fps & 自动降级** | 分割线拖拽期间通过 `[data-*-resizing="true"]` 暂停过渡并走非继承 `@property` 变量；所有动画必须完整兼容 `fluid / snappy / reduced / gn-low-spec / prefers-reduced-motion` | `motionTokens.css`、`low-spec-runtime.css` |

### 2.2 动效编写红线

**【禁止】**

1. **禁止 `transition: all`**：必须显式声明 `transition-property`（仅限合成器友好属性如 `transform`、`opacity`，以及轻量颜色/边框/阴影过渡）。
2. **禁止对整个工作区写 `transform: none !important` 或写死 `scale(0.98) !important`**：这会误杀 GoNavi 全局按钮悬停微浮并在精简模式下破坏降级。若 28px 表格行内小图标需避免上下跳动，仅精确限定该行内操作容器并保留 `.anticon` 缩放反馈。
3. **禁止落定态残留 `transform`**：所有 `@keyframes` 结束帧必须为 `transform: none`，避免创建多余 stacking context 导致内部 `position: fixed` / Monaco 浮层错位。
4. **禁止无休止无限循环动画、常驻 `will-change` 与隐藏页签空转**：严禁在实时图表曲线或监控顶栏挂无限循环的 60/120fps CSS/SVG 脉冲；禁止对空闲数字卷筒（`.gn-rolling-number-reel`）与空闲滑块（`.gn-sliding-active-pill`）常驻 `will-change`；隐藏工作台页签内的动效预览（如 `MotionLevelPreviewStage`）与失焦/空闲监控页必须自动暂停定时器与 rAF。
5. **新动效样式文件必须加入自动化门禁**：凡新增含动效规则的 CSS 文件，必须登记进 `frontend/src/appShell/hooks/useAppAntdTheme.motion.test.ts`；凡新增滑动表面，必须补 `frontend/src/motion/slidingSurfaceEngine.test.ts` 用例。

---

## 3. 主题适配、Liquid Glass 液态玻璃质感、排版与防截断

### 3.1 【强制】Liquid Glass 液态玻璃质感规范（可选开关，默认关闭）

> GoNavi V2 内置一套统一的 **Liquid Glass（液态玻璃）** 可选材质系统，由用户设置 `appearance.liquidGlass` 控制（**默认关闭 `false`**，用户可在 **设置中心 → 主题与外观 → 显示与字体 → 液态玻璃质感（Liquid Glass）** 按需开启），由 `useAppLayoutEffects.ts` 同步到 `body[data-liquid-glass="on" | "off"]`，真源令牌位于 [`frontend/src/styles/motion/liquidGlassControls.css`](./frontend/src/styles/motion/liquidGlassControls.css)。
> **凡新增任何卡片面板、Tab 切换条、分段开关、胶囊过滤组、主/次/危险按钮与状态徽章，必须同时提供“默认清爽实体面”与 `body[data-liquid-glass="on"]` 下的 Liquid Glass 材质适配，严禁默认无条件开启半透明模糊，也严禁开启开关后新界面漏掉玻璃质感。**

1. **双态适配范围（开启开关时必须全覆盖，关闭时回归干净实体 V2 风格）**：
   - **Tab 切换与分段控件**：默认使用清晰实体底面 + 物理弹簧滑块 `<GonaviSlidingActivePill />`；在 `body[data-liquid-glass="on"]` 下自动升级为内凹半透明磨砂底槽（`--gn-glass-bg-track` + `--gn-glass-track-shadow`）配浮起的液态玻璃实体滑块（`--gn-glass-bg-pill` + `--gn-glass-shadow-pill`），覆盖工作台主 Tab、通用 AntD Tabs、插件停靠 Tab、分段开关、设置胶囊与筛选条。
   - **操作按钮与状态胶囊**：在 `body[data-liquid-glass="on"]` 下，次按钮走 `--gn-glass-bg-control` + `--gn-glass-border` + `--gn-glass-shadow-control`；主按钮走半透明强调渐变 + 顶边高光反射 `inset 0 1px 0 rgba(255,255,255,0.42)` + 柔和主题色辉光；危险按钮与状态徽章走对应语义色半透明玻璃洗底 + 顶边高光。
   - **仪表盘 / 监控卡片与壳体玻璃卡**：默认使用实体 `--gn-bg-panel-2` + `--gn-br-1` + `--gn-shadow-sm`；在 `body[data-liquid-glass="on"]` 下，由顶层 `.gn-v2-app-root` 铺一张统一的淡色多径向微光画布，各玻璃板块（左侧连接树、顶部 Tab 栏、设置中心导航与内容卡、关于页/云端备份卡片等）各自保持 `12px` 四角圆弧玻璃描边 + `--gn-glass-specular` 顶边高光 + 紧贴边缘的微投影（避免宽外阴影被父级 `overflow: hidden` 硬切出灰竖线）。
   - **【强制 1px 微缝】** Liquid Glass 模式下相邻玻璃板块之间及玻璃壳体与窗口边缘之间**统一采用 `1px` 微缝**（外边距/内边距/卡片 `gap` 均为 `1px`），确保既完整呈现 `12px` 圆角玻璃弧线、又紧凑无大块割裂留白；且**严禁在祖先容器上同时写 `overflow: hidden` 与 `border-radius`**（会触发 WebKit 隔离子级 `backdrop-filter` 导致毛玻璃失效）。
2. **开关门禁、单层模糊、三主题与低配降级铁律**：
   - **【强制门禁】** 所有 `backdrop-filter`、半透明毛玻璃渐变与镜面边框规则**必须限定在 `body[data-liquid-glass="on"]` 选择器之下**（默认 `off` 状态不得泄露任何玻璃样式，且由 `useAppAntdTheme.motion.test.ts` 自动化拦截）；
   - **【强制单层模糊】严禁嵌套 `backdrop-filter`**（最大模糊深度 ≤ 1、半径 ≤ `8px`）：仅顶栏/活动主 Tab 等极少数静止顶层壳体可使用轻量 `backdrop-filter`，卡片内部的胶囊、按钮、轨道、滑块及大面积实时图表卡片**严禁**叠加 `backdrop-filter`，统一通过半透明渐变 + `--gn-glass-specular` 高光顶边 + 阴影呈现玻璃层次，避免 macOS Retina 多通道模糊拉满 GPU；
   - 必须同时兼顾浅色、暗黑（`body[data-theme="dark"]`）与自定义主题（强调色全部通过 `color-mix(in srgb, var(--gn-accent) ...)` 派生）；
   - `body.gn-low-spec` 下由 `useAppLayoutEffects.ts` 自动强制 `data-liquid-glass="off"`，同时 CSS 兜底 `backdrop-filter: none`，确保低配/无 GPU 机器零掉帧。

### 3.2 主题、排版与防截断

**【强制】**

1. **全主题原生适配（浅色 / 暗黑 / 自定义主题）**：
   - 严禁硬编码背景与文字色（如 `#ffffff`、`#f0f2f5`、`#141414`、`#1f1f1f`）；统一消费 `--gn-bg-canvas`、`--gn-bg-panel-2`、`--gn-bg-input`、`--gn-bg-hover`、`--gn-bg-active`、`--gn-bg-selected`、`--gn-br-1/2/3`、`--gn-fg-1/2/3/4`、`--gn-accent`、`--gn-accent-soft`、`--gn-accent-strong`、`--gn-danger`。
   - **禁止**在工作台样式里写 `background: var(--gn-bg-panel);`（会破坏透明毛玻璃主题契约，`WorkbenchThemeSurface.layout.test.ts` 直接拦截）。
   - 主操作按钮与浅色/自定义主题强调色叠加时，文字色必须走 `var(--gn-ant-on-primary, #ffffff)` 或柔和强调底配 `--gn-accent-2`，禁止出现白底白字或低对比度看不清按钮。
2. **徽章 / Tag 视觉绝对居中**：
   - 所有胶囊与 AntD `Tag` 统一使用 `display: inline-flex; align-items: center; justify-content: center; line-height: 1;`；
   - 使用 `letter-spacing` 的短大写标签必须补等量 `text-indent` 抵消末尾字距导致的左偏；
   - 图标与文字之间使用 `gap`，并将 `.anticon + span { margin-inline-start: 0 !important; }`。
3. **【强制】文本显示不全悬停显示全文**：
   - 凡启用 `ellipsis` / `text-overflow: ellipsis` 的表格列、树节点、检查器标题、详情头与参数值，必须配备**溢出感知悬浮提示**（如 `RedisOverflowTooltip`），且 AntD 表格列必须设 `ellipsis: { showTitle: false }` 避免原生气泡重影；
   - 触发规则：**仅在实际溢出（`scrollWidth > clientWidth + 1`）或内容被折叠隐藏时弹出**，全文已完整可见时保持静默；浮层内容必须支持 `white-space: pre-wrap; word-break: break-all;` 防止超长无空格串撑爆屏幕。
4. **图表轴刻度防漂移与边缘留白**：实时轮询的时间轴折线/面积图必须传入固定比例锚点 `ticks`（如 0% / 25% / 50% / 75% / 100%，配 `interval={0}` + 等宽 `tabular-nums`），严禁放任 D3 自动重算刻度导致底部时间标签每秒左右抖动；X 轴最右侧必须预留 ≥ 32px `margin.right`（覆盖末刻度半宽）避免 `HH:MM:SS` 末尾数字被裁切。
5. **KPI 数值与单位排版防抖**：同一组 KPI 卡片主数值统一字号（`20px`）与等宽数字（`font-family: var(--gn-font-mono); font-variant-numeric: tabular-nums;`）；单位徽章置于卡片标题栏或固定右对齐位，**严禁把单位直接紧贴在可变位数的滚动数字右侧导致单位随 1/2/3 位数变化不断左右跳动**；迷你 Sparkline 置主行右侧，底栏独享全宽并配溢出悬浮全文。
6. **监控/工作台外壳禁用误选**：监控面板与导航/图表外壳统一 `user-select: none; -webkit-user-select: none;`（仅 `input` / `textarea` / 显式代码区保留可选，配合一键复制按钮），防止鼠标划过图表和指标卡时整片变蓝。

---

## 4. 交互安全、空间效率与性能

**【强制】**

1. **危险操作隔离与二次确认**：
   - 「删除 / 清空 / 重置」等破坏性操作严禁紧贴「刷新 / 复制 / 导出」等高频安全按钮，必须通过竖向分隔线或独立操作组隔离；
   - 所有删除/批量删除必须配 `Popconfirm`（`okButtonProps={{ danger: true }}`），并透传后端/前端生产风险确认（`productionRiskConfirm` / `confirm*Mutation`），严禁绕过 `connectionReadOnly`。
2. **数据表多选与批量操作**：
   - 面向集合/键值/记录管理的数据表默认支持复选框多选 + 勾选后浮现的上下文批量删除与清空条；切换数据源对象、库、筛选或排序条件时自动重置已选状态。
3. **主从视图去冗余**：
   - 上下或左右主从分屏中，下半区/右半区详情检查器已可直接展示与编辑当前行时，主表不得重复堆砌「值预览列」和「行内操作列」；仅在「纯列表视图」下还原完整列。
4. **页内查找快捷键隔离**：
   - 包含代码/JSON/SQL 编辑器的工作区必须标注 `data-gonavi-editor-find-scope="true"` 并接入 `editorFindShortcutGuard.ts`，确保 `⌘F / Ctrl+F` 优先打开页内查找而不是被全局命令面板抢走。
5. **高密度列表流畅度**：
   - 未选中行禁止提前做全量 JSON 解析/美化，走按需格式化 + 有界 LRU 缓存；
   - 切对象时的加载遮罩加 130~190ms 延迟显现（快速返回零白闪）；大文本行数/字节统计用 `useDeferredValue`。

---

## 5. i18n、注释与验证门禁

**【强制】**

1. 用户可见文案一律走 `t()` 与 `shared/i18n/*.json`，六语言（`de-DE`、`en-US`、`ja-JP`、`ru-RU`、`zh-CN`、`zh-TW`）同提交同步并执行 `go generate ./shared/i18n`。
2. **禁止在 `/* */` 或 JSX `{/* */}` 块注释中写中文**（统一用 `//` 或英文），避免触发 CI i18n 扫描误报。
3. 前端改动完成前必须依次通过：
   ```bash
   go test -count=1 ./shared/i18n
   cd frontend && npx tsc --noEmit
   cd frontend && npx vitest run <受影响测试> src/appShell/hooks/useAppAntdTheme.motion.test.ts src/motion/slidingSurfaceEngine.test.ts src/styles/cssSyntax.test.ts src/components/WorkbenchThemeSurface.layout.test.ts
   cd frontend && npm run build
   ```
