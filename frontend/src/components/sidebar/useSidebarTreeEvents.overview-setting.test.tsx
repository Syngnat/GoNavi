/** @vitest-environment jsdom */

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { t } from '../../i18n';
import { V2TableGroupContextMenuView } from '../V2TableContextMenu';
import {
  buildEventsGroupMenuItems,
  buildRoutinesGroupMenuItems,
  buildTablesGroupMenuItems,
  buildViewsGroupMenuItems,
} from './sidebarNodeMenuObjectGroups';
import { useSidebarTreeEvents } from './useSidebarTreeEvents';
import { useSidebarV2ActionHandlers } from './useSidebarV2ActionHandlers';

const storeMockState = vi.hoisted(() => ({
  appearance: {
    uiLayoutMode: 'classic' as 'classic' | 'navicat',
    sidebarAutoOpenObjectOverview: false,
  },
}));

vi.mock('../../store', () => ({
  useStore: (selector: (state: any) => unknown) => selector({
    appearance: storeMockState.appearance,
  }),
  updateSidebarDatabasePinKeys: vi.fn((keys: string[]) => keys),
}));

const makeGroupNode = (groupKey: 'tables' | 'views' | 'routines' | 'events') => ({
  key: `conn-1-LeYanERP-dbo-${groupKey}`,
  title: groupKey,
  type: 'object-group',
  dataRef: {
    id: 'conn-1',
    dbName: 'LeYanERP',
    schemaName: 'dbo',
    groupKey,
    config: { type: 'sqlserver' },
  },
});

const databaseNode = {
  key: 'conn-1-LeYanERP',
  title: 'LeYanERP',
  type: 'database',
  dataRef: { id: 'conn-1', dbName: 'LeYanERP', config: { type: 'sqlserver' } },
};

const schemaNode = {
  key: 'conn-1-LeYanERP-schema-dbo',
  title: 'dbo',
  type: 'object-group',
  dataRef: { id: 'conn-1', dbName: 'LeYanERP', schemaName: 'dbo', groupKey: 'schema', config: { type: 'sqlserver' } },
};

const captureTreeEvents = () => {
  let api: ReturnType<typeof useSidebarTreeEvents> | null = null;
  const addTab = vi.fn();
  const setActiveContext = vi.fn();
  const setExpandedKeys = vi.fn();
  const noop = vi.fn();
  const clickTimerRef = { current: null as ReturnType<typeof setTimeout> | null };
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
      setSidebarSelectedKeys: noop,
      selectedNodesRef: { current: [] },
      publishTitlebarSelection: noop,
      connectionIds: ['conn-1'],
      publishTitlebarSelectionForNode: noop,
      setActiveContext,
      clickTimerRef,
      sidebarTreeDragNodeRef: { current: null },
      setExpandedKeys,
      setAutoExpandParent: noop,
      clearTreeNodeChildrenByKeys: noop,
      recordTableAccess: noop,
      tableDoubleClickAction: 'open-data',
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
    setActiveContext,
    setExpandedKeys,
  };
};

describe('sidebar auto-open object overview preference and context menus', () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

  beforeEach(() => {
    vi.useFakeTimers();
    storeMockState.appearance.uiLayoutMode = 'classic';
    storeMockState.appearance.sidebarAutoOpenObjectOverview = false;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not auto-open overview on group single-click when setting is off (default)', () => {
    const { api, addTab, setActiveContext } = captureTreeEvents();

    for (const kind of ['tables', 'views', 'routines', 'events'] as const) {
      const node = makeGroupNode(kind);
      act(() => {
        api.onSelect([node.key], { node, selectedNodes: [node], selected: true });
      });
    }
    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(addTab).not.toHaveBeenCalled();
    expect(setActiveContext).toHaveBeenLastCalledWith({
      connectionId: 'conn-1',
      dbName: 'LeYanERP',
      schemaName: 'dbo',
    });
  });

  it('does not auto-open table overview on Navicat database/schema double-click when setting is off', () => {
    storeMockState.appearance.uiLayoutMode = 'navicat';
    storeMockState.appearance.sidebarAutoOpenObjectOverview = false;
    const { api, addTab, setExpandedKeys } = captureTreeEvents();

    act(() => {
      api.onDoubleClick(null, databaseNode);
      api.onDoubleClick(null, schemaNode);
    });

    expect(addTab).not.toHaveBeenCalled();
    expect(setExpandedKeys).toHaveBeenCalledTimes(2);
  });

  it('auto-opens overview on group single-click and Navicat double-click when setting is enabled', () => {
    storeMockState.appearance.uiLayoutMode = 'navicat';
    storeMockState.appearance.sidebarAutoOpenObjectOverview = true;
    const { api, addTab } = captureTreeEvents();

    for (const kind of ['tables', 'views', 'routines', 'events'] as const) {
      const node = makeGroupNode(kind);
      act(() => {
        api.onSelect([node.key], { node, selectedNodes: [node], selected: true });
        vi.advanceTimersByTime(300);
      });
    }

    expect(addTab).toHaveBeenNthCalledWith(1, expect.objectContaining({
      type: 'table-overview',
      connectionId: 'conn-1',
      dbName: 'LeYanERP',
      schemaName: 'dbo',
    }));
    expect(addTab).toHaveBeenNthCalledWith(2, expect.objectContaining({
      type: 'object-overview',
      overviewKind: 'views',
      schemaName: 'dbo',
    }));
    expect(addTab).toHaveBeenNthCalledWith(3, expect.objectContaining({
      type: 'object-overview',
      overviewKind: 'routines',
      schemaName: 'dbo',
    }));
    expect(addTab).toHaveBeenNthCalledWith(4, expect.objectContaining({
      type: 'object-overview',
      overviewKind: 'events',
      schemaName: 'dbo',
    }));

    addTab.mockClear();
    act(() => {
      api.onDoubleClick(null, databaseNode);
      api.onDoubleClick(null, schemaNode);
    });
    expect(addTab).toHaveBeenCalledTimes(2);
    expect(addTab).toHaveBeenNthCalledWith(1, expect.objectContaining({
      type: 'table-overview',
      dbName: 'LeYanERP',
    }));
    expect(addTab).toHaveBeenNthCalledWith(2, expect.objectContaining({
      type: 'table-overview',
      dbName: 'LeYanERP',
      schemaName: 'dbo',
    }));
  });

  it('cancels pending group single-click overview open on double-click when setting is enabled', () => {
    storeMockState.appearance.sidebarAutoOpenObjectOverview = true;
    const { api, addTab, setExpandedKeys } = captureTreeEvents();
    const tablesNode = makeGroupNode('tables');

    act(() => {
      api.onSelect([tablesNode.key], { node: tablesNode, selectedNodes: [tablesNode], selected: true });
      vi.advanceTimersByTime(100);
      api.onDoubleClick(null, tablesNode);
      vi.advanceTimersByTime(300);
    });

    expect(addTab).not.toHaveBeenCalled();
    expect(setExpandedKeys).toHaveBeenCalledTimes(1);
  });

  it('provides open-overview action in V2 table group context menu and all 4 object group menus', () => {
    const markup = renderToStaticMarkup(
      <V2TableGroupContextMenuView dbName="LeYanERP" count={6122} currentSort="name" />,
    );
    expect(markup).toContain(t('sidebar.menu.open_table_overview'));

    const addTab = vi.fn();
    let handlers!: ReturnType<typeof useSidebarV2ActionHandlers>;
    const Probe = () => {
      handlers = useSidebarV2ActionHandlers({
        connections: [{ id: 'conn-1', name: 'ERP', config: { type: 'sqlserver' } } as any],
        connectionTags: [],
        pinnedSidebarTables: [],
        pinnedSidebarDatabases: [],
        loadingNodesRef: { current: new Set() },
        treeDataRef: { current: [] },
        refreshConnectionResources: vi.fn(),
        invalidateConnectionLoads: vi.fn(),
        findTreeNodeByKeyRef: { current: () => null },
        refreshV2TableContextMenuStatsRef: { current: vi.fn() },
        setConnectionStates: vi.fn(),
        setExpandedKeys: vi.fn(),
        setLoadedKeys: vi.fn(),
        setTargetConnection: vi.fn(),
        setIsCreateDbModalOpen: vi.fn(),
        setRenameDbTarget: vi.fn(),
        setIsRenameDbModalOpen: vi.fn(),
        setRenameTableTarget: vi.fn(),
        setIsRenameTableModalOpen: vi.fn(),
        setRenameViewTarget: vi.fn(),
        setIsCreateTagModalOpen: vi.fn(),
        renameDbForm: {} as any,
        renameTableForm: {} as any,
        createTagForm: {} as any,
        addTab,
        closeTabsByDatabase: vi.fn(),
        closeTabsByConnection: vi.fn(),
        removeConnection: vi.fn(),
        removeConnectionTag: vi.fn(),
        moveConnectionToTag: vi.fn(),
        setSidebarTablePinned: vi.fn(),
        setSidebarDatabasePinned: vi.fn(),
        setTableSortPreference: vi.fn(),
        replaceTreeNodeChildren: vi.fn(),
        loadDatabases: vi.fn(),
        loadTables: vi.fn(),
        getDatabaseNodeRef: vi.fn(),
        extractObjectName: (v: string) => v,
        openDesign: vi.fn(),
        openNewTableDesign: vi.fn(),
        onDoubleClick: vi.fn(),
        openMessageQueueWorkbench: vi.fn(),
        openMessagePublishModal: vi.fn(),
        openTableDdlInDesigner: vi.fn(),
        openTableInERView: vi.fn(),
        handleCopyTableName: vi.fn(),
        handleCopyTable: vi.fn(),
        handleCopyDatabaseName: vi.fn(),
        handleCopyDatabase: vi.fn(),
        handleCopyStructure: vi.fn(),
        handleCopyTableAsInsert: vi.fn(),
        openCreateStarRocksRollup: vi.fn(),
        handleExport: vi.fn(),
        openExportDialog: vi.fn(),
        injectTablePromptToAI: vi.fn(),
        handleTableDataDangerAction: vi.fn(),
        handleDeleteTable: vi.fn(),
        openCreateSchemaModal: vi.fn(),
        openCreateStarRocksMaterializedView: vi.fn(),
        openCreateStarRocksExternalCatalog: vi.fn(),
        handleExportDatabaseSQL: vi.fn(),
        openBatchTableWorkbench: vi.fn(),
        openBatchDatabaseWorkbench: vi.fn(),
        openBatchConnectionWorkbench: vi.fn(),
        handleRunSQLFile: vi.fn(),
        handleDeleteDatabase: vi.fn(),
        openConnectionVisibilitySettings: vi.fn(),
        handleDuplicateConnection: vi.fn(),
        buildConnectionRootQueryTabTitle: () => 'SQL',
        buildConnectionRootRedisCommandTabTitle: () => 'Redis',
        buildConnectionRootRedisMonitorTabTitle: () => 'Monitor',
      });
      return null;
    };
    const container = document.createElement('div');
    const root = createRoot(container);
    act(() => root.render(<Probe />));
    act(() => {
      handlers.handleV2TableGroupContextMenuAction(makeGroupNode('tables'), 'open-overview');
    });
    act(() => root.unmount());

    expect(addTab).toHaveBeenCalledWith(expect.objectContaining({
      type: 'table-overview',
      connectionId: 'conn-1',
      dbName: 'LeYanERP',
      schemaName: 'dbo',
    }));

    const menuAddTab = vi.fn();
    const sharedContext = {
      addTab: menuAddTab,
      tableSortPreference: {},
      isStructureOnlyDbType: () => false,
      openNewTableDesign: vi.fn(),
      loadTables: vi.fn(),
      handleTableGroupSortAction: vi.fn(),
      openCreateView: vi.fn(),
      getMetadataDialect: () => 'sqlserver',
      openCreateRoutine: vi.fn(),
    } as any;

    const groupCases = [
      { items: buildTablesGroupMenuItems({ node: makeGroupNode('tables'), context: sharedContext }), key: 'open-tables-overview', expected: { type: 'table-overview', schemaName: 'dbo' } },
      { items: buildViewsGroupMenuItems({ node: makeGroupNode('views'), context: sharedContext }), key: 'open-views-overview', expected: { type: 'object-overview', overviewKind: 'views', schemaName: 'dbo' } },
      { items: buildRoutinesGroupMenuItems({ node: makeGroupNode('routines'), context: sharedContext }), key: 'open-routines-overview', expected: { type: 'object-overview', overviewKind: 'routines', schemaName: 'dbo' } },
      { items: buildEventsGroupMenuItems({ node: makeGroupNode('events'), context: sharedContext }), key: 'open-events-overview', expected: { type: 'object-overview', overviewKind: 'events', schemaName: 'dbo' } },
    ];

    groupCases.forEach(({ items, key, expected }) => {
      menuAddTab.mockClear();
      const target = (items || []).find((item: any) => item?.key === key) as any;
      expect(target).toBeDefined();
      target.onClick();
      expect(menuAddTab).toHaveBeenCalledWith(expect.objectContaining(expected));
    });
  });
});
