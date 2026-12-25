# 用户管理

## 职责与边界

- 负责：按连接查看和编辑账号/角色属性、口令、全局权限、对象权限、成员关系，生成 SQL 预览，确认风险后执行，并导出账号脚本。
- 对象权限支持从对象树逐项编辑，也支持在「批量授权」弹窗中模糊搜索数据库/表后批量加入草稿。
- 不负责：数据源认证协议、连接管理、通用 SQL 编辑器执行。账号语句的方言生成与执行在 `internal/dbuser/`。
- 批量授权只修改前端草稿，不直接调用数据库；必须继续经过现有预览、SQL 审计、生产风险确认和指纹校验。

## 真源

- 绑定层：`internal/app/methods_user_management.go`、`methods_user_management_apply.go`
- 权限校验、分组与键：`internal/dbuser/grants.go`
- 各方言计划：`internal/dbuser/<family>/plan*.go`
- 工作台编排：`frontend/src/components/userManagement/useUserManagementConsole.ts`、`UserManagementHeader.tsx`（复用 `frontend/src/components/common/WorkbenchConnectionTreeSelect.tsx` 统一分组树形连接选择器）
- 草稿与 diff：`frontend/src/components/userManagement/usePrincipalDraft.ts`、`userManagementDraft.ts`
- 对象权限页：`frontend/src/components/userManagement/editor/ObjectPrivilegesTab.tsx`、`ObjectPrivilegesTab.css`、`ObjectTargetToolbar.tsx`、`objectPrivilegeUnifiedTree.ts`、`ManualObjectTarget.tsx`
- 批量授权入口/弹窗：`BatchObjectGrantEntry.tsx`、`BatchObjectGrantModal.tsx`
- 批量搜索与合并模型：`batchObjectGrants.ts`、`useBatchObjectGrantState.ts`、`useBatchGrantCatalog.ts`、`useBatchGrantMerge.ts`
- 目录元数据缓存：`frontend/src/components/userManagement/editor/useObjectCatalog.ts`
- 文案：`shared/i18n/*.json`

## 运行时路径

```text
用户管理 → 选择账号/角色 → 对象权限 → 批量授权
  -> 本地模糊过滤数据库，或经 DBGetTables 读取当前库/模式的表
  -> 勾选对象与权限，mergeBatchGrants 写入 draft.grants
  -> buildChangeRequest 生成 grantsAdd / grantsRevoke
  -> UserMgmtPreview（服务端重新探测并生成 Plan + fingerprint）
  -> ApplyReviewModal + 风险确认
  -> UserMgmtApply（校验连接保护与 fingerprint）
  -> dbuser.BuildPlan → GroupGrants → 方言 GRANT/REVOKE
  -> 执行并写 SQL 审计（只保存脱敏后的 display）
```

## 状态与不变量

- 编辑器页签栏固定在顶部，滚动下沉到各页签面板；对象权限页将左侧对象栏（顶部吸顶搜索/筛选与快捷操作栏、统一对象树）与右侧权限矩阵以竖线分隔为两个等高独立滚动区，滚动任一侧不影响另一侧同屏可见性。已授权与未授权对象合并在同一棵对象树中按层级展示（表/视图/例程/序列/列统一归属到对应库或模式下），已授权节点通过标签/子项计数徽章区分并置顶排序，未授权节点无额外标识；顶部吸顶栏支持关键词多词模糊搜索、「全部 / 已授权」切换、「批量授权」以及按需弹出的「手动指定」入口。
- 批量弹窗中的选择只存在于当前打开会话；加入草稿或关闭后清空。
- 模糊搜索大小写不敏感；空格分隔的多个词必须同时命中。
- 搜索结果与单次选择上限均为 200；超出时显示截断提示，已选跨多次搜索结果累计。
- 一次批量加入只使用一个对象层级（数据库或表）的一套权限，权限按 `profile.privileges[].scopes` 过滤。
- 目标必须通过 `tableTarget` / `database` 目标规则生成；`database-schema` 布局始终绑定顶部当前库，避免 SQL Server 的数据库用户被错误地跨库执行。Oracle/达梦的 `schema` 布局把所选容器作为对象属主。
- 数据库布局（MySQL、ClickHouse、TDengine）可在多个库之间切换表格容器并累计选择；数据库级批量授权只在 `objectScopes` 与权限目录都覆盖 `database` 时出现。
- 同目标同权限已存在时不重复追加；本次要求 `WITH GRANT OPTION` 时只允许从 false 升级为 true，不反向降级。
- 已有 DENY 不会被批量 GRANT 覆盖；界面提示改为在对象权限矩阵中单独调整。
- 批量模型不生成 SQL，不绕过只读连接、结构修改保护、预览或 Apply 指纹校验。

## 失败语义

- 数据库清单加载失败：侧栏显示空清单，批量入口无法选择对应对象；原页面其余编辑不受影响。
- 表清单加载失败：弹窗保留已选对象和权限，显示错误与重试；不能凭空构造表目标。
- 无匹配结果：显示空状态，不自动放宽搜索范围。
- 预览失败、连接保护、生产风险取消或 fingerprint 不一致：沿用现有用户管理错误处理，不执行任何语句。
- 执行中途失败：沿用 `dbuser.Execute` 的部分成功语义与现有结果面板，不宣称整批成功。

## 验证

```bash
cd frontend
npx vitest run src/components/userManagement
npx tsc --noEmit

cd ..
go test ./shared/i18n ./internal/app ./internal/dbuser/...
go generate ./shared/i18n
```

真机验证需覆盖：MySQL 多库表批量授权、PostgreSQL/SQL Server 当前库表批量授权、Oracle/达梦按模式批量授权，以及预览后取消、只读连接和已有 DENY 对象。

## 已知边界

- 批量授权不提供 DENY、列级权限或例程/序列批量选择；这些仍从对象树或手动目标编辑。
- 不做“全部数据库的所有表”一次性扫描。表搜索只加载当前选中的库/模式，避免元数据查询拖垮连接。
- 批量面板不支持跨数据库搜索所有表；需要跨库时逐个切换库并利用已选对象累计。
