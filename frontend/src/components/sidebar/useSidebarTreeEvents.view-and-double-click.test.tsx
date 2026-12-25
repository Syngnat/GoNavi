/** @vitest-environment jsdom */

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSidebarTreeEvents } from './useSidebarTreeEvents';
import { handleSidebarV2ContextMenuShortcut } from './sidebarTableShortcuts';
import { resetTableDdlOpenPreferenceForTests } from '../../utils/tableDdlOpenPreference';

vi.mock('../../store', () => ({
  useStore: (selector: (state: any) => unknown) => selector({
    appearance: { uiLayoutMode: 'classic' },
  }),
}));

const tableNode = {
  key: 'conn-1-order-table-orders',
  title: 'orders',
  type: 'table',
  dataRef: { id: 'conn-1', dbName: 'order', tableName: 'orders' },
};

const viewNode = {
  key: 'conn-1-order-view-v_orders',
  title: 'v_orders',
  type: 'view',
  dataRef: { id: 'conn-1', dbName: 'order', viewName: 'v_orders', tableName: 'v_orders' },
};

const mvNode = {
  key: 'conn-1-order-materialized-view-mv_orders',
  title: 'mv_orders',
  type: 'materialized-view',
  dataRef: { id: 'conn-1', dbName: 'order', viewName: 'mv_orders', tableName: 'mv_orders', objectKind: 'materialized-view' },
};

const captureEvents = (tableDoubleClickAction: 'open-data' | 'open-design' = 'open-data') => {
  let api: ReturnType<typeof useSidebarTreeEvents> | null = null;
  const addTab = vi.fn();
  const recordTableAccess = vi.fn();
  const setSidebarSelectedKeys = vi.fn();
  const setActiveContext = vi.fn();
  const publishTitlebarSelectionForNode = vi.fn();
  const noop = vi.fn();
  const Probe = () => {
    api = useSidebarTreeEvents({
      loadDatabases: noop,
      loadJVMResources: noop,
      loadTables: noop,
      loadNacosConfigGroups: noop,
      loadNacosServiceGroups: noop,
      refreshGlobalExternalSQLRootNode: noop,
      replaceTreeNodeChildren: noop,
      connections: [],
      addTab,
      openEventDefinition: noop,
      openSequenceDefinition: noop,
      openPackageDefinition: noop,
      openMessageQueueWorkbench: noop,
      selectedSidebarKeyRef: { current: '' },
      setConnectionStates: noop,
      resolveSidebarSelectionContext: () => null,
      publishTitlebarSnapshotUpdate: noop,
      treeDragSelectSuppressUntilRef: { current: 0 },
      isTreeDragging: false,
      setSidebarSelectedKeys,
      selectedNodesRef: { current: [] },
      publishTitlebarSelection: noop,
      connectionIds: ['conn-1'],
      publishTitlebarSelectionForNode,
      setActiveContext,
      clickTimerRef: { current: null },
      sidebarTreeDragNodeRef: { current: null },
      setExpandedKeys: noop,
      setAutoExpandParent: noop,
      clearTreeNodeChildrenByKeys: noop,
      recordTableAccess,
      tableDoubleClickAction,
      resolveSavedQueryDisplayName: (name: string | null | undefined) => name || '',
      openExternalSQLFile: noop,
      openJVMOverviewTab: noop,
      openJVMResourceTab: noop,
      openJVMMonitoringTab: noop,
      openJVMDiagnosticTab: noop,
      expandedKeys: [],
    } as any);
    return null;
  };
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() => root.render(<Probe />));
  act(() => root.unmount());
  return {
    api: api as unknown as ReturnType<typeof useSidebarTreeEvents>,
    addTab,
    recordTableAccess,
    setSidebarSelectedKeys,
    setActiveContext,
    publishTitlebarSelectionForNode,
  };
};

describe('sidebar table and view click / double-click behavior', () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

  beforeEach(() => {
    vi.useFakeTimers();
    window.localStorage.clear();
    resetTableDdlOpenPreferenceForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
    resetTableDdlOpenPreferenceForTests();
  });

  it('does not open data on single click for table, view, or materialized-view nodes', () => {
    const { api, addTab } = captureEvents('open-data');

    for (const node of [tableNode, viewNode, mvNode]) {
      act(() => {
        api.onSelect([node.key], {
          node,
          selectedNodes: [node],
          selected: true,
        });
      });
    }
    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(addTab).not.toHaveBeenCalled();
  });

  it('opens table or view data on double click when tableDoubleClickAction is open-data', () => {
    const { api, addTab } = captureEvents('open-data');

    act(() => {
      api.onDoubleClick(null, tableNode);
      api.onDoubleClick(null, viewNode);
      api.onDoubleClick(null, mvNode);
    });

    expect(addTab).toHaveBeenNthCalledWith(1, expect.objectContaining({
      type: 'table',
      tableName: 'orders',
      objectType: 'table',
      initialViewMode: undefined,
    }));
    expect(addTab).toHaveBeenNthCalledWith(2, expect.objectContaining({
      type: 'table',
      tableName: 'v_orders',
      objectType: 'view',
    }));
    expect(addTab).toHaveBeenNthCalledWith(3, expect.objectContaining({
      type: 'table',
      tableName: 'mv_orders',
      objectType: 'materialized-view',
    }));
  });

  it('opens design/definition on double click in left tree when tableDoubleClickAction is open-design', () => {
    const { api, addTab } = captureEvents('open-design');

    act(() => {
      api.onDoubleClick(null, tableNode);
      api.onDoubleClick(null, viewNode);
      api.onDoubleClick(null, mvNode);
    });

    expect(addTab).toHaveBeenNthCalledWith(1, expect.objectContaining({
      type: 'table',
      tableName: 'orders',
      objectType: 'table',
      initialViewMode: 'fields',
      initialViewModeRequestId: expect.any(String),
    }));
    expect(addTab).toHaveBeenNthCalledWith(2, expect.objectContaining({
      type: 'view-def',
      viewName: 'v_orders',
      viewKind: 'view',
    }));
    expect(addTab).toHaveBeenNthCalledWith(3, expect.objectContaining({
      type: 'view-def',
      viewName: 'mv_orders',
      viewKind: 'materialized',
    }));
  });

  it('forces open-data with local scope and syncs selection/access when invoked from context menu', () => {
    const {
      api,
      addTab,
      recordTableAccess,
      setSidebarSelectedKeys,
      setActiveContext,
      publishTitlebarSelectionForNode,
    } = captureEvents('open-design');

    act(() => {
      api.onDoubleClick(null, tableNode, { forceAction: 'open-data' });
      api.onDoubleClick(null, viewNode, { forceAction: 'open-data' });
    });

    expect(recordTableAccess).toHaveBeenCalledWith('conn-1', 'order', 'orders');
    expect(setSidebarSelectedKeys).toHaveBeenCalledWith([tableNode.key]);
    expect(setActiveContext).toHaveBeenCalled();
    expect(publishTitlebarSelectionForNode).toHaveBeenCalledWith(tableNode);
    expect(addTab).toHaveBeenNthCalledWith(1, expect.objectContaining({
      type: 'table',
      tableName: 'orders',
      initialViewMode: 'table',
      initialViewModeScope: 'local',
    }));
    expect(addTab).toHaveBeenNthCalledWith(2, expect.objectContaining({
      type: 'table',
      tableName: 'v_orders',
      objectType: 'view',
    }));
  });

  it('handles F2, Ctrl+D, and Ctrl+C shortcuts while a v2-view context menu is open', () => {
    const onTableAction = vi.fn();
    const onViewAction = vi.fn();
    const onMultiViewAction = vi.fn();
    const onClose = vi.fn();
    const makeEvent = (overrides: Partial<KeyboardEvent>) => ({
      key: '',
      code: '',
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      defaultPrevented: false,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
      ...overrides,
    }) as unknown as KeyboardEvent;

    expect(handleSidebarV2ContextMenuShortcut({
      event: makeEvent({ key: 'F2', code: 'F2' }),
      contextMenu: { kind: 'v2-view', node: viewNode },
      shortcutPlatform: 'windows',
      onTableAction,
      onViewAction,
      onMultiViewAction,
      onClose,
      selectedNodes: [viewNode],
    })).toBe(true);
    expect(onViewAction).toHaveBeenCalledWith(viewNode, 'rename-view');

    expect(handleSidebarV2ContextMenuShortcut({
      event: makeEvent({ key: 'd', code: 'KeyD', ctrlKey: true }),
      contextMenu: { kind: 'v2-view', node: viewNode },
      shortcutPlatform: 'windows',
      onTableAction,
      onViewAction,
      onMultiViewAction,
      onClose,
      selectedNodes: [viewNode],
    })).toBe(true);
    expect(onViewAction).toHaveBeenCalledWith(viewNode, 'edit-view');

    expect(handleSidebarV2ContextMenuShortcut({
      event: makeEvent({ key: 'c', code: 'KeyC', ctrlKey: true }),
      contextMenu: { kind: 'v2-view', node: viewNode },
      shortcutPlatform: 'windows',
      onTableAction,
      onViewAction,
      onMultiViewAction,
      onClose,
      selectedNodes: [viewNode, mvNode],
    })).toBe(true);
    expect(onMultiViewAction).toHaveBeenCalledWith([viewNode, mvNode], 'copy-view-name');
  });
});
