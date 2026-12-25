/** @vitest-environment jsdom */

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  loadViews: vi.fn(),
  addTab: vi.fn(),
  setActiveContext: vi.fn(),
  renameView: vi.fn(async () => ({ success: true, message: '' })),
  confirmModal: vi.fn(),
  connections: [{
    id: 'conn-1',
    name: 'prod-mysql',
    config: { id: 'conn-1', type: 'mysql', host: '127.0.0.1', port: 3306, user: 'root' },
  }],
  appearance: { tableDoubleClickAction: 'open-data' as 'open-data' | 'open-design' },
}));

vi.mock('../../../wailsjs/go/app/App', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../wailsjs/go/app/App')>();
  return {
    ...original,
    RenameView: mocks.renameView,
  };
});

vi.mock('../common/ResizableDraggableModal', () => ({
  default: {
    confirm: (opts: any) => mocks.confirmModal(opts),
  },
}));

vi.mock('../../store', () => ({
  useStore: (selector: (state: any) => unknown) => selector({
    connections: mocks.connections,
    appearance: mocks.appearance,
    activeTabId: 'object-overview-views-conn-1-order',
    addTab: mocks.addTab,
    setActiveContext: mocks.setActiveContext,
  }),
}));

vi.mock('../../utils/autoFetchVisibility', () => ({
  useAutoFetchVisibility: () => true,
}));

vi.mock('../sidebar/sidebarMetadataObjectLoaders', () => ({
  loadViews: mocks.loadViews,
}));

vi.mock('../sidebar/sidebarMetadataRoutineLoaders', () => ({
  loadFunctions: vi.fn(async () => ({ supported: true, routines: [] })),
  loadDatabaseEvents: vi.fn(async () => ({ supported: true, events: [] })),
}));

import ObjectOverview from './ObjectOverview';
import type { TabData } from '../../types';

const viewTab = {
  id: 'object-overview-views-conn-1-order',
  title: '视图 - order',
  type: 'object-overview',
  overviewKind: 'views',
  connectionId: 'conn-1',
  dbName: 'order',
} as TabData;

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

describe('ObjectOverview views interaction parity with TableOverview', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    (window as any).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
    mocks.appearance.tableDoubleClickAction = 'open-data';
    mocks.addTab.mockReset();
    mocks.setActiveContext.mockReset();
    mocks.renameView.mockClear();
    mocks.confirmModal.mockReset();
    mocks.loadViews.mockResolvedValue({
      supported: true,
      views: [
        { viewName: 'v_alpha' },
        { viewName: 'v_beta' },
        { viewName: 'v_gamma' },
      ],
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    delete (document as unknown as Record<string, unknown>).elementFromPoint;
    delete (globalThis as any).IS_REACT_ACT_ENVIRONMENT;
  });

  const renderOverview = async () => {
    await act(async () => {
      root.render(<ObjectOverview tab={viewTab} />);
    });
    await flush();
  };

  it('honors tableDoubleClickAction for view rows (open-data vs open-design)', async () => {
    await renderOverview();
    const row = container.querySelector('[data-table-overview-select="v_alpha"]') as HTMLElement;
    expect(row).toBeTruthy();

    await act(async () => {
      row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(mocks.addTab).toHaveBeenLastCalledWith(expect.objectContaining({
      type: 'table',
      tableName: 'v_alpha',
      objectType: 'view',
    }));

    mocks.appearance.tableDoubleClickAction = 'open-design';
    await act(async () => {
      root.render(<ObjectOverview tab={{ ...viewTab }} />);
    });
    await flush();
    const row2 = container.querySelector('[data-table-overview-select="v_alpha"]') as HTMLElement;
    await act(async () => {
      row2.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(mocks.addTab).toHaveBeenLastCalledWith(expect.objectContaining({
      type: 'view-def',
      viewName: 'v_alpha',
      viewKind: 'view',
    }));
  });

  it('supports drag-selection across view rows and opens multi-view context menu', async () => {
    await renderOverview();
    const alpha = container.querySelector('[data-table-overview-select="v_alpha"]') as HTMLElement;
    const gamma = container.querySelector('[data-table-overview-select="v_gamma"]') as HTMLElement;

    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      writable: true,
      value: () => gamma,
    });

    await act(async () => {
      alpha.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 50, clientY: 100 }));
      document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 50, clientY: 160 }));
      await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });

    const selected = Array.from(container.querySelectorAll('.gn-object-overview-row.is-selected'))
      .map((el) => el.getAttribute('data-table-overview-select'));
    expect(selected).toEqual(['v_alpha', 'v_beta', 'v_gamma']);

    await act(async () => {
      gamma.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 80, clientY: 140 }));
    });

    const multiMenu = document.body.querySelector('[data-v2-multi-view-context-menu="true"]');
    expect(multiMenu).toBeTruthy();
  });

  it('pre-fills pure view name for schema-qualified view rename and ignores F2 when focus is outside', async () => {
    mocks.loadViews.mockResolvedValueOnce({
      supported: true,
      views: [{ viewName: 'public.v_orders' }],
    });
    await renderOverview();
    const row = container.querySelector('[data-table-overview-select="public.v_orders"]') as HTMLElement;
    expect(row).toBeTruthy();

    // Pointer/focus outside ObjectOverview must not trigger F2 rename.
    const outside = document.createElement('div');
    document.body.appendChild(outside);
    await act(async () => {
      outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true, cancelable: true }));
    });
    expect(mocks.confirmModal).not.toHaveBeenCalled();
    outside.remove();

    // Clicking inside ObjectOverview selects the row and allows F2 rename with unqualified default name.
    await act(async () => {
      row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      row.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true, cancelable: true }));
    });
    expect(mocks.confirmModal).toHaveBeenCalledTimes(1);
    const modalProps = mocks.confirmModal.mock.calls[0][0];
    expect(modalProps.content.props.defaultValue).toBe('v_orders');
    modalProps.content.props.onChange({ target: { value: 'v_orders_v2' } });
    await act(async () => {
      await modalProps.onOk();
    });
    expect(mocks.renameView).toHaveBeenCalledWith(
      expect.anything(),
      'order',
      'public.v_orders',
      'v_orders_v2',
    );
  });

  it('quotes view identifier when opening new query from single-view context menu', async () => {
    mocks.loadViews.mockResolvedValueOnce({
      supported: true,
      views: [{ viewName: 'order-summary' }],
    });
    await renderOverview();
    const row = container.querySelector('[data-table-overview-select="order-summary"]') as HTMLElement;
    await act(async () => {
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 80, clientY: 140 }));
    });
    const menuButtons = Array.from(
      document.body.querySelectorAll<HTMLButtonElement>('[data-v2-view-context-menu="true"] [role="menuitem"]'),
    );
    const newQueryBtn = menuButtons[3];
    expect(newQueryBtn).toBeTruthy();
    await act(async () => {
      newQueryBtn.click();
    });
    await flush();
    expect(mocks.addTab).toHaveBeenLastCalledWith(expect.objectContaining({
      type: 'query',
      query: expect.stringContaining('`order-summary`'),
    }));
  });
});
