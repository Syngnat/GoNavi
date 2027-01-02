# Changelog

## Unreleased

### 中文

- **修复**：修复导出数据与查询结果弹窗中导出格式、导出范围、导出字段及编码下拉菜单无法用鼠标点击选择的问题。
- **修复**：修复 PostgreSQL 及兼容数据库查看建表语句、导出 SQL 与读取索引列表时遗漏外键、检查约束、部分索引、表达式索引及索引列排序方向的问题。
- **修复**：修复数据表复制本行为新增行后，点击单元格意外取消复选框勾选，以及双击行内编辑时底部新增行滚出可视区域的问题。
- **修复**：修复 SQL 编辑器与数据表智能逗号拼接在多表关联、跨库跨模式、无分号多语句及表达式包裹场景下未按字符列自动补单引号的问题。
- **修复**：修复查询结果包含特殊非有限浮点值时，桌面查询、命令行输出与 AI 工具偶发结果序列化报错的问题。

### English

- **Fixed**: Fixed dropdown options for format, scope, columns, and encoding in the data and query result export dialog not responding to mouse clicks.
- **Fixed**: Fixed PostgreSQL and compatible databases omitting foreign keys, check constraints, partial indexes, expression indexes, and index column sort orders when viewing table DDL, exporting SQL, or listing indexes.
- **Fixed**: Fixed duplicating a row as new in the data grid losing its checkbox selection on cell click and jumping off-screen when double-clicked for inline editing.
- **Fixed**: Fixed smart comma joining in the SQL editor and data grid omitting single quotes for string columns across joins, multi-schema or cross-database queries, semicolon-less statements, and wrapped expressions.
- **Fixed**: Fixed JSON serialization errors across desktop queries, CLI output, and AI tools when query results contain non-finite floating-point values such as NaN or Infinity.

## 1.2.9

### 中文

- **安全**：强化只读连接与 AI、MCP 只读模式下的只读事务与 SQL 安全校验，并升级依赖组件以提升整体安全性。
- **新增**：内置全方言 SQL 语言服务引擎，提供实时语法诊断、多语句别名隔离补全与快速修复提示。
- **新增**：SQL 编辑器新增 DataGrip 风格格式化模式、括号范围实时高亮与双击选中，并在数据表和编辑器右键支持按列类型智能加引号的逗号拼接。
- **新增**：数据同步内置 MySQL、PostgreSQL 与 SQL Server 原生 CDC 变更捕获，新增视图、函数、存储过程与触发器同步及 TDengine 超级表子表分类支持。
- **新增**：数据导入与数据同步入口新增按需开启的回滚快照开关，并实时展示快照备份的表与行级进度。
- **新增**：提供可选的液态玻璃外观质感开关与灵动、干脆、精简三档界面动效切换，并覆盖侧栏、标签页、设置中心、Redis、Nacos 与云端备份工作台。
- **新增**：重构「关于 GoNavi」双栏工作台、AI 模型供应商目录与编辑工作台，并新增 A6API 赞助商高速通道、赞助商展示区与官方 QQ 问题反馈群入口。
- **新增**：升级 MCP 控制舱至 32 类本地与远程 AI 客户端接入，并重做插件市场、已安装管理、市场来源与本地安装工作台。
- **新增**：新增原生 Arch Linux 桌面安装包与 AUR 构建配置、Windows 7 全离线整合包以及通用 JSON 连接导入。
- **新增**：数据表列筛选支持从数据库统计全量特定值及出现次数，方便直接查看全部离散值并及时发现异常数据。
- **优化**：全面重构 Redis 键值浏览器与实时实例监控面板、会话管理工作台与驱动管理工作台，交互更清晰、状态反馈更及时。
- **优化**：升级云端备份与恢复向导，支持按分类清晰查看合并或覆盖策略，并提升双向同步可靠性。
- **优化**：显著降低桌面端长时间运行与大结果比对时的内存与显存占用，加速首屏启动、多模式对象概览与侧栏拖拽切页流畅度。
- **优化**：优化大结果集流式导出、XLSX 多层表头样式、多 SQL 日志全文展开与日期显示，并将应用内更新日志升级为面向用户的双语摘要。
- **优化**：数据表右键“复制本行为新增行”改为一键直接追加到底部并自动定位，同时修复在底部新增行直接粘贴表格数据时内容丢失的问题。
- **修复**：修复 AI 助手运行中（包括只读 SQL 工具执行与审批等待阶段）停止按钮无响应，以及重新进入已保存插件 AI 提供方时丢失模型列表的问题。
- **修复**：修复通过 PgBouncer 连接池连接 PostgreSQL 失败、SQL Server 批处理结果集与大库元数据卡顿、人大金仓系统目录冲突等数据库兼容问题。
- **修复**：修复数据表多选复制误带行号、空白列名更新、大整数筛选、Windows 在线更新与单实例残留、Nacos 详情偶发白屏及插件 AI 供应商状态异常。

### English

- **Security**: Strengthened read-only transaction and SQL safety enforcement for read-only connections and AI/MCP read-only mode, and updated core dependencies.
- **New**: Added a built-in multi-dialect SQL language service with live syntax diagnostics, multi-statement alias-aware completion, and quick-fix hints.
- **New**: Added DataGrip-style SQL formatting, live bracket-scope highlighting, double-click inner selection, and column-type-aware smart-quoted comma joining in the SQL editor and data grid.
- **New**: Added built-in native CDC adapters for MySQL, PostgreSQL, and SQL Server, plus programmable object sync (views, functions, procedures, triggers) and TDengine super/normal/child table support.
- **New**: Added an opt-in rollback snapshot switch with live table and row progress for data import and synchronization.
- **New**: Added an optional Liquid Glass appearance toggle and three UI motion tiers (Fluid, Snappy, Reduced) across the sidebar, tabs, Settings Center, Redis, Nacos, and Cloud Backup workbenches.
- **New**: Redesigned the About GoNavi dual-pane workbench and AI provider directory/editor with A6API sponsor fast-lane support, a sponsors showcase, and official QQ feedback group links.
- **New**: Upgraded the MCP cockpit to support 32 local and remote AI clients, and redesigned the Plugin Hub marketplace, installed management, market sources, and local install views.
- **New**: Added native Arch Linux desktop packages with AUR build definitions, a full offline Windows 7 package, and generic JSON connection import.
- **New**: Added database-backed distinct value counts in data grid column filters so you can inspect all values across the full table and spot anomalies quickly.
- **Improved**: Redesigned the Redis key browser, live Redis monitor, Session Workbench, and Driver Manager with clearer status feedback, filtering, and SQL inspection.
- **Improved**: Upgraded the cloud backup and restore dialog with clear per-category merge/replace guidance and more reliable bidirectional sync.
- **Improved**: Significantly reduced idle memory and GPU usage as well as large result-diff overhead, while accelerating startup, object overviews, panel resizing, and tab switching.
- **Improved**: Improved large-result streaming export, XLSX multi-row header styling, multi-statement SQL log expansion with full date timestamps, and concise bilingual in-app release notes.
- **Improved**: Duplicating a row as new in the data grid now appends and scrolls to the new row in one click, and pasting tabular data onto a new bottom row preserves all pasted rows.
- **Fixed**: Fixed the AI assistant stop button becoming unresponsive while running (including during read-only SQL execution and approval waits) and saved plugin AI providers losing their model list when reopened.
- **Fixed**: Fixed PostgreSQL connections through PgBouncer, SQL Server batch result handling and large-catalog stalls, and Kingbase system catalog conflicts.
- **Fixed**: Fixed multi-cell copy including row numbers, blank column name updates, large-integer filtering, Windows updater and single-instance leftovers, occasional blank Nacos views, and plugin AI provider status bugs.
