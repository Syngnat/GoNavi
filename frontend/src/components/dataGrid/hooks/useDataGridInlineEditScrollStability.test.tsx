// @vitest-environment jsdom
import React, { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Form } from 'antd';
import VirtualList, { type ListRef } from 'rc-virtual-list';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { scrollDataGridToBottom } from '../batchActions/cellSelectionPasteHelpers';
import { EditableCell, EditableContext } from '../core/EditableCell';
import { useDataGridHorizontalVirtualScroll } from './useDataGridHorizontalVirtualScroll';
import { useDataGridColumns } from './useDataGridColumns';
import { getDensityParams } from '../../../utils/dataGridDisplay';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const createHorizontalScrollHarnessInput = (overrides: Record<string, unknown> = {}) => ({
  connectionId: 'conn-1',
  tableName: 'users',
  dbName: 'app',
  buildConnConfig: vi.fn(),
  setImportFilePath: vi.fn(),
  setImportPreviewVisible: vi.fn(),
  translateDataGrid: (key: string) => key,
  onReload: vi.fn(),
  handleCopyQueryResultCsv: vi.fn(),
  handleCopyQueryResultJson: vi.fn(),
  handleCopyQueryResultMarkdown: vi.fn(),
  isQueryResultExport: false,
  mergedDisplayData: [{ __gonavi_row_key__: 'r101', name: 'Alice' }],
  displayOutputColumnNames: ['name'],
  darkMode: false,
  showColumnComment: false,
  showColumnType: false,
  alignNumericTemporalRight: false,
  resolvedShowRowNumberColumn: true,
  columnSearchText: '',
  setColumnSearchText: vi.fn(),
  allOrderedColumnNames: ['name'],
  localHiddenColumns: [],
  setLocalHiddenColumns: vi.fn(),
  enableColumnOrderMemory: false,
  enableHiddenColumnMemory: false,
  tableColumnOrders: {},
  tableHiddenColumns: {},
  setQueryOptions: vi.fn(),
  setAppearance: vi.fn(),
  toggleAllColumnsVisibility: vi.fn(),
  toggleColumnVisibility: vi.fn(),
  setEnableColumnOrderMemory: vi.fn(),
  setEnableHiddenColumnMemory: vi.fn(),
  clearTableColumnOrder: vi.fn(),
  clearTableHiddenColumns: vi.fn(),
  showCellContextMenu: vi.fn(),
  handleBatchFillToSelected: vi.fn(),
  selectedRowKeys: [],
  setSelectedRowKeys: vi.fn(),
  selectionColumnMode: 'checkbox' as const,
  selectionColumnWidth: 36,
  tableColumns: [{ key: 'name', dataIndex: 'name', width: 160 }],
  densityParams: getDensityParams('compact'),
  tableViewportWidth: 800,
  isMacLike: true,
  isWindowsLike: false,
  tableSurfaceEpoch: 0,
  mergedColumns: [{ key: 'name', dataIndex: 'name', width: 160 }],
  measuredHorizontalScrollMetrics: { scrollWidth: 1200, clientWidth: 800, trackClientWidth: 780 },
  floatingScrollbarInset: 8,
  isTableSurfaceActive: true,
  tableHeight: 240,
  effectiveUiScale: 1,
  virtualEditingCellForRender: {
    sessionId: 1,
    rowKey: 'r101',
    dataIndex: 'name',
    title: 'name',
    columnType: 'varchar(64)',
  },
  enableVirtual: true,
  displayColumnNames: ['name'],
  useInlineEditableBodyCell: false,
  virtualHorizontalElementsRef: { current: { tableContainer: null, holderEl: null, innerEl: null, headerEl: null } },
  tableContainerRef: { current: null },
  virtualHorizontalPreviewActiveRef: { current: false },
  virtualHorizontalMaxScrollRef: { current: 0 },
  virtualHorizontalPostCommitGuardRef: { current: null },
  virtualHorizontalPostCommitFrameHandlerRef: { current: () => {} },
  externalScrollbarDraggingRef: { current: false },
  externalScrollInteractionUntilRef: { current: 0 },
  externalIdleCommitSchedulerRef: { current: null },
  externalSyncRafRef: { current: null },
  externalScrollSettleRafRef: { current: null },
  pendingExternalScrollLeftRef: { current: null },
  tableHorizontalWheelRafRef: { current: null },
  nativeHorizontalSyncRafRef: { current: null },
  pendingTableHorizontalDeltaRef: { current: 0 },
  horizontalSyncSourceRef: { current: '' as const },
  tableRef: { current: null },
  lastCommittedVirtualHorizontalOffsetRef: { current: 0 },
  virtualHorizontalAlignmentRafRef: { current: null },
  externalHorizontalScrollRef: { current: null },
  lastTableScrollLeftRef: { current: 0 },
  lastExternalScrollLeftRef: { current: 0 },
  ...overrides,
});

describe('DataGrid virtual inline editing scroll stability', () => {
  let host: HTMLDivElement | null = null;
  let root: Root | null = null;

  afterEach(() => {
    vi.restoreAllMocks();
    if (root) {
      act(() => {
        root!.unmount();
      });
      root = null;
    }
    host?.remove();
    host = null;
  });

  it('keeps fixed-height native vertical virtual scroll enabled while a virtual cell is inline-editing', () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    const resultRef: { current: ReturnType<typeof useDataGridHorizontalVirtualScroll> | null } = {
      current: null,
    };

    function Harness() {
      resultRef.current = useDataGridHorizontalVirtualScroll(createHorizontalScrollHarnessInput() as any);
      return null;
    }

    act(() => {
      root!.render(<Harness />);
    });

    expect(resultRef.current?.virtualListItemHeightFixed).toBe(true);
    expect(resultRef.current?.virtualListItemNativeScrollbarControlled).toBe(true);
  });

  it('focuses the virtual inline input with preventScroll so WebKit does not jump row 101 out of view', () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    const focusSpy = vi.fn();
    const selectSpy = vi.fn();
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(0);
      return 1;
    });

    function Harness() {
      const virtualInlineInputRef = useRef<any>({
        focus: focusSpy,
        input: { select: selectSpy },
      });
      useDataGridColumns({
        rowEditorRowKey: null,
        rowEditorForm: {} as any,
        rowEditorBaseRawRef: { current: {} },
        closeRowEditor: vi.fn(),
        addedRows: [],
        setAddedRows: vi.fn(),
        rowKeyStr: (k: React.Key) => String(k),
        effectiveEditLocator: { strategy: 'primary-key', columns: ['id'], valueColumns: ['id'], readOnly: false } as any,
        columnMetaMap: {},
        columnMetaMapByLowerName: {},
        dbType: 'mysql',
        currentConnConfig: undefined,
        normalizeMongoEditedCellValue: (_c: string, v: unknown) => v,
        visibleColumnNames: ['name'],
        setModifiedRows: vi.fn(),
        isTableSurfaceActive: true,
        canModifyData: true,
        virtualEditingCellForRender: {
          sessionId: 1,
          rowKey: 'paste-101',
          dataIndex: 'name',
          title: 'name',
          columnType: 'varchar(64)',
        },
        virtualInlineInputRef,
        onSort: undefined,
        displayColumnNames: ['name'],
        renderColumnTitle: (name: string) => name,
        columnWidths: {},
        dataTableDensity: 'compact',
        pinnedLeftColumnSet: new Set(),
        sortInfo: [],
        normalizedPageFindText: '',
        displayColumnTypeMap: { name: 'varchar(64)' },
        columnOrderDragScopeRef: { current: 'scope-1' },
        showColumnComment: false,
        showColumnType: false,
        language: 'zh-CN',
        handleResizeStart: () => vi.fn(),
        handleResizeAutoFit: () => vi.fn(),
        reorderVisibleColumns: vi.fn(),
        showColumnHeaderContextMenu: vi.fn(),
        cellEditMode: false,
        selectEditableColumnCells: vi.fn(),
        deletedRowKeys: new Set(),
        modifiedColumns: {},
        gridColumnAlignMap: { name: 'left' },
        dataPanelOpenRef: { current: false },
        updateFocusedCell: vi.fn(),
        handleCellSave: vi.fn(),
        openCellEditor: vi.fn(),
        inputCellPadding: { padding: '0 2px' },
        handleSharedCellContextMenu: vi.fn(),
        handleSharedCellDoubleClick: vi.fn(),
        handleVirtualCellContextMenu: vi.fn(),
        virtualInlinePickerPendingValueRef: { current: undefined },
        scheduleVirtualInlinePickerInteraction: vi.fn(),
        isVirtualEditingSessionCurrent: () => true,
        virtualInlinePickerOpenRef: { current: false },
        lockVirtualInlineTableScroll: vi.fn(),
        cancelVirtualInlinePickerInteraction: vi.fn(),
        form: {} as any,
        translateDataGrid: (key: string) => key,
        commitVirtualInlinePickerValue: vi.fn(),
        saveVirtualInlineEditor: vi.fn(),
        closeVirtualInlineEditor: vi.fn(),
        handleVirtualCellActivate: vi.fn(),
        setSelectedRowKeys: vi.fn(),
        handleViewModeChange: vi.fn(),
      } as any);
      return null;
    }

    act(() => {
      root!.render(<Harness />);
    });

    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true });
    expect(selectSpy).toHaveBeenCalledOnce();
  });

  it('keeps row 101 scrolled at bottom without delayed scrollTo pull-back when bottom padding exists', () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    const rows = Array.from({ length: 101 }, (_, idx) => ({ id: `row-${idx + 1}`, label: `User ${idx + 1}` }));
    const listRef: { current: ListRef | null } = { current: null };

    const renderList = (itemHeightFixed: boolean) => (
      <VirtualList
        ref={(node) => { listRef.current = node; }}
        prefixCls="ant-table-tbody-virtual"
        data={rows}
        height={240}
        itemHeight={24}
        itemHeightFixed={itemHeightFixed}
        itemNativeScrollbarControlled={itemHeightFixed}
        itemKey="id"
      >
        {(row) => <div data-row-id={row.id} style={{ height: 24 }}>{row.label}</div>}
      </VirtualList>
    );

    act(() => {
      root!.render(renderList(true));
    });

    const holder = host.querySelector<HTMLElement>('.ant-table-tbody-virtual-holder')!;
    expect(holder).not.toBeNull();
    // Simulate flex-expanded viewport + 28px bottom padding clearance for the floating scrollbar.
    const viewportHeight = 264;
    const totalScrollHeightWithBottomPadding = 101 * 24 + 28;
    const maxNativeScrollTop = totalScrollHeightWithBottomPadding - viewportHeight;
    let currentScrollTop = 0;
    Object.defineProperty(holder, 'clientHeight', { configurable: true, value: viewportHeight });
    Object.defineProperty(holder, 'scrollHeight', { configurable: true, value: totalScrollHeightWithBottomPadding });
    Object.defineProperty(holder, 'scrollTop', {
      configurable: true,
      get: () => currentScrollTop,
      set: (value: number) => {
        currentScrollTop = Math.max(0, Math.min(maxNativeScrollTop, Number(value) || 0));
      },
    });

    act(() => {
      scrollDataGridToBottom(host, listRef.current as any, 100);
    });

    // Row 101 must be mounted AND holder.scrollTop must retain the bottom padding clearance
    // instead of being pulled back up by an async useScrollTo({ index }) layout effect.
    expect(host.querySelector('[data-row-id="row-101"]')).not.toBeNull();
    expect(holder.scrollTop).toBe(maxNativeScrollTop);

    // Triggering a native scroll event while fixed-height stays enabled must not clamp scrollTop upward.
    act(() => {
      holder.dispatchEvent(new Event('scroll', { bubbles: true }));
    });
    expect(holder.scrollTop).toBe(maxNativeScrollTop);
    expect(host.querySelector('[data-row-id="row-101"]')).not.toBeNull();
  });

  it('focuses EditableCell input with preventScroll when double-clicking a cell to edit', () => {
    const prevMatchMedia = window.matchMedia;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    const focusSpy = vi.spyOn(HTMLInputElement.prototype, 'focus');

    function Harness() {
      const [form] = Form.useForm();
      return (
        <Form form={form} component={false}>
          <EditableContext.Provider value={form}>
            <table>
              <tbody>
                <tr>
                  <EditableCell
                    editable
                    dataIndex="name"
                    title="name"
                    record={{ __gonavi_row_key__: 'r101', name: 'Alice' }}
                    handleSave={vi.fn()}
                    rowKeyStr={String}
                  >
                    Alice
                  </EditableCell>
                </tr>
              </tbody>
            </table>
          </EditableContext.Provider>
        </Form>
      );
    }

    try {
      act(() => {
        root!.render(<Harness />);
      });

      const cell = host.querySelector<HTMLElement>('td[data-col-name="name"]');
      expect(cell).not.toBeNull();
      act(() => {
        cell!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      });

      const input = host.querySelector<HTMLInputElement>('input.data-grid-inline-editor-input');
      expect(input).not.toBeNull();
      expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true });
    } finally {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: prevMatchMedia,
      });
    }
  });
});
