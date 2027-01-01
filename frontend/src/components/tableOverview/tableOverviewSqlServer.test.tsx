/** @vitest-environment jsdom */

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTableStatusSQL, getTableOverviewDisplayName } from './tableOverviewModel';

const mocks = vi.hoisted(() => ({
  dbQuery: vi.fn(),
  dbGetTables: vi.fn(),
  dbRefreshTableStats: vi.fn(),
  dbShowCreateTable: vi.fn(),
  connections: [] as any[],
}));

vi.mock('../../../wailsjs/go/app/App', () => ({
  DBQuery: mocks.dbQuery,
  DBGetTables: mocks.dbGetTables,
  DBRefreshTableStats: mocks.dbRefreshTableStats,
  DBShowCreateTable: mocks.dbShowCreateTable,
}));

vi.mock('../../utils/autoFetchVisibility', () => ({
  useAutoFetchVisibility: () => true,
}));

vi.mock('../sidebar/sidebarTableStatsVersion', () => ({
  ensureTableStatsServerVersion: vi.fn(async () => ''),
}));

vi.mock('../../store', async () => {
  const actual = await vi.importActual<typeof import('../../store')>('../../store');
  return {
    ...actual,
    useStore: (selector: (state: any) => unknown) => selector({
      connections: mocks.connections,
      theme: 'light',
      appearance: { tableDoubleClickAction: 'open-data' },
      addTab: vi.fn(),
      setActiveContext: vi.fn(),
      setAIPanelVisible: vi.fn(),
      addAIContext: vi.fn(),
      pinnedSidebarTables: [],
      setSidebarTablePinned: vi.fn(),
      queryOptions: {},
      setQueryOptions: vi.fn(),
    }),
  };
});

import { useTableOverviewState } from './hooks/useTableOverviewState';

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

describe('SQL Server table overview SQL and metadata lane isolation', () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

  beforeEach(() => {
    mocks.dbQuery.mockReset();
    mocks.dbGetTables.mockReset();
    mocks.dbRefreshTableStats.mockReset();
    mocks.connections = [];
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('uses pre-aggregated sys.partitions, ep.class = 1, timestamps, and schema filter for SQL Server', () => {
    const scopedSql = buildTableStatusSQL('sqlserver', 'LeYanERP', 'dbo', 'sqlserver');
    expect(scopedSql).toContain("ep.class = 1 AND ep.major_id = t.object_id");
    expect(scopedSql).toContain('SELECT object_id, SUM(rows) AS table_rows');
    expect(scopedSql).toContain('GROUP BY object_id');
    expect(scopedSql).not.toContain('GROUP BY s.name, t.name, CONVERT(nvarchar(4000), ep.value)');
    expect(scopedSql).toContain("AND s.name = N'dbo'");
    expect(scopedSql).toContain('t.create_date AS create_time');
    expect(scopedSql).toContain('t.modify_date AS update_time');

    const escapedSql = buildTableStatusSQL('sqlserver', 'LeYanERP', "o'reilly", 'sqlserver');
    expect(escapedSql).toContain("AND s.name = N'o''reilly'");

    const unscopedSql = buildTableStatusSQL('sqlserver', 'LeYanERP', '', 'sqlserver');
    expect(unscopedSql).not.toContain('AND s.name =');
    expect(unscopedSql).toContain('ep.class = 1');

    expect(getTableOverviewDisplayName('sqlserver', 'dbo.Orders', 'dbo')).toBe('Orders');
    expect(getTableOverviewDisplayName('sqlserver', 'dbo.Orders', '')).toBe('dbo.Orders');
  });

  it('routes SQL Server table overview queries through metadataScope lane with schema filter and parses timestamps', async () => {
    mocks.connections = [{
      id: 'sqlserver-erp',
      name: '172.16.5.11',
      config: {
        type: 'sqlserver',
        host: '172.16.5.11',
        port: 1433,
        user: 'sa',
        database: 'LeYanERP',
      },
    }];
    mocks.dbQuery.mockResolvedValue({
      success: true,
      data: [{
        table_name: 'dbo.Orders',
        table_comment: 'Order header',
        table_rows: 1200,
        data_length: null,
        index_length: null,
        create_time: '2026-01-01 00:00:00',
        update_time: '2026-12-01 08:30:00',
      }],
    });

    let state!: ReturnType<typeof useTableOverviewState>;
    const Probe = () => {
      state = useTableOverviewState({
        tab: {
          id: 'table-overview-sqlserver-erp-LeYanERP-dbo',
          title: 'Table Overview - LeYanERP (dbo)',
          type: 'table-overview',
          connectionId: 'sqlserver-erp',
          dbName: 'LeYanERP',
          schemaName: 'dbo',
        } as any,
      });
      return null;
    };

    const container = document.createElement('div');
    const root = createRoot(container);
    act(() => root.render(<Probe />));
    await flush();

    expect(mocks.dbQuery).toHaveBeenCalledTimes(1);
    const [rpcConfig, dbName, sql] = mocks.dbQuery.mock.calls[0];
    expect(rpcConfig.id).toBe('sqlserver-erp');
    expect(rpcConfig.metadataScope).toEqual({});
    expect(dbName).toBe('LeYanERP');
    expect(sql).toContain("AND s.name = N'dbo'");
    expect(sql).toContain('ep.class = 1');
    expect(state.overviewSchemaName).toBe('dbo');
    expect(state.tables).toHaveLength(1);
    expect(state.tables[0]).toMatchObject({
      name: 'dbo.Orders',
      rows: 1200,
      createTime: '2026-01-01 00:00:00',
      updateTime: '2026-12-01 08:30:00',
    });

    act(() => root.unmount());
  });

  it('pushes schema visibility include and exclude scope for database-level SQL Server overview', async () => {
    mocks.connections = [{
      id: 'sqlserver-scoped',
      name: 'SQLServer Scoped',
      config: {
        type: 'sqlserver',
        host: '172.16.5.11',
        port: 1433,
        user: 'sa',
        database: 'LeYanERP',
      },
      schemaVisibilityByDatabase: {
        LeYanERP: { mode: 'include', schemas: ['dbo', 'sales'] },
      },
    }];
    mocks.dbQuery.mockResolvedValue({ success: true, data: [] });

    const Probe = () => {
      useTableOverviewState({
        tab: {
          id: 'table-overview-sqlserver-scoped-LeYanERP',
          title: 'Table Overview - LeYanERP',
          type: 'table-overview',
          connectionId: 'sqlserver-scoped',
          dbName: 'LeYanERP',
        } as any,
      });
      return null;
    };

    const container = document.createElement('div');
    const root = createRoot(container);
    act(() => root.render(<Probe />));
    await flush();

    expect(mocks.dbQuery).toHaveBeenCalledTimes(1);
    const [includeRpcConfig, includeDbName, includeSql] = mocks.dbQuery.mock.calls[0];
    expect(includeDbName).toBe('LeYanERP');
    expect(includeRpcConfig.metadataScope?.schemas).toEqual({
      mode: 'include',
      names: ['dbo', 'sales'],
      caseSensitive: false,
    });
    expect(includeSql).toMatch(/LOWER\(s\.name\)\s+IN\s*\(N'dbo',\s*N'sales'\)/i);

    act(() => root.unmount());

    mocks.dbQuery.mockReset();
    mocks.dbQuery.mockResolvedValue({ success: true, data: [] });
    mocks.connections = [{
      id: 'sqlserver-excluded',
      name: 'SQLServer Excluded',
      config: {
        type: 'sqlserver',
        host: '172.16.5.11',
        port: 1433,
        user: 'sa',
        database: 'LeYanERP',
      },
      schemaVisibilityByDatabase: {
        LeYanERP: { mode: 'exclude', schemas: ['archive'] },
      },
    }];

    const ExcludeProbe = () => {
      useTableOverviewState({
        tab: {
          id: 'table-overview-sqlserver-excluded-LeYanERP',
          title: 'Table Overview - LeYanERP',
          type: 'table-overview',
          connectionId: 'sqlserver-excluded',
          dbName: 'LeYanERP',
        } as any,
      });
      return null;
    };

    const excludeRoot = createRoot(container);
    act(() => excludeRoot.render(<ExcludeProbe />));
    await flush();

    expect(mocks.dbQuery).toHaveBeenCalledTimes(1);
    const [excludeRpcConfig, , excludeSql] = mocks.dbQuery.mock.calls[0];
    expect(excludeRpcConfig.metadataScope?.schemas).toEqual({
      mode: 'exclude',
      names: ['archive'],
      caseSensitive: false,
    });
    expect(excludeSql).toMatch(/LOWER\(s\.name\)\s+NOT\s+IN\s*\(N'archive'\)/i);

    act(() => excludeRoot.unmount());
  });

  it('isolates MySQL table overview and innodb_table_stats enrichment on metadataScope lane', async () => {
    mocks.connections = [{
      id: 'mysql-1',
      name: 'MySQL',
      config: {
        type: 'mysql',
        host: '127.0.0.1',
        port: 3306,
        user: 'root',
        database: 'shop',
      },
    }];
    mocks.dbQuery
      .mockResolvedValueOnce({
        success: true,
        data: [{ TABLE_NAME: 'orders', TABLE_ROWS: 10, UPDATE_TIME: null }],
      })
      .mockResolvedValueOnce({
        success: true,
        data: [{ table_name: 'orders', update_time: '2026-12-20 12:00:00' }],
      });

    const Probe = () => {
      useTableOverviewState({
        tab: {
          id: 'table-overview-mysql-1-shop',
          title: 'Table Overview - shop',
          type: 'table-overview',
          connectionId: 'mysql-1',
          dbName: 'shop',
        } as any,
      });
      return null;
    };

    const container = document.createElement('div');
    const root = createRoot(container);
    act(() => root.render(<Probe />));
    await flush();

    expect(mocks.dbQuery).toHaveBeenCalledTimes(2);
    expect(mocks.dbQuery.mock.calls[0][0].metadataScope).toEqual({});
    expect(mocks.dbQuery.mock.calls[1][0].metadataScope).toEqual({});

    act(() => root.unmount());
  });
});
