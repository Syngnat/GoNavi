# Changelog

## Unreleased

### 中文

- **新增**：新增原生 Arch Linux 桌面安装包与 AUR 构建配置，支持 Arch、Manjaro、EndeavourOS 等发行版直接通过包管理器安装与卸载。
- **修复**：修复通过 PgBouncer 连接池连接 PostgreSQL 时因启动参数被拒或未填写数据库名导致连接失败的问题。
- **优化**：开发测试版更新日志改为仅展示相对上一开发版的增量变更，避免重复列出历史条目。
- **优化**：数据表右键“复制本行为新增行”改为一键直接追加到底部并自动定位，同时修复在底部新增行直接粘贴表格数据时内容丢失的问题。
- **修复**：修复 AI 助手运行中（包括只读 SQL 工具执行与审批等待阶段）点击停止按钮无响应的问题，支持立即中止当前步骤并跳过后续排队工具。
- **修复**：修复从模型供应商目录再次进入已保存的插件提供方时新建空白草稿、导致已获取模型列表丢失并回退到默认模型的问题。
- **新增**：数据表列筛选支持从数据库统计全量特定值及出现次数，方便直接查看全部离散值并及时发现异常数据。
- **新增**：SQL 编辑器新增括号范围实时高亮与双击选中，并在数据表与 SQL 编辑器右键菜单中支持按列类型智能加引号的逗号拼接。
- **新增**：关于页面新增赞助商横排展示区，并在应用内与项目文档同步补充官方 QQ 问题反馈群入口。
- **优化**：重做插件市场、已安装管理、市场来源与本地安装界面，支持流畅切页动效、评价时间格式化与详情缓存预热以减少闪烁。
- **修复**：修复数据表多选单元格复制误带左侧行号的问题，以及插件 AI 供应商离线误报、多格式协议支持、密钥保存重复、删除受阻与并发计数异常。
- **新增**：新增 A6API 赞助商高速通道与账号登录插件体验，支持查看每日免费额度、签到解锁、免费密钥一键填入与好友邀请奖励。
- **新增**：重构 AI 模型供应商目录与编辑工作台，内置模型目录自动补全、气泡式模型选择、上下文窗口档位切换、自定义请求体及 Responses 协议切换。
- **新增**：数据比对与数据同步新增视图、函数、存储过程与触发器等可编程对象支持，并区分 TDengine 超级表、普通表与子表同步。
- **新增**：提供可选的液态玻璃外观质感开关，并支持灵动、干脆、精简三档界面动效切换。
- **新增**：重构「关于 GoNavi」双栏工作台，支持版本升级流程一览、镜像延迟状态动态展示与右侧常驻更新日志。
- **新增**：数据导入与数据同步入口新增按需开启的回滚快照开关，并实时展示快照备份的表与行级进度。
- **优化**：扩展全局液态玻璃外观至侧栏连接树、顶栏标签页、设置中心、Redis、Nacos 与云端备份工作台并统一微缝布局。
- **优化**：全面重构 Redis 键值浏览器与实时实例监控面板，补充局部扫描与一键加载全部提示，并同步更新侧栏键数统计。
- **优化**：显著优化侧栏与分栏宽高拖拽及标签页切换流畅度，减少后台编辑器的额外资源与显存占用。
- **优化**：升级云端备份与恢复向导，支持按分类清晰查看合并或覆盖策略，并提升双向同步可靠性。
- **优化**：支持配置侧边栏自动打开对象概览，并优化多模式对象概览与表概览加载速度。
- **优化**：应用内更新日志改用面向普通用户的清晰摘要，并自动适配当前界面语言显示。
- **修复**：修复 Nacos 配置详情偶发白屏、插件模型供应商首次进入延迟、关于页检查更新重复弹窗及数字滚动对齐等界面体验与稳定性问题。
- **修复**：修复数据网格与 SQLite 在特殊列名或空白列场景下的更新异常，以及若干界面交互与稳定性问题。

### English

- **New**: Added native Arch Linux desktop packages and AUR build definitions for direct installation and removal via pacman on Arch-based distributions.
- **Fixed**: Fixed PostgreSQL connections through PgBouncer failing when startup parameters are rejected or when the database name is left blank.
- **Improved**: Development build release notes now display only incremental changes since the previous dev build instead of repeating earlier unreleased items.
- **Improved**: Duplicating a row as new in the data grid now appends and scrolls to the new row in one click, and pasting tabular data onto a newly added bottom row preserves all pasted rows.
- **Fixed**: Fixed the AI assistant stop button becoming unresponsive while running (including during read-only SQL tool execution and approval waits) so active runs cancel promptly without starting remaining queued tools.
- **Fixed**: Fixed reopening an already configured plugin AI provider from the provider directory creating a blank draft instead of loading saved models and the selected model.
- **New**: Added database-backed distinct value counts in data grid column filters so you can inspect all values across the full table and spot anomalies quickly.
- **New**: Added live bracket-scope highlighting and double-click inner selection in the SQL editor, plus column-type-aware smart-quoted comma joining in both the data grid and SQL editor context menus.
- **New**: Added a compact horizontal sponsors showcase to the About GoNavi page and published the official QQ feedback group across the app and documentation.
- **Improved**: Redesigned the Plugin Hub marketplace, installed details, market sources, and local install views with smooth tab transitions, formatted review timestamps, and detail caching to eliminate flicker.
- **Fixed**: Fixed multi-cell copy accidentally including row numbers in the data grid, plus plugin AI provider offline status, Gemini and Claude protocol formats, duplicate key creation, key deletion errors, and concurrency counter bugs.
- **New**: Added A6API sponsor fast-lane support and enhanced account-login plugin workspaces with daily free quota tracking, check-in status, one-click free key fill, and invite rewards.
- **New**: Redesigned the AI provider directory and editor workbench with automatic public model catalog matching, bubble model selection, context-window tier toggles, custom request bodies, and Responses protocol switching.
- **New**: Added schema comparison and synchronization support for programmable objects (views, functions, procedures, and triggers), plus native TDengine super/normal/child table handling.
- **New**: Added an optional Liquid Glass appearance toggle and three UI motion tiers (Fluid, Snappy, and Reduced).
- **New**: Redesigned the About GoNavi dual-pane workbench with an upgrade pipeline overview, live mirror latency flow, and a persistent release notes sidebar.
- **New**: Added an opt-in rollback snapshot switch with live table and row progress for data import and synchronization.
- **Improved**: Extended the Liquid Glass appearance across the connection tree sidebar, top tab bar, Settings Center, Redis, Nacos, and Cloud Backup workbenches with unified micro-gap spacing.
- **Improved**: Redesigned the Redis key browser and live instance monitor with clearer partial-scan guidance, one-click load-all support, and synced sidebar key counts.
- **Improved**: Smoothed panel width/height drag-resizing and tab switching while reducing background editor memory and GPU usage.
- **Improved**: Upgraded the cloud backup and restore dialog with clear per-category merge/replace guidance and more reliable bidirectional sync.
- **Improved**: Added an option to automatically open object overviews from the sidebar and accelerated multi-schema and table overview loading.
- **Improved**: Rebuilt in-app release notes into concise, user-friendly summaries that automatically match your interface language.
- **Fixed**: Fixed occasional blank Nacos configuration detail views, initial plugin provider list delays, duplicate update release-notes modals on the About page, and rolling-number vertical alignment issues.
- **Fixed**: Fixed data grid and SQLite update issues with whitespace or blank column names along with several UI and stability fixes.
