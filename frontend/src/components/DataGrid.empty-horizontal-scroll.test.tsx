/** @vitest-environment jsdom */

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/provider';
import { cloneShortcutOptions, DEFAULT_SHORTCUT_OPTIONS } from '../utils/shortcuts';
import DataGrid from './DataGrid';
import { buildDataGridCssText } from './dataGridStyles';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockStoreState = vi.hoisted(() => ({
  connections: [],
  addSqlLog: vi.fn(),
  theme: 'dark',
  appearance: {
    enabled: true,
    opacity: 1,
    blur: 0,
    uiLayoutMode: 'navicat',
    showDataTableVerticalBorders: false,
    showDataTableRowNumber: false,
    showDataTableCheckboxColumn: false,
    dataTableDensity: 'comfortable',
  },
  setAppearance: vi.fn(),
  queryOptions: {
    showColumnComment: false,
    showColumnType: false,
    alignNumericTemporalCellsRight: false,
  },
  setQueryOptions: vi.fn(),
  dataEditTransactionOptions: {
    commitMode: 'manual',
    autoCommitDelayMs: 5000,
  },
  setDataEditTransactionOptions: vi.fn(),
  addTab: vi.fn(),
  setActiveContext: vi.fn(),
  tableColumnOrders: {},
  tablePinnedLeftColumns: {},
  enableColumnOrderMemory: false,
  setTableColumnOrder: vi.fn(),
  setEnableColumnOrderMemory: vi.fn(),
  clearTableColumnOrder: vi.fn(),
  tableHiddenColumns: {},
  enableHiddenColumnMemory: false,
  setTableHiddenColumns: vi.fn(),
  setEnableHiddenColumnMemory: vi.fn(),
  clearTableHiddenColumns: vi.fn(),
  shortcutOptions: undefined as any,
  languagePreference: 'zh-CN',
  aiPanelVisible: false,
  setAIPanelVisible: vi.fn(),
}));

vi.mock('../store', () => ({
  useStore: Object.assign(
    (selector: (state: any) => any) => {
      if (!mockStoreState.shortcutOptions) {
        mockStoreState.shortcutOptions = cloneShortcutOptions(DEFAULT_SHORTCUT_OPTIONS);
      }
      return selector(mockStoreState);
    },
    {
      getState: () => mockStoreState,
    },
  ),
}));

vi.mock('../../wailsjs/go/app/App', () => ({
  ImportData: vi.fn(),
  PreviewImportFileWithOptions: vi.fn(),
  CancelImportJob: vi.fn(),
  ExportTable: vi.fn(),
  ExportData: vi.fn(),
  ExportQuery: vi.fn(),
  ApplyChanges: vi.fn(),
  DBGetColumns: vi.fn(),
  DBGetIndexes: vi.fn(),
  DBGetForeignKeys: vi.fn(),
  DBShowCreateTable: vi.fn(),
}));

vi.mock('@monaco-editor/react', () => ({
  default: (props: { value?: string }) => <pre data-monaco-editor="true">{props.value ?? ''}</pre>,
}));

const COLUMNS = Array.from({ length: 12 }, (_, index) => `col_${index + 1}`);
const ROWS = Array.from({ length: 6 }, (_, rowIndex) => (
  Object.assign(
    { __gonavi_row_key__: `row-${rowIndex}` },
    Object.fromEntries(COLUMNS.map((col) => [col, `v_${rowIndex}_${col}`])),
  )
));

const setScrollMetrics = (el: HTMLElement | null, scrollWidth: number, clientWidth: number) => {
  if (!el) return;
  Object.defineProperty(el, 'scrollWidth', { configurable: true, value: scrollWidth });
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: clientWidth });
};

describe('DataGrid empty-result horizontal scroll synchronization', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;
  let rafQueue: FrameRequestCallback[] = [];
  let originalPlatformDescriptor: PropertyDescriptor | undefined;
  let originalUserAgentDescriptor: PropertyDescriptor | undefined;
  let originalResizeObserver: typeof ResizeObserver | undefined;
  let originalGetContext: typeof HTMLCanvasElement.prototype.getContext;
  let originalRaf: typeof requestAnimationFrame;
  let originalCancelRaf: typeof cancelAnimationFrame;

  const setPlatform = (platform: string, userAgent: string) => {
    Object.defineProperty(navigator, 'platform', { configurable: true, value: platform });
    Object.defineProperty(navigator, 'userAgent', { configurable: true, value: userAgent });
  };

  const flushRaf = (rounds = 4) => {
    for (let i = 0; i < rounds; i += 1) {
      const callbacks = rafQueue.splice(0, rafQueue.length);
      if (callbacks.length === 0) break;
      callbacks.forEach((cb) => cb(16));
    }
  };

  const renderGrid = (data: Record<string, any>[]) => {
    act(() => {
      root?.render(
        <I18nProvider preference="zh-CN" systemLanguages={['zh-CN']} onPreferenceChange={() => {}}>
          <DataGrid
            data={data}
            columnNames={COLUMNS}
            loading={false}
            tableName="material_category_nc_ref"
            dbName="ywnisupplier_b"
            connectionId="conn-1"
            exportScope="queryResult"
            readOnly={false}
            onSort={() => {}}
          />
        </I18nProvider>,
      );
      flushRaf();
    });
  };

  beforeEach(() => {
    rafQueue = [];
    originalPlatformDescriptor = Object.getOwnPropertyDescriptor(navigator, 'platform');
    originalUserAgentDescriptor = Object.getOwnPropertyDescriptor(navigator, 'userAgent');
    originalResizeObserver = globalThis.ResizeObserver;
    originalGetContext = HTMLCanvasElement.prototype.getContext;
    originalRaf = globalThis.requestAnimationFrame;
    originalCancelRaf = globalThis.cancelAnimationFrame;

    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
      font: '',
      measureText: (text: string) => ({ width: text.length * 7 }),
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext;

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

    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;

    globalThis.requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    globalThis.cancelAnimationFrame = vi.fn();

    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    container?.remove();
    container = null;
    root = null;
    if (originalPlatformDescriptor) {
      Object.defineProperty(navigator, 'platform', originalPlatformDescriptor);
    }
    if (originalUserAgentDescriptor) {
      Object.defineProperty(navigator, 'userAgent', originalUserAgentDescriptor);
    }
    if (originalResizeObserver) {
      globalThis.ResizeObserver = originalResizeObserver;
    }
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    globalThis.requestAnimationFrame = originalRaf;
    globalThis.cancelAnimationFrame = originalCancelRaf;
  });

  it('clears stale header translate and pin offsets on Windows when a scrolled result becomes empty', () => {
    setPlatform('Win32', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
    renderGrid(ROWS);

    const holder = container!.querySelector<HTMLElement>('.ant-table-tbody-virtual-holder')!;
    const header = container!.querySelector<HTMLElement>('.ant-table-header')!;
    const headerTable = header.querySelector<HTMLElement>('table')!;
    const pinnedHeaderCell = header.querySelector<HTMLElement>('.ant-table-selection-column')!;
    setScrollMetrics(holder, 2208, 943);
    setScrollMetrics(header, 2208, 958);

    // Step 1: scroll right while rows exist (sets headerTable.style.translate and fixed-cell offset).
    act(() => {
      holder.scrollLeft = 640;
      holder.dispatchEvent(new Event('scroll', { bubbles: true }));
      flushRaf();
    });
    expect(headerTable.style.translate).toBe('-640px 0');
    expect(pinnedHeaderCell.style.getPropertyValue('--gn-datagrid-h-scroll')).toBe('640px');

    // Step 2: re-run query in the same tab returning 0 rows.
    renderGrid([]);

    const emptyBody = container!.querySelector<HTMLElement>('.ant-table-body')!;
    const emptyHeader = container!.querySelector<HTMLElement>('.ant-table-header')!;
    const emptyHeaderTable = emptyHeader.querySelector<HTMLElement>('table')!;
    const emptyPinnedCell = emptyHeader.querySelector<HTMLElement>('.ant-table-selection-column')!;
    setScrollMetrics(emptyBody, 2208, 943);
    setScrollMetrics(emptyHeader, 2208, 958);

    expect(emptyHeaderTable.style.translate).toBe('');
    expect(emptyPinnedCell.style.getPropertyValue('--gn-datagrid-h-scroll')).toBe('');
    expect(emptyHeader.scrollLeft).toBe(0);

    // Step 3: drag the empty table's native horizontal scrollbar to the right.
    act(() => {
      emptyBody.scrollLeft = 700;
      emptyBody.dispatchEvent(new Event('scroll', { bubbles: true }));
      emptyHeader.scrollLeft = 700;
      emptyHeader.dispatchEvent(new Event('scroll', { bubbles: true }));
      flushRaf();
    });
    expect(emptyHeaderTable.style.translate).toBe('');
    expect(emptyHeader.scrollLeft).toBe(700);
    expect(emptyPinnedCell.style.getPropertyValue('--gn-datagrid-h-scroll')).toBe('');
  });

  it('clears positive header translate and stale header scrollLeft when transitioning to an empty result', () => {
    setPlatform('Win32', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
    renderGrid(ROWS);

    const holder = container!.querySelector<HTMLElement>('.ant-table-tbody-virtual-holder')!;
    const header = container!.querySelector<HTMLElement>('.ant-table-header')!;
    const headerTable = header.querySelector<HTMLElement>('table')!;
    setScrollMetrics(holder, 2208, 943);
    setScrollMetrics(header, 2208, 958);

    // Simulate vertical scroll leaving rc-table header.scrollLeft=900, then dragging back left to 0.
    act(() => {
      header.scrollLeft = 900;
      holder.scrollLeft = 0;
      holder.dispatchEvent(new Event('scroll', { bubbles: true }));
      flushRaf();
    });
    expect(headerTable.style.translate).toBe('900px 0');

    renderGrid([]);

    const emptyHeader = container!.querySelector<HTMLElement>('.ant-table-header')!;
    const emptyHeaderTable = emptyHeader.querySelector<HTMLElement>('table')!;
    expect(emptyHeaderTable.style.translate).toBe('');
    expect(emptyHeader.scrollLeft).toBe(0);
  });

  it('scopes transform-based header pinning overrides to non-empty grids so empty headers keep sticky pins', () => {
    const css = buildDataGridCssText({
      darkMode: true,
      densityParams: { dataFontSize: 12 },
      gridId: 'empty-pin-grid',
      floatingScrollbarHeight: 10,
    });

    expect(css).toContain(
      '.empty-pin-grid:not(.data-grid-empty) .data-grid-table-wrap[data-horizontal-scroll-sync="transform"] .ant-table-header .ant-table-thead > tr > th.ant-table-selection-column',
    );
    expect(css).toContain(
      '.empty-pin-grid:not(.data-grid-empty) .data-grid-table-wrap[data-horizontal-scroll-sync="transform"] .ant-table-header .ant-table-thead > tr > th.ant-table-cell-fix-left',
    );
    expect(css).toContain(
      '.empty-pin-grid:not(.data-grid-empty) .data-grid-table-wrap[data-horizontal-scroll-sync="transform"] .ant-table-header .ant-table-thead > tr > th.ant-table-cell-fix-right',
    );
  });

  it('syncs both body and header scrollLeft on empty tables for horizontal wheel and macOS external scrollbar', () => {
    setPlatform('MacIntel', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)');
    renderGrid(ROWS);

    const holder = container!.querySelector<HTMLElement>('.ant-table-tbody-virtual-holder')!;
    const header = container!.querySelector<HTMLElement>('.ant-table-header')!;
    const headerTable = header.querySelector<HTMLElement>('table')!;
    setScrollMetrics(holder, 2208, 943);
    setScrollMetrics(header, 2208, 958);

    act(() => {
      holder.scrollLeft = 520;
      holder.dispatchEvent(new Event('scroll', { bubbles: true }));
      flushRaf();
    });
    expect(headerTable.style.translate).toBe('-520px 0');

    // Switch to empty result and scroll via external horizontal scrollbar.
    renderGrid([]);

    const emptyBody = container!.querySelector<HTMLElement>('.ant-table-body')!;
    const emptyHeader = container!.querySelector<HTMLElement>('.ant-table-header')!;
    const emptyHeaderTable = emptyHeader.querySelector<HTMLElement>('table')!;
    const externalScroll = container!.querySelector<HTMLElement>('.data-grid-external-horizontal-scroll')!;
    setScrollMetrics(emptyBody, 2208, 943);
    setScrollMetrics(emptyHeader, 2208, 958);
    setScrollMetrics(externalScroll, 2208, 958);

    expect(emptyHeaderTable.style.translate).toBe('');

    act(() => {
      externalScroll.scrollLeft = 480;
      externalScroll.dispatchEvent(new Event('scroll', { bubbles: true }));
      flushRaf();
    });
    expect(emptyBody.scrollLeft).toBe(480);
    expect(emptyHeader.scrollLeft).toBe(480);
    expect(emptyHeaderTable.style.translate).toBe('');
  });

  it('scrolls both empty body and header on Windows Shift+Wheel without reintroducing header translate', () => {
    setPlatform('Win32', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
    let wheelHandler: ((event: WheelEvent) => void) | null = null;
    const originalAddEventListener = HTMLElement.prototype.addEventListener;
    const addListenerSpy = vi.spyOn(HTMLElement.prototype, 'addEventListener').mockImplementation(function (
      this: HTMLElement,
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions,
    ) {
      if (type === 'wheel' && this.classList?.contains('data-grid-table-wrap') && typeof listener === 'function') {
        wheelHandler = listener as (event: WheelEvent) => void;
      }
      return originalAddEventListener.call(this, type, listener, options);
    });

    try {
      renderGrid([]);

      const emptyBody = container!.querySelector<HTMLElement>('.ant-table-body')!;
      const emptyHeader = container!.querySelector<HTMLElement>('.ant-table-header')!;
      const emptyHeaderTable = emptyHeader.querySelector<HTMLElement>('table')!;
      setScrollMetrics(emptyBody, 2208, 943);
      setScrollMetrics(emptyHeader, 2208, 958);
      emptyHeaderTable.style.translate = '-200px 0';

      expect(wheelHandler).not.toBeNull();
      const preventDefault = vi.fn();
      const stopPropagation = vi.fn();

      act(() => {
        wheelHandler!({
          isTrusted: true,
          deltaX: 0,
          deltaY: 240,
          shiftKey: true,
          target: emptyBody,
          preventDefault,
          stopPropagation,
        } as unknown as WheelEvent);
        flushRaf();
      });

      expect(preventDefault).toHaveBeenCalledTimes(1);
      expect(stopPropagation).toHaveBeenCalledTimes(1);
      expect(emptyBody.scrollLeft).toBe(240);
      expect(emptyHeader.scrollLeft).toBe(240);
      expect(emptyHeaderTable.style.translate).toBe('');
    } finally {
      addListenerSpy.mockRestore();
    }
  });
});
