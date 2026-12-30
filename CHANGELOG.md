# Changelog

## Unreleased

### 中文

- **新增**：提供可选的液态玻璃外观质感开关，并支持灵动、干脆、精简三档界面动效切换。
- **新增**：数据导入与数据同步入口新增按需开启的回滚快照开关，并实时展示快照备份的表与行级进度。
- **优化**：全面重构 Redis 键值浏览器与实时实例监控面板，提升大数据查看流畅度与监控图表顺滑度。
- **优化**：升级云端备份与恢复向导，支持按分类清晰查看合并或覆盖策略，并提升双向同步可靠性。
- **优化**：支持配置侧边栏自动打开对象概览，并优化多模式对象概览与表概览加载速度。
- **优化**：应用内更新日志改用面向普通用户的清晰摘要，并自动适配当前界面语言显示。
- **修复**：修复数据网格与 SQLite 在特殊列名或空白列场景下的更新异常，以及若干界面交互与稳定性问题。

### English

- **New**: Added an optional Liquid Glass appearance toggle and three UI motion tiers (Fluid, Snappy, and Reduced).
- **New**: Added an opt-in rollback snapshot switch with live table and row progress for data import and synchronization.
- **Improved**: Redesigned the Redis key browser and live instance monitor for smoother large-value inspection and real-time charts.
- **Improved**: Upgraded the cloud backup and restore dialog with clear per-category merge/replace guidance and more reliable bidirectional sync.
- **Improved**: Added an option to automatically open object overviews from the sidebar and accelerated multi-schema and table overview loading.
- **Improved**: Rebuilt in-app release notes into concise, user-friendly summaries that automatically match your interface language.
- **Fixed**: Fixed data grid and SQLite update issues with whitespace or blank column names along with several UI and stability fixes.
