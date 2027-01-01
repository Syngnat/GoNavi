import { useCallback, useEffect, useMemo } from 'react';
import { message } from 'antd';
import type { V2ColumnHeaderContextMenuActionKey } from '../../V2TableContextMenu';
import {
  type DataGridClipboardPayload,
  writeClipboardPayloadToEvent,
} from '../../dataGridClipboardPayload';
import type { CopySqlError } from '../../dataGridCopyInsert';
import type { DataGridV2ActionsContext } from '../../useDataGridV2Actions';
import { formatClipboardCellText } from '../core/dataGridCellDisplay';
import { buildDataGridCommaJoinedText } from '../copy/copyCommaJoined';

export interface UseDataGridV2ColumnActionsInput {
  resolveContextMenuFieldName: DataGridV2ActionsContext['resolveContextMenuFieldName'];
  cellContextMenu: DataGridV2ActionsContext['cellContextMenu'];
  translateDataGrid: DataGridV2ActionsContext['translateDataGrid'];
  setCellContextMenu: DataGridV2ActionsContext['setCellContextMenu'];
  copyToClipboard: DataGridV2ActionsContext['copyToClipboard'];
  columnMetaMap: DataGridV2ActionsContext['columnMetaMap'];
  columnMetaMapByLowerName: DataGridV2ActionsContext['columnMetaMapByLowerName'];
  columnTypeMapByLowerName?: DataGridV2ActionsContext['columnTypeMapByLowerName'];
  handleCopyColumnData: DataGridV2ActionsContext['handleCopyColumnData'];
  applyColumnSort: DataGridV2ActionsContext['applyColumnSort'];
  autoFitColumnWidth: DataGridV2ActionsContext['autoFitColumnWidth'];
  connectionId: DataGridV2ActionsContext['connectionId'];
  dbName: DataGridV2ActionsContext['dbName'];
  pinnedLeftColumnScope: DataGridV2ActionsContext['pinnedLeftColumnScope'];
  pinnedLeftColumnNames: DataGridV2ActionsContext['pinnedLeftColumnNames'];
  setTablePinnedLeftColumns: DataGridV2ActionsContext['setTablePinnedLeftColumns'];
  displayColumnNames: DataGridV2ActionsContext['displayColumnNames'];
  toggleColumnVisibility: DataGridV2ActionsContext['toggleColumnVisibility'];
  setQueryOptions: DataGridV2ActionsContext['setQueryOptions'];
  pickRowsForClipboard: DataGridV2ActionsContext['pickRowsForClipboard'];
  mergedDisplayData: DataGridV2ActionsContext['mergedDisplayData'];
  selectedRowKeys: DataGridV2ActionsContext['selectedRowKeys'];
  displayOutputColumnNames: DataGridV2ActionsContext['displayOutputColumnNames'];
  GONAVI_ROW_KEY: DataGridV2ActionsContext['GONAVI_ROW_KEY'];
  rowKeyStr: DataGridV2ActionsContext['rowKeyStr'];
  buildClipboardCsv: DataGridV2ActionsContext['buildClipboardCsv'];
  buildClipboardJson: DataGridV2ActionsContext['buildClipboardJson'];
  buildClipboardMarkdown: DataGridV2ActionsContext['buildClipboardMarkdown'];
  ddlText: DataGridV2ActionsContext['ddlText'];
  navigator: DataGridV2ActionsContext['navigator'];
  currentSelectionRef: DataGridV2ActionsContext['currentSelectionRef'];
  selectedCells: DataGridV2ActionsContext['selectedCells'];
  splitCellKey: DataGridV2ActionsContext['splitCellKey'];
  buildSelectedCellClipboardPayload: DataGridV2ActionsContext['buildSelectedCellClipboardPayload'];
  isActive: DataGridV2ActionsContext['isActive'];
  isTableSurfaceActive: DataGridV2ActionsContext['isTableSurfaceActive'];
  cellEditMode: DataGridV2ActionsContext['cellEditMode'];
  closeCellEditMode: DataGridV2ActionsContext['closeCellEditMode'];
  resetCellSelection: DataGridV2ActionsContext['resetCellSelection'];
  rootRef: DataGridV2ActionsContext['rootRef'];
  selectedRowKeysRef: DataGridV2ActionsContext['selectedRowKeysRef'];
  displayDataRef: DataGridV2ActionsContext['displayDataRef'];
  dbType?: DataGridV2ActionsContext['dbType'];
  currentConnConfig?: DataGridV2ActionsContext['currentConnConfig'];
}

export const useDataGridV2ColumnActions = ({
  resolveContextMenuFieldName, cellContextMenu, translateDataGrid, setCellContextMenu,
  copyToClipboard, columnMetaMap, columnMetaMapByLowerName, columnTypeMapByLowerName, handleCopyColumnData, applyColumnSort,
  autoFitColumnWidth, connectionId, dbName, pinnedLeftColumnScope, pinnedLeftColumnNames,
  setTablePinnedLeftColumns, displayColumnNames, toggleColumnVisibility, setQueryOptions,
  pickRowsForClipboard, mergedDisplayData, selectedRowKeys, displayOutputColumnNames,
  GONAVI_ROW_KEY, rowKeyStr, buildClipboardCsv, buildClipboardJson, buildClipboardMarkdown, ddlText,
  navigator, currentSelectionRef, selectedCells, splitCellKey, buildSelectedCellClipboardPayload,
  isActive, isTableSurfaceActive, cellEditMode, closeCellEditMode, resetCellSelection, rootRef,
  selectedRowKeysRef, displayDataRef, dbType, currentConnConfig,
}: UseDataGridV2ColumnActionsInput) => {
  const handleCopyCommaJoined = useCallback((
        record: Record<string, unknown> | null | undefined,
        dataIndex: string | undefined,
        options?: { forceColumnAllRows?: boolean },
    ) => {
        const activeCellSelection = currentSelectionRef.current.size > 0
            ? currentSelectionRef.current
            : selectedCells;
        const activeRowSelection = selectedRowKeysRef.current.length > 0
            ? selectedRowKeysRef.current
            : selectedRowKeys;
        const getColumnType = (columnName: string) => (
            (columnMetaMap[columnName] || columnMetaMapByLowerName[columnName.toLowerCase()])?.type
            || columnTypeMapByLowerName?.[columnName.toLowerCase()]
        );
        const text = buildDataGridCommaJoinedText({
            rows: mergedDisplayData as ReadonlyArray<Record<string, unknown>>,
            columnOrder: displayOutputColumnNames,
            rowKeyField: GONAVI_ROW_KEY,
            selectedCellKeys: activeCellSelection,
            selectedRowKeys: activeRowSelection,
            contextRecord: record,
            contextColumn: dataIndex,
            forceColumnAllRows: options?.forceColumnAllRows,
            getColumnType,
            formatCellValue: (value, colName) => formatClipboardCellText(value, getColumnType(colName), currentConnConfig),
            dbType: String(dbType || ''),
            rowKeyStr,
            splitCellKey,
        });
        if (!text) {
            void message.info(translateDataGrid('data_grid.message.no_comma_joinable_values'));
            return;
        }
        copyToClipboard(text);
    }, [
        GONAVI_ROW_KEY,
        columnMetaMap,
        columnMetaMapByLowerName,
        columnTypeMapByLowerName,
        copyToClipboard,
        currentConnConfig,
        currentSelectionRef,
        dbType,
        displayOutputColumnNames,
        mergedDisplayData,
        rowKeyStr,
        selectedCells,
        selectedRowKeys,
        selectedRowKeysRef,
        splitCellKey,
        translateDataGrid,
    ]);
  const handleV2ColumnHeaderContextMenuAction = useCallback((action: V2ColumnHeaderContextMenuActionKey) => {
        const columnName = resolveContextMenuFieldName(cellContextMenu.dataIndex, cellContextMenu.title);
        if (!columnName) {
            void message.info(translateDataGrid('data_grid.message.no_field_name'));
            setCellContextMenu((prev: any) => ({ ...prev, visible: false }));
            return;
        }
  
        switch (action) {
            case 'copy-field-name':
                copyToClipboard(columnName);
                break;
            case 'copy-column-comment': {
                const columnMeta = columnMetaMap[columnName]
                    || columnMetaMapByLowerName[columnName.toLowerCase()];
                const comment = String(columnMeta?.comment || '').trim();
                if (!comment) {
                    void message.info(translateDataGrid('data_grid.context_menu.column_no_comment'));
                    break;
                }
                copyToClipboard(comment);
                break;
            }
            case 'copy-column-data':
                handleCopyColumnData(columnName);
                break;
            case 'copy-comma-joined':
                handleCopyCommaJoined(null, columnName, { forceColumnAllRows: true });
                break;
            case 'sort-asc':
                applyColumnSort(columnName, 'ascend');
                break;
            case 'sort-desc':
                applyColumnSort(columnName, 'descend');
                break;
            case 'clear-sort':
                applyColumnSort(columnName, null);
                break;
            case 'auto-fit-column':
                autoFitColumnWidth(columnName);
                break;
            case 'pin-column-left': {
                if (!connectionId || !dbName || !pinnedLeftColumnScope) {
                    void message.info(translateDataGrid('data_grid.message.pin_column_unavailable'));
                    break;
                }
                const nextPinned = [
                    ...pinnedLeftColumnNames.filter((col: string) => col !== columnName),
                    columnName,
                ];
                setTablePinnedLeftColumns(connectionId, dbName, pinnedLeftColumnScope, nextPinned);
                break;
            }
            case 'unpin-column-left': {
                if (!connectionId || !dbName || !pinnedLeftColumnScope) break;
                const nextPinned = pinnedLeftColumnNames.filter((col: string) => col !== columnName);
                setTablePinnedLeftColumns(connectionId, dbName, pinnedLeftColumnScope, nextPinned);
                break;
            }
            case 'hide-column':
                if (displayColumnNames.length <= 1) {
                    void message.info(translateDataGrid('data_grid.message.keep_one_visible_column'));
                    break;
                }
                toggleColumnVisibility(columnName, false);
                break;
            case 'show-column-type':
                setQueryOptions({ showColumnType: true });
                break;
            case 'hide-column-type':
                setQueryOptions({ showColumnType: false });
                break;
            case 'show-column-comment':
                setQueryOptions({ showColumnComment: true });
                break;
            case 'hide-column-comment':
                setQueryOptions({ showColumnComment: false });
                break;
            default:
                break;
        }
        setCellContextMenu((prev: any) => ({ ...prev, visible: false }));
    }, [
        applyColumnSort,
        autoFitColumnWidth,
        cellContextMenu.dataIndex,
        cellContextMenu.title,
        connectionId,
        columnMetaMap,
        columnMetaMapByLowerName,
        copyToClipboard,
        dbName,
        displayColumnNames.length,
        handleCopyColumnData,
        handleCopyCommaJoined,
        pinnedLeftColumnNames,
        setQueryOptions,
        setTablePinnedLeftColumns,
        pinnedLeftColumnScope,
        translateDataGrid,
        toggleColumnVisibility,
    ]);
  
    const getClipboardRows = useCallback(() => (
        pickRowsForClipboard({
            rows: mergedDisplayData as Array<Record<string, unknown>>,
            selectedRowKeys,
            columnNames: displayOutputColumnNames,
            rowKeyField: GONAVI_ROW_KEY,
            rowKeyToString: rowKeyStr,
        })
    ), [mergedDisplayData, selectedRowKeys, displayOutputColumnNames, rowKeyStr]);
  
    const getClipboardColumnNames = useCallback((rows: Array<Record<string, unknown>>) => {
        if (rows.length === 0) return [];
        return displayOutputColumnNames;
    }, [displayOutputColumnNames]);

    const clipboardColumnTypeMap = useMemo(() => {
        if (columnTypeMapByLowerName) return columnTypeMapByLowerName;
        const next: Record<string, string> = {};
        Object.entries(columnMetaMapByLowerName || {}).forEach(([name, meta]) => {
            const rawType = meta && typeof meta === 'object' && 'type' in meta
                ? (meta as { type?: unknown }).type
                : undefined;
            const type = typeof rawType === 'string' ? rawType.trim() : '';
            if (!name || !type) return;
            next[name] = type;
        });
        return next;
    }, [columnTypeMapByLowerName, columnMetaMapByLowerName]);
  
    const handleCopyQueryResultCsv = useCallback(() => {
        const rows = getClipboardRows();
        const columns = getClipboardColumnNames(rows);
        const text = buildClipboardCsv(rows, columns);
        if (!text) {
            void message.info(translateDataGrid('data_grid.message.result_set_no_copyable_content'));
            return;
        }
        copyToClipboard(text);
    }, [copyToClipboard, getClipboardColumnNames, getClipboardRows, translateDataGrid]);
  
    const handleCopyQueryResultJson = useCallback(() => {
        const rows = getClipboardRows();
        const text = buildClipboardJson(rows, getClipboardColumnNames(rows), clipboardColumnTypeMap);
        if (!text) {
            void message.info(translateDataGrid('data_grid.message.result_set_no_copyable_content'));
            return;
        }
        copyToClipboard(text);
    }, [copyToClipboard, getClipboardRows, getClipboardColumnNames, clipboardColumnTypeMap, translateDataGrid]);
  
    const handleCopyQueryResultMarkdown = useCallback(() => {
        const rows = getClipboardRows();
        const columns = getClipboardColumnNames(rows);
        const text = buildClipboardMarkdown(rows, columns);
        if (!text) {
            void message.info(translateDataGrid('data_grid.message.result_set_no_copyable_content'));
            return;
        }
        copyToClipboard(text);
    }, [copyToClipboard, getClipboardColumnNames, getClipboardRows, translateDataGrid]);
  
    const handleCopyDdl = useCallback(() => {
        if (!ddlText.trim()) {
            void message.info(translateDataGrid('data_grid.message.no_ddl_to_copy'));
            return;
        }
        navigator.clipboard.writeText(ddlText)
            .then(() => message.success(translateDataGrid('data_grid.message.ddl_copied')))
            .catch(() => message.error(translateDataGrid('data_grid.message.ddl_copy_failed')));
    }, [ddlText, translateDataGrid]);
  
    const buildSelectedCellsClipboardPayload = useCallback((): DataGridClipboardPayload | null => {
        const activeSelection = currentSelectionRef.current.size > 0 ? currentSelectionRef.current : selectedCells;
        if (activeSelection.size === 0) {
            void message.info(translateDataGrid('data_grid.message.drag_select_cells_to_copy'));
            return null;
        }
  
        const parsed = Array.from(activeSelection)
            .map((cellKey) => splitCellKey(cellKey))
            .filter((item): item is { rowKey: string; colName: string } => !!item);
        if (parsed.length === 0) {
            void message.info(translateDataGrid('data_grid.message.no_copyable_cells'));
            return null;
        }
  
        const payload = buildSelectedCellClipboardPayload({
            selectedCells: parsed,
            rows: mergedDisplayData as Array<Record<string, any>>,
            columnOrder: displayColumnNames,
            rowKeyField: GONAVI_ROW_KEY,
        });
        if (!payload.plainText) {
            void message.info(translateDataGrid('data_grid.message.selection_no_copyable_content'));
            return null;
        }
  
        return payload;
    }, [
        GONAVI_ROW_KEY,
        buildSelectedCellClipboardPayload,
        currentSelectionRef,
        displayColumnNames,
        mergedDisplayData,
        selectedCells,
        splitCellKey,
        translateDataGrid,
    ]);
  
    const handleCopySelectedCellsToClipboard = useCallback(() => {
        const payload = buildSelectedCellsClipboardPayload();
        if (!payload) return;
        copyToClipboard(payload);
    }, [buildSelectedCellsClipboardPayload, copyToClipboard]);

    // 行选中复制（Navicat 式空白选择列/行号选中）：列间 TAB、行间换行（TSV，含表头）。
    const buildSelectedRowsClipboardPayload = useCallback((overrideRowKeys?: readonly React.Key[]): DataGridClipboardPayload | null => {
        const sourceKeys = overrideRowKeys && overrideRowKeys.length > 0
            ? overrideRowKeys
            : (selectedRowKeysRef.current.length > 0 ? selectedRowKeysRef.current : selectedRowKeys);
        const keys = new Set<string>();
        for (const key of sourceKeys) keys.add(String(key));
        if (keys.size === 0) return null;
        const selectedCells: Array<{ rowKey: string; colName: string }> = [];
        for (const row of mergedDisplayData as Array<Record<string, any>>) {
            const rawKey = row?.[GONAVI_ROW_KEY];
            if (rawKey === undefined || rawKey === null) continue;
            const keyStr = rowKeyStr(rawKey);
            if (!keys.has(keyStr)) continue;
            for (const colName of displayColumnNames) {
                selectedCells.push({ rowKey: keyStr, colName });
            }
        }
        if (selectedCells.length === 0) return null;
        return buildSelectedCellClipboardPayload({
            selectedCells,
            rows: mergedDisplayData as Array<Record<string, any>>,
            columnOrder: displayColumnNames,
            rowKeyField: GONAVI_ROW_KEY,
        });
    }, [
        GONAVI_ROW_KEY,
        buildSelectedCellClipboardPayload,
        displayColumnNames,
        mergedDisplayData,
        rowKeyStr,
        selectedRowKeys,
        selectedRowKeysRef,
    ]);
  
    useEffect(() => {
        if (!isActive || !isTableSurfaceActive || (!cellEditMode && selectedCells.size === 0)) return;
  
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.defaultPrevented) return;
            const activeElement = document.activeElement as HTMLElement | null;
            const eventTarget = event.target instanceof HTMLElement ? event.target : null;
            const nativeShortcutGuard = 'input:not([type="checkbox"]):not([type="radio"]), textarea, select, [contenteditable="true"], .ant-modal, .ant-dropdown, .ant-select-dropdown, .ant-picker-dropdown, .ant-popover, [data-gonavi-close-shortcut-guard]';
            if (activeElement?.closest(nativeShortcutGuard) || eventTarget?.closest(nativeShortcutGuard)) {
                return;
            }
  
            if (event.key === 'Escape') {
                const activeSelection = currentSelectionRef.current.size > 0 ? currentSelectionRef.current : selectedCells;
                if (activeSelection.size === 0) {
                    if (cellEditMode) {
                        event.preventDefault();
                        closeCellEditMode();
                    }
                    return;
                }
                event.preventDefault();
                resetCellSelection();
                return;
            }
  
        };
  
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [cellEditMode, selectedCells, resetCellSelection, closeCellEditMode, isActive, isTableSurfaceActive]);
  
    useEffect(() => {
        if (!isActive || !isTableSurfaceActive) return;
  
        const onCopy = (event: ClipboardEvent) => {
            if (event.defaultPrevented) return;
            const activeElement = document.activeElement as HTMLElement | null;
            const eventTarget = event.target instanceof HTMLElement ? event.target : null;
            const nativeShortcutGuard = 'input:not([type="checkbox"]):not([type="radio"]), textarea, select, [contenteditable="true"], .ant-modal, .ant-dropdown, .ant-select-dropdown, .ant-picker-dropdown, .ant-popover, [data-gonavi-close-shortcut-guard]';
            if (activeElement?.closest(nativeShortcutGuard) || eventTarget?.closest(nativeShortcutGuard)) return;
            // 单元格选区优先（拖选/点选单元格）；仅行选中时整行复制（列间 TAB、行间换行）。
            let payload: DataGridClipboardPayload | null = null;
            const cellSelection = currentSelectionRef.current.size > 0
                ? currentSelectionRef.current
                : selectedCells;
            const rowSelection = selectedRowKeysRef.current.length > 0
                ? selectedRowKeysRef.current
                : selectedRowKeys;
            if (cellSelection.size === 0 && rowSelection.length === 0) return;
            // 单元格框选已经明确表达复制意图时，页面残留的文本选区不能
            // 把复制退回浏览器原生内容，否则会拿到上一份旧剪贴板数据。
            const domSelection = document.getSelection?.();
            if (domSelection?.toString()) {
                const root = rootRef.current;
                const selectionTouchesGrid = Boolean(root) && [domSelection.anchorNode, domSelection.focusNode]
                    .some((node) => Boolean(node && root?.contains(node)));
                if (!selectionTouchesGrid) return;
            }
            if (cellSelection.size > 0) {
                payload = buildSelectedCellsClipboardPayload();
            } else if (rowSelection.length > 0) {
                payload = buildSelectedRowsClipboardPayload(rowSelection);
            }
            if (!payload) return;
            if (writeClipboardPayloadToEvent(event, payload)) {
                void message.success(translateDataGrid('data_grid.message.copied_to_clipboard'));
                return;
            }
            copyToClipboard(payload);
        };
  
        window.addEventListener('copy', onCopy);
        return () => window.removeEventListener('copy', onCopy);
    }, [buildSelectedCellsClipboardPayload, buildSelectedRowsClipboardPayload, copyToClipboard, isActive, isTableSurfaceActive, rootRef, selectedCells, selectedRowKeys, selectedRowKeysRef, translateDataGrid]);
  
    useEffect(() => {
        if (!isActive || !isTableSurfaceActive || (!cellEditMode && selectedCells.size === 0)) return;
  
        const onPointerDown = (event: MouseEvent) => {
            const root = rootRef.current;
            const target = event.target instanceof Node ? event.target : null;
            if (!root || !target || root.contains(target)) return;
            if (target instanceof HTMLElement
                && target.closest('.ant-modal, .ant-dropdown, .ant-select-dropdown, .ant-picker-dropdown, .ant-popover, .gn-v2-table-context-menu-portal')) {
                return;
            }
            if (cellEditMode) {
                closeCellEditMode();
            } else {
                resetCellSelection();
            }
        };
  
        document.addEventListener('mousedown', onPointerDown);
        return () => document.removeEventListener('mousedown', onPointerDown);
    }, [cellEditMode, closeCellEditMode, isActive, isTableSurfaceActive, resetCellSelection, selectedCells.size]);
  
    const getTargets = useCallback((clickedRecord: any) => {
        const selKeys = selectedRowKeysRef.current;
        const currentData = displayDataRef.current;
        const clickedKey = clickedRecord?.[GONAVI_ROW_KEY];
        if (clickedKey !== undefined && selKeys.includes(clickedKey)) {
            return currentData.filter((d: any) => selKeys.includes(d?.[GONAVI_ROW_KEY]));
        }
        return [clickedRecord];
    }, []);
  
    const getContextMenuTargetRows = useCallback((clickedRecord: any) => {
        if (!clickedRecord) return [];
        const selKeys = selectedRowKeysRef.current;
        const clickedKey = clickedRecord?.[GONAVI_ROW_KEY];
        const clickedKeyStr = clickedKey === undefined || clickedKey === null ? '' : rowKeyStr(clickedKey);
        const selectedKeyStrSet = new Set(selKeys.map(rowKeyStr));
        if (clickedKeyStr && selectedKeyStrSet.has(clickedKeyStr)) {
            return mergedDisplayData.filter((row: any) => {
                const rowKey = row?.[GONAVI_ROW_KEY];
                return rowKey !== undefined && rowKey !== null && selectedKeyStrSet.has(rowKeyStr(rowKey));
            });
        }
        return [clickedRecord];
    }, [mergedDisplayData, rowKeyStr]);
  
    const translateCopySqlError = useCallback((error: CopySqlError): string => {
        if (typeof error === 'string') {
            return error;
        }
        switch (error.key) {
            case 'data_grid.copy_sql.error.missing_table_name':
                return translateDataGrid('data_grid.copy_sql.error.missing_table_name', error.params);
            case 'data_grid.copy_sql.error.no_copyable_fields':
                return translateDataGrid('data_grid.copy_sql.error.no_copyable_fields');
            case 'data_grid.copy_sql.error.missing_safe_where':
            default:
                return translateDataGrid('data_grid.copy_sql.error.missing_safe_where');
        }
    }, [translateDataGrid]);
  return {
    handleV2ColumnHeaderContextMenuAction, getClipboardColumnNames, handleCopyQueryResultCsv,
    handleCopyQueryResultJson, handleCopyQueryResultMarkdown, handleCopyDdl,
    handleCopySelectedCellsToClipboard, handleCopyCommaJoined, getTargets, getContextMenuTargetRows, translateCopySqlError,
  };
};

export type DataGridV2ColumnActionsApi = ReturnType<typeof useDataGridV2ColumnActions>;
