// @vitest-environment jsdom
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildDataGridTableCss } from '../../dataGridStylesTable';
import type { DataGridCssVars } from '../../dataGridStyles';
import { buildSelectedCellClipboardPayload } from '../../dataGridSelectionCopy';
import { GONAVI_ROW_KEY, makeCellKey, splitCellKey } from '../core/dataGridCellKeys';
import {
  createCellSelectionInteraction,
  DATA_GRID_CELL_SELECT_DRAGGING_CLASS,
} from '../batchActions/cellSelectionInteraction';
import { createCellSelectionHandlers } from '../batchActions/cellSelectionHandlers';
import { isGridSelectAllEventTarget } from '../batchActions/gridGesturesInteraction';
import { useDataGridV2ColumnActions, type DataGridV2ColumnActionsApi } from './useDataGridV2ColumnActions';
import type { DataGridBatchActionsContext } from '../../useDataGridBatchActions';

vi.mock('antd', () => ({
  message: {
    success: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}));

describe('DataGrid row-number, checkbox copy, drag cleanup, and comma-join regressions', () => {
  afterEach(() => {
    document.body.classList.remove(DATA_GRID_CELL_SELECT_DRAGGING_CLASS);
    document.body.innerHTML = '';
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it('applies user-select: none to row-number, checkbox, and cell-drag styles', () => {
    const css = buildDataGridTableCss({
      gridId: 'gn-test-grid',
      darkMode: false,
      panelRadius: 8,
      dataTableVerticalBorderRule: 'none',
      densityParams: {
        tableSize: 'small',
        fontSize: 13,
        cellPadV: 4,
        cellPadH: 8,
        headerPadV: 4,
        headerPadH: 8,
        lineHeight: 1.4,
        rowHeight: 28,
        defaultColumnWidth: 140,
      },
      fixedColumnFill: '#ffffff',
      selectionColumnFill: '#ffffff',
      bgContent: '#ffffff',
      rowAddedBg: '#e6fffb',
      rowModBg: '#e6f7ff',
    } as DataGridCssVars);

    expect(css).toMatch(/\.gn-test-grid \.data-grid-row-number-cell[\s\S]*?user-select:\s*none\s*!important;/);
    expect(css).toMatch(/\.gn-test-grid \.ant-table-selection-column[\s\S]*?user-select:\s*none\s*!important;/);
    expect(css).toMatch(/body\.gn-datagrid-cell-select-dragging \.gn-test-grid\.data-grid-root[\s\S]*?user-select:\s*none\s*!important;/);
  });

  it('copies selected cells even when focus is on a row checkbox, falls back to controlled selectedRowKeys, and refreshes column-header comma-join closure', () => {
    const initialRows = [
      { [GONAVI_ROW_KEY]: 'r1', REC_REVISE_TIME: '20210325213813' },
      { [GONAVI_ROW_KEY]: 'r2', REC_REVISE_TIME: '20210329112409' },
    ];
    const refreshedRows = [
      { [GONAVI_ROW_KEY]: 'r3', REC_REVISE_TIME: '20210330000001' },
    ];
    const selected = new Set([
      makeCellKey('r1', 'REC_REVISE_TIME'),
      makeCellKey('r2', 'REC_REVISE_TIME'),
    ]);
    const copyToClipboard = vi.fn();
    const rootEl = document.createElement('div');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    const textInput = document.createElement('input');
    textInput.type = 'text';
    rootEl.appendChild(checkbox);
    rootEl.appendChild(textInput);
    document.body.appendChild(rootEl);

    // Sibling Ctrl/Cmd+A selector allows checkbox focus while still guarding text inputs.
    expect(isGridSelectAllEventTarget(checkbox, rootEl)).toBe(true);
    expect(isGridSelectAllEventTarget(textInput, rootEl)).toBe(false);

    let api!: DataGridV2ColumnActionsApi;
    const Harness: React.FC<{
      rows: Array<Record<string, unknown>>;
      cellSelection: Set<string>;
      rowKeys: React.Key[];
    }> = ({ rows, cellSelection, rowKeys }) => {
      api = useDataGridV2ColumnActions({
        resolveContextMenuFieldName: (dataIndex: unknown) => String(dataIndex || ''),
        cellContextMenu: { visible: true, dataIndex: 'REC_REVISE_TIME' },
        translateDataGrid: (key: string) => key,
        setCellContextMenu: vi.fn(),
        copyToClipboard,
        columnMetaMap: { REC_REVISE_TIME: { type: 'VARCHAR2(14 BYTE)' } },
        columnMetaMapByLowerName: { rec_revise_time: { type: 'VARCHAR2(14 BYTE)' } },
        handleCopyColumnData: vi.fn(),
        applyColumnSort: vi.fn(),
        autoFitColumnWidth: vi.fn(),
        connectionId: 'c1',
        dbName: 'isms',
        pinnedLeftColumnScope: 't1',
        pinnedLeftColumnNames: [],
        setTablePinnedLeftColumns: vi.fn(),
        displayColumnNames: ['REC_REVISE_TIME'],
        toggleColumnVisibility: vi.fn(),
        setQueryOptions: vi.fn(),
        pickRowsForClipboard: () => rows,
        mergedDisplayData: rows,
        selectedRowKeys: rowKeys,
        displayOutputColumnNames: ['REC_REVISE_TIME'],
        GONAVI_ROW_KEY,
        rowKeyStr: String,
        buildClipboardCsv: vi.fn(),
        buildClipboardJson: vi.fn(),
        buildClipboardMarkdown: vi.fn(),
        ddlText: '',
        navigator,
        currentSelectionRef: { current: cellSelection },
        selectedCells: cellSelection,
        splitCellKey,
        buildSelectedCellClipboardPayload,
        isActive: true,
        isTableSurfaceActive: true,
        cellEditMode: true,
        closeCellEditMode: vi.fn(),
        resetCellSelection: vi.fn(),
        rootRef: { current: rootEl },
        selectedRowKeysRef: { current: [] },
        displayDataRef: { current: rows },
        dbType: 'oracle',
      });
      return null;
    };

    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<Harness rows={initialRows} cellSelection={selected} rowKeys={[]} />);
    });

    checkbox.focus();
    const clipboardDataStore: Record<string, string> = {};
    const copyEvent = new Event('copy', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(copyEvent, 'clipboardData', {
      value: {
        clearData: vi.fn(),
        setData: (type: string, data: string) => {
          clipboardDataStore[type] = data;
        },
      },
    });
    checkbox.dispatchEvent(copyEvent);

    expect(copyEvent.defaultPrevented).toBe(true);
    expect(clipboardDataStore['text/plain']).toBe('20210325213813\n20210329112409');

    // Text input still retains native copy behavior.
    textInput.focus();
    const textCopyStore: Record<string, string> = {};
    const textCopyEvent = new Event('copy', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(textCopyEvent, 'clipboardData', {
      value: {
        clearData: vi.fn(),
        setData: (type: string, data: string) => {
          textCopyStore[type] = data;
        },
      },
    });
    textInput.dispatchEvent(textCopyEvent);
    expect(textCopyEvent.defaultPrevented).toBe(false);
    expect(textCopyStore['text/plain']).toBeUndefined();

    // Controlled selectedRowKeys fallback works even when selectedRowKeysRef is empty.
    act(() => {
      renderer.update(<Harness rows={initialRows} cellSelection={new Set()} rowKeys={['r2']} />);
    });
    checkbox.focus();
    const rowCopyStore: Record<string, string> = {};
    const rowCopyEvent = new Event('copy', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(rowCopyEvent, 'clipboardData', {
      value: {
        clearData: vi.fn(),
        setData: (type: string, data: string) => {
          rowCopyStore[type] = data;
        },
      },
    });
    checkbox.dispatchEvent(rowCopyEvent);
    expect(rowCopyEvent.defaultPrevented).toBe(true);
    expect(rowCopyStore['text/plain']).toBe('20210329112409');

    // Column-header copy-comma-joined reads latest refreshed rows (no stale closure).
    act(() => {
      renderer.update(<Harness rows={refreshedRows} cellSelection={new Set()} rowKeys={[]} />);
    });
    act(() => {
      api.handleV2ColumnHeaderContextMenuAction('copy-comma-joined');
    });
    expect(copyToClipboard).toHaveBeenCalledWith("'20210330000001'");

    act(() => {
      renderer.unmount();
    });
  });

  it('cleans up body dragging class and DOM selection on mouseup, drag cancel, and mousemove with released button', () => {
    const removeAllRanges = vi.fn();
    vi.spyOn(document, 'getSelection').mockReturnValue({
      rangeCount: 1,
      removeAllRanges,
    } as unknown as Selection);

    const container = document.createElement('div');
    const cell = document.createElement('td');
    cell.setAttribute('data-row-key', 'r1');
    cell.setAttribute('data-col-name', 'REC_REVISE_TIME');
    container.appendChild(cell);
    document.body.appendChild(container);
    const originalElementFromPoint = document.elementFromPoint;
    document.elementFromPoint = vi.fn(() => cell);

    const ctx = {
      canModifyData: false,
      columnIndexMap: new Map([['REC_REVISE_TIME', 0]]),
      isWritableResultColumn: () => false,
      effectiveEditLocator: { readOnly: true },
      selectionStartRef: { current: null },
      displayDataRef: { current: [{ [GONAVI_ROW_KEY]: 'r1', REC_REVISE_TIME: '20210325213813' }] },
      rowKeyStr: String,
      GONAVI_ROW_KEY,
      displayColumnNames: ['REC_REVISE_TIME'],
      currentSelectionRef: { current: new Set<string>() },
      updateCellSelection: vi.fn(),
      cellSelectionRafRef: { current: null },
      cancelAnimationFrame: vi.fn(),
      requestAnimationFrame: vi.fn(() => 1),
      cellSelectionAutoScrollRafRef: { current: null },
      cellSelectionAutoScrollControllerRef: { current: null },
      isDraggingRef: { current: false },
      cellSelectionPointerRef: { current: null },
      markCellSelectionUserSelection: vi.fn(),
      cellEditModeRef: { current: false },
      setCellEditMode: vi.fn(),
      suppressCellSelectionClickRef: { current: false },
      pendingCellSelectionStartRef: { current: null },
      rowIndexMapRef: { current: new Map<string, number>() },
      cellSelectionAnchorSourceRef: { current: null },
      makeCellKey,
      splitCellKey,
      setSelectedCells: vi.fn(),
      markCellSelectionDeleteEligible: vi.fn(),
      selectedCells: new Set<string>(),
      CELL_SELECTION_DRAG_THRESHOLD_PX: 4,
      cellSelectionScrollRafRef: { current: null },
      addedRows: [],
      modifiedRows: {},
      deletedRowKeys: new Set<string>(),
      isCellValueEqualForDiff: Object.is,
      translateDataGrid: (key: string) => key,
      setAddedRows: vi.fn(),
      setModifiedRows: vi.fn(),
      setModifiedColumns: vi.fn(),
    } as unknown as DataGridBatchActionsContext;

    const interaction = createCellSelectionInteraction({ container, ctx });
    const handlers = createCellSelectionHandlers({ ...interaction, container, ctx });

    interaction.beginCellSelection({ rowKey: 'r1', colName: 'REC_REVISE_TIME' }, 10, 10);
    expect(document.body.classList.contains(DATA_GRID_CELL_SELECT_DRAGGING_CLASS)).toBe(true);

    // Released primary button during mousemove cancels drag cleanly (e.g., mouseup outside window).
    handlers.onMouseMove(new MouseEvent('mousemove', { clientX: 14, clientY: 20, buttons: 0 }));
    expect(document.body.classList.contains(DATA_GRID_CELL_SELECT_DRAGGING_CLASS)).toBe(false);
    expect(ctx.isDraggingRef.current).toBe(false);

    // Explicit cancelDragSelection (wired to window.blur & visibilitychange) also clears state.
    interaction.beginCellSelection({ rowKey: 'r1', colName: 'REC_REVISE_TIME' }, 10, 10);
    expect(document.body.classList.contains(DATA_GRID_CELL_SELECT_DRAGGING_CLASS)).toBe(true);
    handlers.cancelDragSelection();
    expect(document.body.classList.contains(DATA_GRID_CELL_SELECT_DRAGGING_CLASS)).toBe(false);
    expect(ctx.isDraggingRef.current).toBe(false);

    document.elementFromPoint = originalElementFromPoint;
    expect(removeAllRanges).toHaveBeenCalled();
  });
});
