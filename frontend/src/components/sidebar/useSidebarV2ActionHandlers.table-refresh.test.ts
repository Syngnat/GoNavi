/** @vitest-environment jsdom */
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedConnection } from '../../types';
import { buildTablesGroupMenuItems } from './sidebarNodeMenuObjectGroups';
import { sidebarSchemaNodeKey } from './sidebarSchemaLoading';
import { useSidebarTreeLoaders } from './useSidebarTreeLoaders';
import { useSidebarV2ActionHandlers } from './useSidebarV2ActionHandlers';

const mocks = vi.hoisted(() => ({
  dbGetTables: vi.fn(),
  dbGetDatabases: vi.fn(),
  dbQuery: vi.fn(),
  dbRefreshTableStats: vi.fn(),
  state: {
    connections: [] as SavedConnection[],
    tableSortPreference: {},
    tableAccessCount: {},
    pinnedSidebarTables: [],
    pinnedSidebarDatabases: [],
  },
}));

vi.mock('../../../wailsjs/go/app/App', () => ({
  DBGetTables: mocks.dbGetTables,
  DBGetDatabases: mocks.dbGetDatabases,
  DBQuery: mocks.dbQuery,
  DBRefreshTableStats: mocks.dbRefreshTableStats,
  DBQueryApplicationWithCancel: vi.fn(),
  CancelQuery: vi.fn().mockResolvedValue({ success: true }),
  GetDriverStatusList: vi.fn(),
  JVMProbeCapabilities: vi.fn(),
}));

vi.mock('antd', async () => {
  const actual = await vi.importActual<typeof import('antd')>('antd');
  return {
    ...actual,
    message: { error: vi.fn(), warning: vi.fn(), info: vi.fn(), success: vi.fn() },
  };
});

vi.mock('../../store', async () => ({
  ...(await vi.importActual<typeof import('../../store')>('../../store')),
  useStore: Object.assign(vi.fn(), { getState: () => mocks.state }),
}));

describe('sidebar table group refresh', () => {
  let renderer: ReactTestRenderer | null = null;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.dbQuery.mockResolvedValue({ success: true, data: [] });
    mocks.dbRefreshTableStats.mockResolvedValue({ success: false });
  });

  afterEach(() => {
    if (renderer) {
      act(() => renderer?.unmount());
      renderer = null;
    }
  });

  it('passes ensureFresh when refreshing a MySQL tables folder from the V2 context menu', () => {
    const loadTables = vi.fn(async (_node: any, _options?: any) => undefined);
    let handlers!: ReturnType<typeof useSidebarV2ActionHandlers>;
    const Harness = () => {
      handlers = useSidebarV2ActionHandlers({
        connections: [],
        connectionTags: [],
        pinnedSidebarTables: [],
        pinnedSidebarDatabases: [],
        loadingNodesRef: { current: new Set() },
        treeDataRef: { current: [] },
        findTreeNodeByKeyRef: { current: () => null },
        refreshV2TableContextMenuStatsRef: { current: () => undefined },
        loadTables,
      } as any);
      return null;
    };

    act(() => {
      renderer = create(React.createElement(Harness));
    });

    const tablesFolderNode = {
      key: 'mysql-1-business_travel-tables',
      title: '表',
      type: 'object-group',
      dataRef: {
        id: 'mysql-1',
        name: 'MySQL',
        dbName: 'business_travel',
        groupKey: 'tables',
        config: { type: 'mysql', host: '127.0.0.1', port: 3306, user: 'root' },
      },
    };

    handlers.handleV2TableGroupContextMenuAction(tablesFolderNode, 'refresh');

    expect(loadTables).toHaveBeenCalledTimes(1);
    const [targetNode, options] = loadTables.mock.calls[0];
    expect(targetNode.key).toBe('mysql-1-business_travel');
    expect(targetNode.dataRef.groupKey).toBeUndefined();
    expect(options).toEqual({ ensureFresh: true });
  });

  it('refreshes only the enclosing schema with ensureFresh for schema-lazy tables folders in V2 menu', () => {
    const loadTables = vi.fn(async (_node: any, _options?: any) => undefined);
    let handlers!: ReturnType<typeof useSidebarV2ActionHandlers>;
    const Harness = () => {
      handlers = useSidebarV2ActionHandlers({
        connections: [],
        connectionTags: [],
        pinnedSidebarTables: [],
        pinnedSidebarDatabases: [],
        loadingNodesRef: { current: new Set() },
        treeDataRef: { current: [] },
        findTreeNodeByKeyRef: { current: () => null },
        refreshV2TableContextMenuStatsRef: { current: () => undefined },
        loadTables,
      } as any);
      return null;
    };

    act(() => {
      renderer = create(React.createElement(Harness));
    });

    const schemaKey = sidebarSchemaNodeKey('pg-1-app', 'public');
    const tablesFolderNode = {
      key: `${schemaKey}-tables`,
      title: '表',
      type: 'object-group',
      dataRef: {
        id: 'pg-1',
        name: 'PG',
        dbName: 'app',
        schemaName: 'public',
        schemaLazy: true,
        groupKey: 'tables',
        config: { type: 'postgres', host: '127.0.0.1', port: 5432, user: 'postgres' },
      },
    };

    handlers.handleV2TableGroupContextMenuAction(tablesFolderNode, 'refresh');

    expect(loadTables).toHaveBeenCalledTimes(1);
    const [targetNode, options] = loadTables.mock.calls[0];
    expect(targetNode.key).toBe(schemaKey);
    expect(targetNode.dataRef.groupKey).toBe('schema');
    expect(options).toEqual({ ensureFresh: true });
  });

  it('passes ensureFresh from the legacy tables group menu refresh item', () => {
    const loadTables = vi.fn(async (_node: any, _options?: any) => undefined);
    const items = buildTablesGroupMenuItems({
      node: {
        key: 'mysql-1-business_travel-tables',
        dataRef: {
          id: 'mysql-1',
          dbName: 'business_travel',
          groupKey: 'tables',
          config: { type: 'mysql' },
        },
      },
      context: {
        tableSortPreference: {},
        isStructureOnlyDbType: () => false,
        openNewTableDesign: vi.fn(),
        loadTables,
        handleTableGroupSortAction: vi.fn(),
      } as any,
    });
    const refreshItem = (items || []).find((item: any) => item?.key === 'refresh-tables') as any;
    expect(refreshItem).toBeDefined();
    refreshItem.onClick();

    expect(loadTables).toHaveBeenCalledTimes(1);
    expect(loadTables.mock.calls[0][1]).toEqual({ ensureFresh: true });
  });

  it('propagates metadataScope.forceRefresh to DBGetTables on ensureFresh for MySQL and schema-lazy PG', async () => {
    const mysqlConn = {
      id: 'mysql-1',
      name: 'MySQL',
      config: { type: 'mysql', host: '127.0.0.1', port: 3306, user: 'root', database: 'business_travel' },
    } as SavedConnection;
    const pgConn = {
      id: 'pg-1',
      name: 'PG',
      config: { type: 'postgres', host: '127.0.0.1', port: 5432, user: 'postgres', database: 'app' },
    } as SavedConnection;
    mocks.state.connections = [mysqlConn, pgConn];

    const pgSchemaKey = sidebarSchemaNodeKey('pg-1-app', 'public');
    const tree: any[] = [
      { key: 'mysql-1-business_travel', type: 'database', dataRef: { ...mysqlConn, dbName: 'business_travel' } },
      {
        key: 'pg-1-app',
        type: 'database',
        dataRef: { ...pgConn, dbName: 'app' },
        children: [{
          key: pgSchemaKey,
          type: 'object-group',
          dataRef: { ...pgConn, dbName: 'app', schemaName: 'public', groupKey: 'schema', schemaLazy: true },
        }],
      },
    ];
    mocks.dbGetTables.mockResolvedValue({ success: true, data: [{ Table: 'app_information' }] });

    let loaders!: ReturnType<typeof useSidebarTreeLoaders>;
    const Harness = () => {
      loaders = useSidebarTreeLoaders({
        savedQueries: [],
        tableSortPreference: {},
        tableAccessCount: {},
        pinnedSidebarTables: [],
        pinnedSidebarDatabases: [],
        loadingNodesRef: { current: new Set<string>() },
        setConnectionStates: vi.fn(),
        setLoadedKeys: vi.fn(),
        replaceTreeNodeChildren: (_key, children) => children || [],
        buildRuntimeConfig: (conn) => conn.config,
        buildJVMRuntimeConfig: (conn) => conn.config,
        buildJVMDiagnosticTreeNodes: () => [],
        resolveSavedQueryDisplayName: (name) => String(name || ''),
        getTree: () => tree,
      });
      return null;
    };

    act(() => {
      renderer = create(React.createElement(Harness));
    });

    // Normal initial MySQL load should not bypass backend cache.
    await act(async () => {
      await loaders.loadTables(tree[0]);
    });
    expect(mocks.dbGetTables.mock.calls[0][0]?.metadataScope?.forceRefresh).toBeFalsy();

    // Explicit ensureFresh MySQL refresh must request forceRefresh from backend DBGetTables.
    mocks.dbGetTables.mockClear();
    await act(async () => {
      await loaders.loadTables(tree[0], { ensureFresh: true });
    });
    expect(mocks.dbGetTables.mock.calls[0][0]?.metadataScope?.forceRefresh).toBe(true);

    // Explicit ensureFresh schema-lazy PG refresh must also request forceRefresh while keeping schemas scope.
    mocks.dbGetTables.mockClear();
    await act(async () => {
      await loaders.loadTables(tree[1].children[0], { ensureFresh: true });
    });
    expect(mocks.dbGetTables.mock.calls[0][0]?.metadataScope).toEqual(expect.objectContaining({
      forceRefresh: true,
      schemas: expect.objectContaining({ mode: 'include', names: ['public'] }),
    }));
  });
});
