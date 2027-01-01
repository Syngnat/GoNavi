// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import {
  buildOverflowAddedRowsForPaste,
  isNativeEditablePasteTarget,
  resolveAddedRowPasteFallbackAnchor,
  scrollDataGridToBottom,
} from './cellSelectionPasteHelpers';
import { createCellSelectionHandlers } from './cellSelectionHandlers';
import { GONAVI_ROW_KEY } from '../../DataGridCore';

describe('cellSelectionPasteAddedRow', () => {
  it('resolves the first writable column on a selected newly added row when no cell anchor is set', () => {
    const addedRowKey = 'paste-101';
    const anchor = resolveAddedRowPasteFallbackAnchor({
      canModifyData: true,
      selectedRowKeys: [addedRowKey],
      addedRowKeys: new Set([addedRowKey]),
      rows: [
        { [GONAVI_ROW_KEY]: 'row-100', id: 100, name: 'old' },
        { [GONAVI_ROW_KEY]: addedRowKey, id: '', name: '' },
      ],
      displayColumnNames: ['rowid_ro', 'id', 'name'],
      rowKeyField: GONAVI_ROW_KEY,
      rowKeyStr: (k) => String(k),
      isWritableColumn: (col) => col !== 'rowid_ro',
    });

    expect(anchor).toEqual({ rowKey: addedRowKey, colName: 'id' });
  });

  it('appends extra pasted table rows beyond row 101 when pasting onto an added row', () => {
    const appended = buildOverflowAddedRowsForPaste({
      matrix: [
        ['101', 'Alpha'],
        ['102', 'Beta'],
        ['103', 'Gamma'],
      ],
      startRowKey: 'paste-101',
      startRowIndex: 100,
      startColumnIndex: 0,
      existingRowCount: 101,
      displayColumnNames: ['id', 'name', 'note'],
      rowKeyField: GONAVI_ROW_KEY,
      addedRowKeys: new Set(['paste-101']),
      hasTargetCells: false,
      isWritableColumn: () => true,
    });

    expect(appended.appendedCellCount).toBe(4);
    expect(appended.rows).toHaveLength(2);
    expect(appended.rows[0]).toMatchObject({ id: '102', name: 'Beta', note: '' });
    expect(appended.rows[1]).toMatchObject({ id: '103', name: 'Gamma', note: '' });
    expect(String(appended.rows[0][GONAVI_ROW_KEY])).toContain('paste-');
    expect(appended.rows[0][GONAVI_ROW_KEY]).not.toBe(appended.rows[1][GONAVI_ROW_KEY]);
  });

  it('does not auto-append rows when pasting starting on a non-added existing row', () => {
    const appended = buildOverflowAddedRowsForPaste({
      matrix: [['a'], ['b']],
      startRowKey: 'row-100',
      startRowIndex: 99,
      startColumnIndex: 0,
      existingRowCount: 100,
      displayColumnNames: ['name'],
      rowKeyField: GONAVI_ROW_KEY,
      addedRowKeys: new Set(),
      hasTargetCells: false,
      isWritableColumn: () => true,
    });

    expect(appended.rows).toHaveLength(0);
    expect(appended.appendedCellCount).toBe(0);
  });

  it('scrolls both tableRef.scrollTo and the virtual holder to the bottom instead of requiring .ant-table-body', () => {
    const container = document.createElement('div');
    const holder = document.createElement('div');
    holder.className = 'ant-table-tbody-virtual-holder';
    Object.defineProperty(holder, 'scrollHeight', { value: 3600, configurable: true });
    holder.scrollTop = 120;
    container.appendChild(holder);
    const scrollTo = vi.fn();

    scrollDataGridToBottom(container, { scrollTo }, 100);
    expect(scrollTo).toHaveBeenCalledWith({ top: 3600 });
    expect(holder.scrollTop).toBe(3600);

    // Fallback to index-based scrollTo when scrollHeight has not been measured yet.
    const unmeasuredScrollTo = vi.fn();
    Object.defineProperty(holder, 'scrollHeight', { value: 0, configurable: true });
    scrollDataGridToBottom(container, { scrollTo: unmeasuredScrollTo }, 100);
    expect(unmeasuredScrollTo).toHaveBeenCalledWith({ index: 100, align: 'bottom' });
  });

  it('pastes a multi-row HTML table onto newly added row 101 without losing rows or requiring a prior cell click', () => {
    const addedRowKey = 'paste-101';
    const baseRows = Array.from({ length: 100 }, (_, idx) => ({
      [GONAVI_ROW_KEY]: `row-${idx + 1}`,
      id: String(idx + 1),
      name: `user-${idx + 1}`,
    }));
    let addedRows: Array<Record<string, unknown>> = [
      { [GONAVI_ROW_KEY]: addedRowKey, id: '100', name: 'user-100' },
    ];
    const displayDataRef = { current: [...baseRows, ...addedRows] };
    const setAddedRows = vi.fn((
      updater: Array<Record<string, unknown>> | ((prev: Array<Record<string, unknown>>) => Array<Record<string, unknown>>),
    ) => {
      addedRows = typeof updater === 'function' ? updater(addedRows) : updater;
    });
    const setModifiedRows = vi.fn();
    const setModifiedColumns = vi.fn();
    const container = document.createElement('div');
    const handlers = createCellSelectionHandlers({
      isInteractiveTarget: () => false,
      selectSingleCell: vi.fn(),
      container,
      getCellInfo: () => null,
      applySelectionUpdate: vi.fn(() => false),
      beginCellSelection: vi.fn(),
      ensureAutoScroll: vi.fn(),
      getScrollViewport: () => null,
      getCellInfoFromPoint: () => null,
      scheduleSelectionUpdate: vi.fn(),
      stopAutoScroll: vi.fn(),
      ctx: {
        CELL_SELECTION_DRAG_THRESHOLD_PX: 4,
        GONAVI_ROW_KEY,
        addedRows,
        deletedRowKeys: new Set<string>(),
        modifiedRows: {},
        selectedCells: new Set<string>(),
        copiedCellPatch: null,
        canUseCellSelectionAsFillTemplateTargets: false,
        canModifyData: true,
        displayColumnNames: ['id', 'name'],
        displayDataRef,
        currentSelectionRef: { current: new Set<string>() },
        rowIndexMapRef: { current: new Map<string, number>() },
        selectedRowKeysRef: { current: [addedRowKey] },
        selectionStartRef: { current: null },
        cellSelectionAnchorSourceRef: { current: null },
        cellEditModeRef: { current: false },
        cellSelectionAutoScrollRafRef: { current: null },
        cellSelectionPointerRef: { current: null },
        cellSelectionRafRef: { current: null },
        cellSelectionScrollRafRef: { current: null },
        pendingCellSelectionStartRef: { current: null },
        suppressCellSelectionClickRef: { current: false },
        isDraggingRef: { current: false },
        columnIndexMap: new Map([['id', 0], ['name', 1]]),
        containerRef: { current: container },
        effectiveEditLocator: { strategy: 'primary-key', columns: ['id'], valueColumns: ['id'], readOnly: false },
        setAddedRows,
        setCellContextMenu: vi.fn(),
        setCellEditMode: vi.fn(),
        setCopiedCellPatch: vi.fn(),
        setModifiedColumns,
        setModifiedRows,
        setSelectedCells: vi.fn(),
        markCellSelectionDeleteEligible: vi.fn(),
        markCellSelectionUserSelection: vi.fn(),
        rowKeyStr: (k) => String(k),
        resetCellSelection: vi.fn(),
        makeCellKey: (r, c) => `${r}::${c}`,
        splitCellKey: () => null,
        updateCellSelection: vi.fn(),
        isCellValueEqualForDiff: (l, r) => String(l ?? '') === String(r ?? ''),
        isWritableResultColumn: () => true,
        translateDataGrid: (key) => key,
        requestAnimationFrame: (cb: FrameRequestCallback) => {
          cb(0);
          return 1;
        },
        cancelAnimationFrame: vi.fn(),
      },
    });

    const preventDefault = vi.fn();
    handlers.onPaste({
      target: container,
      preventDefault,
      clipboardData: {
        types: ['text/html'],
        getData: () => '<table><tr><td>101</td><td>Alice</td></tr><tr><td>102</td><td>Bob</td></tr></table>',
      },
    } as unknown as ClipboardEvent);

    expect(preventDefault).toHaveBeenCalledOnce();
    expect(addedRows).toHaveLength(2);
    expect(addedRows[0]).toMatchObject({ [GONAVI_ROW_KEY]: addedRowKey, id: '101', name: 'Alice' });
    expect(addedRows[1]).toMatchObject({ id: '102', name: 'Bob' });
  });

  it('allows grid paste when focus is on a row checkbox but still protects text inputs and modal checkboxes', () => {
    const rowCheckbox = document.createElement('input');
    rowCheckbox.type = 'checkbox';
    expect(isNativeEditablePasteTarget(rowCheckbox)).toBe(false);

    const textInput = document.createElement('input');
    textInput.type = 'text';
    expect(isNativeEditablePasteTarget(textInput)).toBe(true);

    const modal = document.createElement('div');
    modal.className = 'ant-modal';
    const modalCheckbox = document.createElement('input');
    modalCheckbox.type = 'checkbox';
    modal.appendChild(modalCheckbox);
    expect(modalCheckbox).toBeTruthy();
    expect(isNativeEditablePasteTarget(modalCheckbox)).toBe(true);
  });

  it('pastes directly onto a newly added bottom row via recentAddedRowKeyRef even without checkbox selection', () => {
    const addedRowKey = 'new-101';
    const baseRows = Array.from({ length: 100 }, (_, idx) => ({
      [GONAVI_ROW_KEY]: `row-${idx + 1}`,
      id: String(idx + 1),
      name: `user-${idx + 1}`,
    }));
    let addedRows: Array<Record<string, unknown>> = [
      { [GONAVI_ROW_KEY]: addedRowKey, id: '', name: '' },
    ];
    const displayDataRef = { current: [...baseRows, ...addedRows] };
    const setAddedRows = vi.fn((
      updater: Array<Record<string, unknown>> | ((prev: Array<Record<string, unknown>>) => Array<Record<string, unknown>>),
    ) => {
      addedRows = typeof updater === 'function' ? updater(addedRows) : updater;
    });
    const container = document.createElement('div');
    const handlers = createCellSelectionHandlers({
      isInteractiveTarget: () => false,
      selectSingleCell: vi.fn(),
      container,
      getCellInfo: () => null,
      applySelectionUpdate: vi.fn(() => false),
      beginCellSelection: vi.fn(),
      ensureAutoScroll: vi.fn(),
      getScrollViewport: () => null,
      getCellInfoFromPoint: () => null,
      scheduleSelectionUpdate: vi.fn(),
      stopAutoScroll: vi.fn(),
      recentAddedRowKeyRef: { current: addedRowKey },
      ctx: {
        CELL_SELECTION_DRAG_THRESHOLD_PX: 4,
        GONAVI_ROW_KEY,
        addedRows,
        deletedRowKeys: new Set<string>(),
        modifiedRows: {},
        selectedCells: new Set<string>(),
        copiedCellPatch: null,
        canUseCellSelectionAsFillTemplateTargets: false,
        canModifyData: true,
        displayColumnNames: ['id', 'name'],
        displayDataRef,
        currentSelectionRef: { current: new Set<string>() },
        rowIndexMapRef: { current: new Map<string, number>() },
        selectedRowKeysRef: { current: [] },
        selectionStartRef: { current: null },
        cellSelectionAnchorSourceRef: { current: null },
        cellEditModeRef: { current: false },
        cellSelectionAutoScrollRafRef: { current: null },
        cellSelectionPointerRef: { current: null },
        cellSelectionRafRef: { current: null },
        cellSelectionScrollRafRef: { current: null },
        pendingCellSelectionStartRef: { current: null },
        suppressCellSelectionClickRef: { current: false },
        isDraggingRef: { current: false },
        columnIndexMap: new Map([['id', 0], ['name', 1]]),
        containerRef: { current: container },
        effectiveEditLocator: { strategy: 'primary-key', columns: ['id'], valueColumns: ['id'], readOnly: false },
        setAddedRows,
        setCellContextMenu: vi.fn(),
        setCellEditMode: vi.fn(),
        setCopiedCellPatch: vi.fn(),
        setModifiedColumns: vi.fn(),
        setModifiedRows: vi.fn(),
        setSelectedCells: vi.fn(),
        markCellSelectionDeleteEligible: vi.fn(),
        markCellSelectionUserSelection: vi.fn(),
        rowKeyStr: (k) => String(k),
        resetCellSelection: vi.fn(),
        makeCellKey: (r, c) => `${r}::${c}`,
        splitCellKey: () => null,
        updateCellSelection: vi.fn(),
        isCellValueEqualForDiff: (l, r) => String(l ?? '') === String(r ?? ''),
        isWritableResultColumn: () => true,
        translateDataGrid: (key) => key,
        requestAnimationFrame: (cb: FrameRequestCallback) => {
          cb(0);
          return 1;
        },
        cancelAnimationFrame: vi.fn(),
      },
    });

    const preventDefault = vi.fn();
    handlers.onPaste({
      target: container,
      preventDefault,
      clipboardData: {
        types: ['text/plain'],
        getData: () => '101\tAlice\n102\tBob',
      },
    } as unknown as ClipboardEvent);

    expect(preventDefault).toHaveBeenCalledOnce();
    expect(addedRows).toHaveLength(2);
    expect(addedRows[0]).toMatchObject({ [GONAVI_ROW_KEY]: addedRowKey, id: '101', name: 'Alice' });
    expect(addedRows[1]).toMatchObject({ id: '102', name: 'Bob' });
  });
});
