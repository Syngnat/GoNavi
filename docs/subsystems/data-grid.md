# DataGrid

## 职责与边界

负责表数据和查询结果的虚拟滚动、单元格/行选择、编辑草稿、复制粘贴、筛选排序与保存交互。不负责数据库方言的执行实现；SQL 生成和落库由 `internal/app` 与对应驱动完成。

## 真源

- 页面编排：`frontend/src/components/DataGrid.tsx`、`DataGridShell.tsx`、`DataViewer.tsx`、`dataViewer/dataViewerEditLocatorLoader.ts`、`dataViewer/hooks/useDataViewerQueryCancellation.ts`、`useDataGridMetadata.ts`
- 表元数据请求缓存与失败识别：`frontend/src/utils/tableMetadataRequestCache.ts`、`frontend/src/utils/tableMetadataConnectionFailure.ts`
- 单元格选择与交互：`frontend/src/components/dataGrid/batchActions/`
- 剪贴板载荷与解析：`dataGridClipboardPayload.ts`、`dataGridClipboardPaste.ts`
- 单元格复制矩阵：`dataGridSelectionCopy.ts`
- 复制事件与菜单：`dataGrid/v2Actions/useDataGridV2ColumnActions.ts`
- 编辑草稿：`dataGrid/hooks/useDataGridCellEditing.ts`、`useDataGridCommit.ts`
- 横向虚拟滚动与表头同步：`dataGridVirtualScroll.ts`、`dataGridStylesTable.ts`、`dataGrid/hooks/useDataGridHorizontalVirtualScroll.tsx`、`useDataGridLayoutEffects.ts`、`useDataGridExternalScroll.ts`、`useDataGridPageFind.ts`

## 运行时路径

1. 鼠标拖选、Shift 点击或键盘移动更新 `currentSelectionRef`，同时同步 DOM 高亮和 React `selectedCells`。
2. `copy` 事件在触发时读取最新选区引用，生成 TSV/HTML/CSV/Markdown/JSON 载荷并同步写入事件剪贴板。
3. `paste` 事件优先读取应用内 JSON，其次 HTML、CSV、纯文本；按粘贴起点和可见列顺序映射到目标行。
4. 粘贴先写入 `modifiedRows` / `modifiedColumns` 草稿，再由保存或自动提交链路落库。

## 状态与不变量

- 复制必须使用事件发生时的最新选区，不能依赖可能滞后一帧的 React state。
- 已存在单元格或整行选区时，页面残留的 DOM 文本选区不得抢占复制。
- 单元格复制保持可见行列顺序；稀疏矩阵缺失位置写空字符串。
- 单值粘贴可填充多单元格选区；矩阵粘贴按起点平铺，越过边界必须提示。
- 截断预览值禁止粘贴写回，避免覆盖数据库原始 LOB。
- 提交变更集时，对带首尾空白的列名仅拦截实际命中或抢先遮蔽普通键的 `writableColumns` 映射条目，定位列冲突检查按小写比对，避免误拦普通列编辑或漏拦大小写冲突。
- SQLite 原表按单个普通主键定位时，仅更新非定位列且无别名映射的批次可以保留列名首尾空格。右键置 NULL、撤销、提交和还原都使用原始列名。其他驱动、定位歧义和增删仍走原有保护。
- 已知字符列（含 `ntext`、`citext`、`bpchar`、`FixedString`、`Nullable(...)` / `LowCardinality(...)` 及带修饰词/数组后缀的文本类型）在显示、复制、内联/行/JSON 编辑器、数据预览面板、批量填充/置 NULL 与剪贴板粘贴路径统一保留原始日期时间字符串并按严格字符串相等比对，不吞掉时区偏移或 `T`/空格差异。
- 虚拟表横向同步区分「有数据（存在 `.ant-table-tbody-virtual-holder`）」与「空数据回退（`rc-table` 退回常规 `.ant-table-body`）」两条路径：进入空表或未命中虚拟滚动宿主时必须经 `resetDataGridHeaderToNativeScroll` 清除遗留的 `.ant-table-header > table` inline `translate` 与固定表头 `--gn-datagrid-h-scroll`，回退到原生 `header.scrollLeft` 与 `body.scrollLeft` 同步。
- `[data-horizontal-scroll-sync="transform"]` 下的固定表头单元格覆盖规则仅作用于非空表格（`:not(.data-grid-empty)`），保证空表下选择列、行号列与左右固定列保留原生 `position: sticky`。
- `DataViewer` 加载表编辑定位元数据时优先调用 `DBGetColumnsWithCancel`（并在取消/切换表时通过 `CancelQuery` 终止后端请求、清理 `tableMetadataRequestCache` 在途条目）；`tableMetadataRequestCache` 不缓存 `{ success: false }` 失败结果，避免重连后命中过期失败。
- 当列元数据因建连超时、冷却、网络不可达、认证/隧道失败或取消而失败时，`DataViewer` 直接中止本次表加载并向用户报告真实错误，不回退为伪造的全列定位、不污染 `pkKeyRef`、也不再串行触发主查询；`useDataGridMetadata` 同样对连接类失败立即停止重试，并统一通过 `buildRpcConnectionConfig` 归一化 `DBGetColumns` / `DBGetForeignKeys` / `DBGetIndexes` 请求配置。

## 失败语义

- 剪贴板为空、缺少粘贴锚点、只读网格或目标越界时不写入草稿，并给出明确提示。
- 富格式不可用时回退纯文本；复制是否成功以实际写入结果为准。
- 粘贴矩阵没有有效可写单元格时不产生保存草稿。

## 验证

```bash
cd frontend
npx vitest run src/components/dataGrid src/components/dataGridClipboardPaste.test.ts src/components/dataGridSelectionCopy.test.ts src/components/useDataGridBatchActions.test.tsx src/components/DataGrid.empty-horizontal-scroll.test.tsx src/components/dataGridVirtualScroll.test.ts src/components/DataGrid.layout.test.tsx src/components/DataViewer.refresh-cancel.test.tsx src/components/DataViewer.primary-key.test.tsx src/components/useDataGridMetadata.test.tsx src/utils/tableMetadataRequestCache.test.ts src/utils/tableMetadataConnectionFailure.test.ts
npx tsc --noEmit
```

涉及原生剪贴板的行为仍需在 macOS 与 Windows 桌面 WebView 中各做一次手工复制粘贴验证。
