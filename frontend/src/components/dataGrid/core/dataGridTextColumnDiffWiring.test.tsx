import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { message } from 'antd';
import { GONAVI_ROW_KEY } from './dataGridCellKeys';
import { isCellValueEqualForDiff } from './dataGridCellDisplay';
import { areEditableCellPropsEqual } from './EditableCell';
import { useDataGridBatchActions } from '../../useDataGridBatchActions';
import { useDataGridRowEditorApply } from '../hooks/useDataGridRowEditorApply';
import { useDataGridRowEditors } from '../hooks/useDataGridRowEditors';
import { createCellSelectionHandlers } from '../batchActions/cellSelectionHandlers';

const original = '2026-01-01T12:00:00+08:00';
const stripped = '2026-01-01 12:00:00';
const shifted = '2026-01-01T12:00:00+00:00';

const makeCellKey = (rowKey: string, colName: string) => `${rowKey}::${colName}`;
const splitCellKey = (cellKey: string) => {
  const [rowKey, colName] = cellKey.split('::');
  return rowKey && colName ? { rowKey, colName } : null;
};

describe('DataGrid text-column diff wiring across hooks', () => {
  let renderer: ReactTestRenderer | null = null;

  afterEach(() => {
    act(() => {
      renderer?.unmount();
    });
    renderer = null;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('EditableCell memo comparator respects columnType for offset removal', () => {
    const baseProps = {
      title: 'note',
      editable: true,
      children: null,
      dataIndex: 'note',
      handleSave: vi.fn(),
      rowKeyStr: String,
    };
    const prev = { ...baseProps, columnType: 'TEXT', record: { [GONAVI_ROW_KEY]: 1, note: original } };
    const next = { ...baseProps, columnType: 'TEXT', record: { [GONAVI_ROW_KEY]: 1, note: stripped } };
    expect(areEditableCellPropsEqual(prev as any, next as any)).toBe(false);

    const tsPrev = { ...prev, columnType: 'TIMESTAMP' };
    const tsNext = { ...next, columnType: 'TIMESTAMP' };
    expect(areEditableCellPropsEqual(tsPrev as any, tsNext as any)).toBe(true);
  });

  it('useDataGridRowEditorApply emits a patch when a TEXT column removes a timezone offset', () => {
    let applyRowEditor!: () => void;
    let modifiedRows: Record<string, any> = {};
    const setModifiedRows = vi.fn((updater: any) => {
      modifiedRows = typeof updater === 'function' ? updater(modifiedRows) : updater;
    });

    const Harness = () => {
      applyRowEditor = useDataGridRowEditorApply({
        canModifyData: true,
        rowEditorRowKey: '1',
        rowEditorForm: { getFieldsValue: () => ({ id: 1, note: stripped }) } as any,
        rowEditorBaseRawRef: { current: { id: 1, note: original } },
        closeRowEditor: vi.fn(),
        addedRows: [],
        setAddedRows: vi.fn(),
        rowKeyStr: String,
        effectiveEditLocator: { strategy: 'primary-key', columns: ['id'], valueColumns: ['id'], readOnly: false },
        columnMetaMap: { note: { name: 'note', type: 'TEXT' } as any },
        columnMetaMapByLowerName: { note: { name: 'note', type: 'TEXT' } as any },
        dbType: 'postgresql',
        currentConnConfig: undefined,
        normalizeMongoEditedCellValue: (_col, value) => value,
        visibleColumnNames: ['id', 'note'],
        setModifiedRows,
        translateDataGrid: (key) => key,
      });
      return null;
    };

    act(() => { renderer = create(<Harness />); });
    act(() => { applyRowEditor(); });

    expect(modifiedRows).toEqual({ '1': { note: stripped } });
  });

  it('useDataGridRowEditors preserves TEXT offsets in jsonViewText and applies offset edits', () => {
    vi.spyOn(message, 'success').mockImplementation(() => ({}) as any);
    let editors!: ReturnType<typeof useDataGridRowEditors>;
    let modifiedRows: Record<string, any> = {};
    const setModifiedRows = vi.fn((updater: any) => {
      modifiedRows = typeof updater === 'function' ? updater(modifiedRows) : updater;
    });
    const baseRow = { [GONAVI_ROW_KEY]: 1, id: 1, note: original, created_at: original };
    let jsonEditorValue = '';

    const Harness = ({ jsonText }: { jsonText: string }) => {
      editors = useDataGridRowEditors({
        isVirtualEditingSessionCurrent: () => false,
        virtualInlinePickerSaveSessionRef: { current: null },
        cancelVirtualInlinePickerInteraction: vi.fn(),
        virtualInlinePickerPendingValueRef: { current: undefined },
        mergedDisplayDataByRowKeyRef: { current: new Map([['1', baseRow]]) },
        closeVirtualInlineEditor: vi.fn(),
        dbType: 'postgresql',
        currentConnConfig: undefined,
        form: {} as any,
        handleCellSaveRef: { current: vi.fn() },
        virtualInlinePickerInteractionTimerRef: { current: null },
        virtualInlinePickerInteractionTokenRef: { current: 0 },
        virtualInlinePickerOpenRef: { current: false },
        virtualInlinePickerCommitSessionRef: { current: null },
        mergedDisplayData: [baseRow],
        displayColumnNames: ['id', 'note', 'created_at'],
        normalizedPageFindText: '',
        columnMetaMap: {
          note: { name: 'note', type: 'TEXT' } as any,
          created_at: { name: 'created_at', type: 'TIMESTAMP' } as any,
        },
        columnMetaMapByLowerName: {
          note: { name: 'note', type: 'TEXT' } as any,
          created_at: { name: 'created_at', type: 'TIMESTAMP' } as any,
        },
        setActivePageFindMatchIndex: vi.fn(),
        markCellSelectionUserSelection: vi.fn(),
        setSelectedCells: vi.fn(),
        currentSelectionRef: { current: new Set() },
        selectionStartRef: { current: null },
        cellSelectionAnchorSourceRef: { current: null },
        updateCellSelection: vi.fn(),
        activePageFindMatchIndex: 0,
        theme: 'light',
        dataTableDensity: 'standard',
        effectiveUiScale: 1,
        virtualEditingCellForRender: null,
        setTextRecordIndex: vi.fn(),
        viewMode: 'json',
        displayOutputColumnNames: ['id', 'note', 'created_at'],
        textRecordIndex: 0,
        canModifyData: true,
        translateDataGrid: (key) => key,
        rowKeyStr: String,
        baseData: [baseRow],
        addedRows: [],
        visibleColumnNames: ['id', 'note', 'created_at'],
        mongoAwareFormText: (value) => String(value ?? ''),
        openRowEditor: vi.fn(),
        openJsonEditor: vi.fn(),
        cellContextMenu: { visible: false, x: 0, y: 0, kind: 'cell', record: null, dataIndex: '', title: '' },
        setCellContextMenu: vi.fn(),
        jsonEditorValue: jsonText,
        setJsonEditorValue: vi.fn(),
        closeJsonEditor: vi.fn(),
        setAddedRows: vi.fn(),
        effectiveEditLocator: { strategy: 'primary-key', columns: ['id'], valueColumns: ['id'], readOnly: false },
        setModifiedRows,
        rowEditorForm: { getFieldValue: vi.fn(), setFieldsValue: vi.fn() } as any,
        openCellEditor: vi.fn(),
      });
      return null;
    };

    act(() => { renderer = create(<Harness jsonText="[]" />); });
    const parsedView = JSON.parse(editors.jsonViewText);
    expect(parsedView).toEqual([{ id: 1, note: original, created_at: stripped }]);

    jsonEditorValue = JSON.stringify([{ id: 1, note: stripped, created_at: stripped }]);
    act(() => { renderer!.update(<Harness jsonText={jsonEditorValue} />); });
    act(() => { editors.applyJsonEditor(); });
    expect(modifiedRows).toEqual({ '1': { note: stripped } });

    modifiedRows = {};
    jsonEditorValue = JSON.stringify([{ id: 1, note: shifted, created_at: stripped }]);
    act(() => { renderer!.update(<Harness jsonText={jsonEditorValue} />); });
    act(() => { editors.applyJsonEditor(); });
    expect(modifiedRows).toEqual({ '1': { note: shifted } });
  });

  it('useDataGridBatchActions preserves sibling TEXT offset edits on Set NULL and applies fill/paste', () => {
    vi.spyOn(message, 'success').mockImplementation(() => ({}) as any);
    vi.spyOn(message, 'info').mockImplementation(() => ({}) as any);
    const rows = [{ [GONAVI_ROW_KEY]: '1', id: 1, note: original, title: 'keep' }];
    let modifiedRows: Record<string, any> = { '1': { note: stripped } };
    let modifiedColumns: Record<string, Set<string>> = { '1': new Set(['note']) };
    const setModifiedRows = vi.fn((updater: any) => {
      modifiedRows = typeof updater === 'function' ? updater(modifiedRows) : updater;
    });
    const setModifiedColumns = vi.fn((updater: any) => {
      modifiedColumns = typeof updater === 'function' ? updater(modifiedColumns) : updater;
    });
    const currentSelectionRef = { current: new Set([makeCellKey('1', 'title')]) };
    const columnTypes: Record<string, string> = { id: 'INT', note: 'TEXT', title: 'TEXT' };
    let actions!: ReturnType<typeof useDataGridBatchActions>;

    const buildCtx = (overrides: Record<string, any> = {}) => ({
      CELL_SELECTION_DRAG_THRESHOLD_PX: 4,
      GONAVI_ROW_KEY,
      addedRows: [],
      batchEditSetNull: false,
      batchEditValue: stripped,
      canModifyData: true,
      cancelAnimationFrame: vi.fn(),
      cellEditModeRef: { current: true },
      cellSelectionAutoScrollRafRef: { current: null },
      cellSelectionAutoScrollControllerRef: { current: null },
      cellSelectionPointerRef: { current: null },
      cellSelectionRafRef: { current: null },
      cellSelectionScrollRafRef: { current: null },
      closeBatchEditModal: vi.fn(),
      columnIndexMap: new Map([['id', 0], ['note', 1], ['title', 2]]),
      containerRef: { current: null },
      copiedCellPatch: { sourceRowKey: '2', values: { note: stripped } },
      canUseCellSelectionAsFillTemplateTargets: false,
      currentSelectionRef,
      deletedRowKeys: new Set<string>(),
      displayColumnNames: ['id', 'note', 'title'],
      displayDataRef: { current: rows },
      effectiveEditLocator: { strategy: 'primary-key', columns: ['id'], valueColumns: ['id'], readOnly: false },
      getColumnType: (columnName: string) => columnTypes[columnName],
      isActive: true,
      isCellValueEqualForDiff,
      isDraggingRef: { current: false },
      isTableSurfaceActive: true,
      isWritableResultColumn: () => true,
      makeCellKey,
      markCellSelectionDeleteEligible: vi.fn(),
      markCellSelectionUserSelection: vi.fn(),
      modifiedRows,
      pendingCellSelectionStartRef: { current: null },
      requestAnimationFrame: vi.fn(),
      resetCellSelection: vi.fn(),
      rowIndexMapRef: { current: new Map([['1', 0]]) },
      rowKeyStr: String,
      selectedCells: currentSelectionRef.current,
      selectedRowKeysRef: { current: ['1'] },
      selectionStartRef: { current: { rowKey: '1', colName: 'title' } },
      cellSelectionAnchorSourceRef: { current: 'user' as const },
      setAddedRows: vi.fn(),
      setCellContextMenu: vi.fn(),
      setCellEditMode: vi.fn(),
      setCopiedCellPatch: vi.fn(),
      setModifiedColumns,
      setModifiedRows,
      setSelectedCells: vi.fn(),
      splitCellKey,
      suppressCellSelectionClickRef: { current: false },
      translateDataGrid: (key: string) => key,
      updateCellSelection: vi.fn(),
      ...overrides,
    });

    const Harness = ({ overrides }: { overrides?: Record<string, any> }) => {
      actions = useDataGridBatchActions(buildCtx(overrides) as any);
      return null;
    };

    // 1) Setting a sibling column to NULL must keep the pending TEXT offset edit on `note`.
    act(() => { renderer = create(<Harness overrides={{ canUseCellSelectionAsFillTemplateTargets: true }} />); });
    act(() => { actions.handleSetNullForSelectedCells({ rowKey: '1', colName: 'title' }); });
    expect(modifiedRows['1']).toEqual({ note: stripped, title: null });

    // 2) Batch fill on `note` changing `+08:00` to stripped format must apply.
    modifiedRows = {};
    currentSelectionRef.current = new Set([makeCellKey('1', 'note')]);
    act(() => { renderer!.update(<Harness overrides={{ modifiedRows, selectedCells: currentSelectionRef.current }} />); });
    act(() => { actions.handleBatchFillCells(); });
    expect(modifiedRows['1']).toEqual({ note: stripped });

    // 3) Pasting copied column template changing `+08:00` to stripped format must apply.
    modifiedRows = {};
    act(() => { renderer!.update(<Harness overrides={{ modifiedRows }} />); });
    act(() => { actions.handlePasteCopiedColumnsToSelectedRows('1'); });
    expect(modifiedRows['1']).toEqual({ note: stripped });

    // 4) Clipboard paste via cellSelectionHandlers passes columnType through getColumnType
    // and keeps pending sibling TEXT offset edits intact.
    vi.stubGlobal('document', { activeElement: null });
    vi.stubGlobal('HTMLElement', class {});
    modifiedRows = { '1': { note: stripped } };
    modifiedColumns = { '1': new Set(['note']) };
    const pasteSelection = new Set([makeCellKey('1', 'title')]);
    const pasteCtx = buildCtx({
      modifiedRows,
      currentSelectionRef: { current: pasteSelection },
      selectedCells: pasteSelection,
      selectionStartRef: { current: { rowKey: '1', colName: 'title' } },
      canUseCellSelectionAsFillTemplateTargets: true,
    });
    const handlers = createCellSelectionHandlers({
      isInteractiveTarget: () => false,
      selectSingleCell: vi.fn(),
      container: {} as HTMLDivElement,
      getCellInfo: () => null,
      applySelectionUpdate: () => false,
      beginCellSelection: vi.fn(),
      ensureAutoScroll: vi.fn(),
      getScrollViewport: () => null,
      getCellInfoFromPoint: () => null,
      scheduleSelectionUpdate: vi.fn(),
      stopAutoScroll: vi.fn(),
      ctx: pasteCtx as any,
    });
    const preventDefault = vi.fn();
    handlers.onPaste({
      defaultPrevented: false,
      target: null,
      clipboardData: {
        types: ['text/plain'],
        getData: (type: string) => (type === 'text/plain' ? 'updated-title' : ''),
      },
      preventDefault,
    } as any);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(modifiedRows['1']).toEqual({ note: stripped, title: 'updated-title' });
    expect(Array.from(modifiedColumns['1'] || []).sort()).toEqual(['note', 'title']);
  });
});
