import { message } from 'antd';
import type React from 'react';
import { canSelectGridCellForClipboard } from '../../dataGridSelectionCopy';
import { parseDataGridClipboardData } from '../../dataGridClipboardPaste';
import {
  DATA_GRID_PASTE_SKIP_MESSAGE_KEYS,
  resolveDataGridPasteGateReason, resolveDataGridPasteMatrixReason,
  traceDataGridPaste, type DataGridPasteSkipReason,
} from '../../dataGridClipboardPasteFeedback';
import { DATA_GRID_CELL_SELECT_DRAGGING_CLASS } from './cellSelectionInteraction';
import {
  applyDataGridPasteCommitPlan,
  buildDataGridPasteCommitPlan,
  collectAddedRowKeySet,
  computeAdjustedPasteOverflow,
  isNativeEditablePasteTarget,
  resolveAddedRowPasteFallbackAnchor,
  resolveSelectedPasteTargetCells,
} from './cellSelectionPasteHelpers';
import type {
  CellSelectionAutoScrollViewport, CellSelectionAutoScrollController, DataGridBatchActionsContext,
} from '../../useDataGridBatchActions';

export interface CreateCellSelectionHandlersInput {
  isInteractiveTarget: (target: HTMLElement | null) => boolean;
  selectSingleCell: (cellInfo: { rowKey: string; colName: string; }, options?: { preserveDomSelection?: boolean; }) => void;
  container: HTMLDivElement;
  getCellInfo: (target: HTMLElement | null) => { rowKey: string; colName: string; } | null;
  applySelectionUpdate: (cellInfo: { rowKey: string; colName: string; }) => boolean;
  beginCellSelection: (cellInfo: { rowKey: string; colName: string; }, x: number, y: number) => void;
  ensureAutoScroll: () => void;
  getScrollViewport: () => { viewport: CellSelectionAutoScrollViewport; tableBody: HTMLElement | null; controller: CellSelectionAutoScrollController | null; } | null;
  getCellInfoFromPoint: (x: number, y: number, fallbackRect?: Pick<DOMRect, "top" | "right" | "bottom" | "left">) => { rowKey: string; colName: string; } | null;
  scheduleSelectionUpdate: (cellInfo: { rowKey: string; colName: string; }) => void;
  stopAutoScroll: () => void;
  recentAddedRowKeyRef?: React.MutableRefObject<string | null>;
  ctx: DataGridBatchActionsContext;
}

export const createCellSelectionHandlers = ({
  isInteractiveTarget, selectSingleCell, container, getCellInfo, applySelectionUpdate,
  beginCellSelection, ensureAutoScroll, getScrollViewport, getCellInfoFromPoint,
  scheduleSelectionUpdate, stopAutoScroll, recentAddedRowKeyRef, ctx,
}: CreateCellSelectionHandlersInput) => {
  const {
    currentSelectionRef, selectedCells, selectionStartRef, displayDataRef, rowKeyStr,
    GONAVI_ROW_KEY, columnIndexMap, displayColumnNames, canModifyData, isWritableResultColumn,
    effectiveEditLocator, cellSelectionAnchorSourceRef, pendingCellSelectionStartRef,
    suppressCellSelectionClickRef, cellEditModeRef, setCellEditMode, setSelectedCells,
    markCellSelectionDeleteEligible, markCellSelectionUserSelection, isDraggingRef,
    CELL_SELECTION_DRAG_THRESHOLD_PX, cellSelectionPointerRef, cellSelectionRafRef,
    cancelAnimationFrame, cellSelectionScrollRafRef, requestAnimationFrame, updateCellSelection,
    splitCellKey, addedRows, modifiedRows, deletedRowKeys, isCellValueEqualForDiff, getColumnType,
    translateDataGrid, setAddedRows, setModifiedRows, setModifiedColumns, selectedRowKeysRef,
  } = ctx;
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;

    const activeElement = document.activeElement as HTMLElement | null;
    const eventTarget = event.target instanceof HTMLElement ? event.target : null;
    if (isInteractiveTarget(activeElement) || isInteractiveTarget(eventTarget)) return;

    const activeSelection = currentSelectionRef.current.size > 0
      ? currentSelectionRef.current
      : selectedCells;
    const start = selectionStartRef.current;
    if (!start || activeSelection.size !== 1) return;

    const currentData = displayDataRef.current;
    const currentRowIndex = currentData.findIndex((row) => (
      rowKeyStr(row?.[GONAVI_ROW_KEY]) === start.rowKey
    ));
    const currentColumnIndex = columnIndexMap.get(start.colName) ?? -1;
    if (currentRowIndex === -1 || currentColumnIndex === -1) return;

    let nextRowIndex = currentRowIndex;
    let nextColumnIndex = currentColumnIndex;
    if (event.key === 'ArrowUp') nextRowIndex -= 1;
    if (event.key === 'ArrowDown') nextRowIndex += 1;
    if (event.key === 'ArrowLeft') nextColumnIndex -= 1;
    if (event.key === 'ArrowRight') nextColumnIndex += 1;

    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const columnStep = event.key === 'ArrowLeft' ? -1 : 1;
      while (nextColumnIndex >= 0 && nextColumnIndex < displayColumnNames.length) {
        const candidateColumn = displayColumnNames[nextColumnIndex];
        if (canSelectGridCellForClipboard({
          canModifyData,
          isDisplayedColumn: true,
          isWritableColumn: isWritableResultColumn(candidateColumn, effectiveEditLocator),
        })) break;
        nextColumnIndex += columnStep;
      }
    }

    if (
      nextRowIndex < 0
      || nextRowIndex >= currentData.length
      || nextColumnIndex < 0
      || nextColumnIndex >= displayColumnNames.length
    ) {
      event.preventDefault();
      return;
    }

    const nextRow = currentData[nextRowIndex];
    const nextRowKey = nextRow?.[GONAVI_ROW_KEY];
    const nextColumnName = displayColumnNames[nextColumnIndex];
    if (nextRowKey === undefined || nextRowKey === null || !nextColumnName) return;

    event.preventDefault();
    const nextCellInfo = { rowKey: rowKeyStr(nextRowKey), colName: nextColumnName };
    selectSingleCell(nextCellInfo);

    const visibleCell = Array.from(
      container.querySelectorAll<HTMLElement>('.ant-table-cell[data-row-key][data-col-name]'),
    ).find((cell) => (
      cell.getAttribute('data-row-key') === nextCellInfo.rowKey
      && cell.getAttribute('data-col-name') === nextCellInfo.colName
    ));
    visibleCell?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  };

  const onMouseDown = (e: MouseEvent) => {
    if (e.button !== 0) return;
    if (recentAddedRowKeyRef) recentAddedRowKeyRef.current = null;
    const target = e.target instanceof HTMLElement ? e.target : null;
    if (isInteractiveTarget(target)) return;
    const cellInfo = getCellInfo(target);
    if (!cellInfo) return;

    if (e.shiftKey && cellSelectionAnchorSourceRef.current === 'user' && selectionStartRef.current && applySelectionUpdate(cellInfo)) {
      e.preventDefault();
      document.getSelection?.()?.removeAllRanges();
      pendingCellSelectionStartRef.current = null;
      suppressCellSelectionClickRef.current = true;
      if (canModifyData && !cellEditModeRef.current) {
        cellEditModeRef.current = true;
        setCellEditMode(true);
      }
      setSelectedCells(new Set(currentSelectionRef.current));
      markCellSelectionDeleteEligible(canModifyData);
      markCellSelectionUserSelection(true);
      return;
    }

    if (cellEditModeRef.current) {
      e.preventDefault();
      if (recentAddedRowKeyRef) recentAddedRowKeyRef.current = null;
      beginCellSelection(cellInfo, e.clientX, e.clientY);
      return;
    }

    if (recentAddedRowKeyRef) recentAddedRowKeyRef.current = null;
    pendingCellSelectionStartRef.current = { ...cellInfo, x: e.clientX, y: e.clientY };
  };

  const cancelDragSelection = () => {
    pendingCellSelectionStartRef.current = null;
    if (!isDraggingRef.current) {
      document.body?.classList?.remove(DATA_GRID_CELL_SELECT_DRAGGING_CLASS);
      return;
    }
    isDraggingRef.current = false;
    suppressCellSelectionClickRef.current = false;
    cellSelectionPointerRef.current = null;
    document.body?.classList?.remove(DATA_GRID_CELL_SELECT_DRAGGING_CLASS);
    document.getSelection?.()?.removeAllRanges();
    stopAutoScroll();
    if (cellSelectionRafRef.current !== null) {
      cancelAnimationFrame(cellSelectionRafRef.current);
      cellSelectionRafRef.current = null;
    }
    if (currentSelectionRef.current.size > 0) {
      setSelectedCells(new Set(currentSelectionRef.current));
      markCellSelectionDeleteEligible(canModifyData);
      markCellSelectionUserSelection(true);
    }
  };

  const onMouseMove = (e: MouseEvent) => {
    const pendingStart = pendingCellSelectionStartRef.current;
    if (!isDraggingRef.current && pendingStart) {
      if (typeof e.buttons === 'number' && (e.buttons & 1) === 0) {
        pendingCellSelectionStartRef.current = null;
        return;
      }
      const dx = e.clientX - pendingStart.x;
      const dy = e.clientY - pendingStart.y;
      if (Math.hypot(dx, dy) < CELL_SELECTION_DRAG_THRESHOLD_PX) return;

      e.preventDefault();
      beginCellSelection(
        { rowKey: pendingStart.rowKey, colName: pendingStart.colName },
        e.clientX,
        e.clientY,
      );
    }

    if (!isDraggingRef.current || !selectionStartRef.current) return;
    if (typeof e.buttons === 'number' && (e.buttons & 1) === 0) {
      cancelDragSelection();
      return;
    }
    e.preventDefault();
    if ((document.getSelection?.()?.rangeCount ?? 0) > 0) {
      document.getSelection?.()?.removeAllRanges();
    }
    cellSelectionPointerRef.current = { x: e.clientX, y: e.clientY };
    ensureAutoScroll();

    const target = e.target instanceof HTMLElement ? e.target : null;
    const scrollViewport = getScrollViewport();
    const cellInfo = getCellInfo(target) || getCellInfoFromPoint(
      e.clientX,
      e.clientY,
      scrollViewport?.viewport.rect,
    );
    if (!cellInfo) return;
    scheduleSelectionUpdate(cellInfo);
  };

  const onMouseUp = (e: MouseEvent) => {
    const pendingStart = pendingCellSelectionStartRef.current;
    pendingCellSelectionStartRef.current = null;
    if (!isDraggingRef.current) {
      if (pendingStart) {
        // 双击及以上（e.detail >= 2）保留浏览器原生选区，避免双击选中文本时蓝底一闪而过。
        selectSingleCell(pendingStart, { preserveDomSelection: e.detail >= 2 });
      }
      return;
    }
    isDraggingRef.current = false;
    document.body?.classList?.remove(DATA_GRID_CELL_SELECT_DRAGGING_CLASS);
    document.getSelection?.()?.removeAllRanges();
    cellSelectionPointerRef.current = null;
    stopAutoScroll();

    if (cellSelectionRafRef.current !== null) {
      cancelAnimationFrame(cellSelectionRafRef.current);
      cellSelectionRafRef.current = null;
    }

    const target = e.target instanceof HTMLElement ? e.target : null;
    const scrollViewport = getScrollViewport();
    const cellInfo = getCellInfo(target) || getCellInfoFromPoint(
      e.clientX,
      e.clientY,
      scrollViewport?.viewport.rect,
    );
    if (cellInfo) applySelectionUpdate(cellInfo);

    if (currentSelectionRef.current.size > 0) {
      setSelectedCells(new Set(currentSelectionRef.current));
      markCellSelectionDeleteEligible(canModifyData);
      markCellSelectionUserSelection(true);
    }
  };

  const onClickCapture = (e: MouseEvent) => {
    if (!suppressCellSelectionClickRef.current) return;
    suppressCellSelectionClickRef.current = false;
    e.preventDefault();
    e.stopPropagation();
  };

  const onScroll = () => {
    if (currentSelectionRef.current.size === 0) return;
    if (cellSelectionScrollRafRef.current !== null) {
      cancelAnimationFrame(cellSelectionScrollRafRef.current);
    }
    cellSelectionScrollRafRef.current = requestAnimationFrame(() => {
      cellSelectionScrollRafRef.current = null;
      updateCellSelection(currentSelectionRef.current);
    });
  };

  const reportPasteSkipped = (
    reason: DataGridPasteSkipReason,
    e: ClipboardEvent,
    activeElement: HTMLElement | null,
  ) => {
    traceDataGridPaste(`skipped: ${reason}`, {
      clipboardTypes: e.clipboardData?.types,
      activeElement,
      canModifyData,
      cellEditMode: cellEditModeRef.current,
      hasAnchor: !!selectionStartRef.current,
    });
    void message.info(translateDataGrid(DATA_GRID_PASTE_SKIP_MESSAGE_KEYS[reason]));
  };

  const onPaste = (e: ClipboardEvent) => {
    const addedRowKeys = collectAddedRowKeySet(addedRows, GONAVI_ROW_KEY, rowKeyStr);
    const currentRows = displayDataRef.current;
    const isWritableCol = (columnName: string) => isWritableResultColumn(columnName, effectiveEditLocator);
    const start = selectionStartRef.current || resolveAddedRowPasteFallbackAnchor({
      canModifyData,
      selectedRowKeys: selectedRowKeysRef?.current || [],
      recentAddedRowKey: recentAddedRowKeyRef?.current ?? null,
      addedRowKeys, rows: currentRows, displayColumnNames,
      rowKeyField: GONAVI_ROW_KEY, rowKeyStr, isWritableColumn: isWritableCol,
    });
    const activeElement = document.activeElement as HTMLElement | null;
    const eventTarget = e.target instanceof HTMLElement ? e.target : null;
    if (isNativeEditablePasteTarget(activeElement) || isNativeEditablePasteTarget(eventTarget)) {
      if (start) {
        traceDataGridPaste('skipped: focus is in a native editable target', {
          clipboardTypes: e.clipboardData?.types, activeElement,
        });
      }
      return;
    }

    const gateReason = resolveDataGridPasteGateReason({
      canModifyData, hasAnchor: !!start, cellEditMode: cellEditModeRef.current,
    });
    if (gateReason === 'ignore') return;
    if (gateReason !== null || !start) {
      reportPasteSkipped(gateReason ?? 'no-anchor', e, activeElement);
      return;
    }

    traceDataGridPaste('received', { clipboardTypes: e.clipboardData?.types, activeElement });
    const matrix = parseDataGridClipboardData(e.clipboardData);
    const startRowIndex = currentRows.findIndex((row) => rowKeyStr(row?.[GONAVI_ROW_KEY]) === start.rowKey);
    const startColumnIndex = columnIndexMap.get(start.colName) ?? -1;
    const matrixReason = resolveDataGridPasteMatrixReason({
      matrix, anchorResolved: startRowIndex !== -1 && startColumnIndex !== -1,
    });
    if (matrixReason) {
      reportPasteSkipped(matrixReason, e, activeElement);
      return;
    }

    const targetCells = resolveSelectedPasteTargetCells({
      matrix, currentSelection: currentSelectionRef.current, currentRows,
      rowKeyField: GONAVI_ROW_KEY, rowKeyStr, columnIndexMap, splitCellKey,
    });
    const plan = buildDataGridPasteCommitPlan({
      matrix, startRowKey: start.rowKey, startRowIndex, startColumnIndex,
      currentRows, displayColumnNames, targetCells, rowKeyField: GONAVI_ROW_KEY,
      addedRowKeys, modifiedRows, deletedRowKeys, rowKeyStr, isWritableColumn: isWritableCol,
      isValueEqual: (left, right, columnName) => (
        isCellValueEqualForDiff(left, right, columnName ? getColumnType?.(columnName) : undefined)
      ),
    });
    if (plan.stripped.skippedCellCount > 0) {
      void message.warning(translateDataGrid('data_grid.message.truncated_cells_skipped', {
        count: plan.stripped.skippedCellCount,
      }));
    }

    e.preventDefault();
    if (plan.totalUpdatedCells === 0) {
      void message.info(translateDataGrid('data_grid.message.selected_cells_no_update'));
      return;
    }

    applyDataGridPasteCommitPlan({
      plan, rowKeyField: GONAVI_ROW_KEY, rowKeyStr, setAddedRows, setModifiedRows, setModifiedColumns,
    });
    void message.success(translateDataGrid('data_grid.message.pasted_columns_to_rows', {
      rows: plan.totalUpdatedRows, cells: plan.totalUpdatedCells,
    }));

    const overflow = computeAdjustedPasteOverflow({
      matrix, startRowIndex, startColumnIndex,
      rowCount: currentRows.length, columnCount: displayColumnNames.length,
      appendedRowCount: plan.appended.rows.length, hasTargetCells: !!targetCells,
    });
    if (overflow.rows > 0 || overflow.columns > 0) {
      void message.warning(translateDataGrid(overflow.messageKey, {
        rows: overflow.rows, columns: overflow.columns,
      }));
    }
  };
  return {
    onKeyDown, onMouseDown, onMouseMove, onMouseUp, onClickCapture, onScroll, onPaste,
    cancelDragSelection,
  };
};
