// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedConnection } from '../../types';

const mocks = vi.hoisted(() => ({
  connections: [] as SavedConnection[],
  loadViews: vi.fn(),
  loadFunctions: vi.fn(),
  loadDatabaseEvents: vi.fn(),
}));

vi.mock('../../store', () => ({
  useStore: (selector: (state: Record<string, unknown>) => unknown) => selector({
    connections: mocks.connections,
    appearance: { tableDoubleClickAction: 'open-data' },
    addTab: vi.fn(),
    setActiveContext: vi.fn(),
  }),
}));

vi.mock('../../utils/autoFetchVisibility', () => ({
  useAutoFetchVisibility: () => true,
}));

vi.mock('../sidebar/sidebarMetadataObjectLoaders', () => ({
  loadViews: mocks.loadViews,
}));

vi.mock('../sidebar/sidebarMetadataRoutineLoaders', () => ({
  loadFunctions: mocks.loadFunctions,
  loadDatabaseEvents: mocks.loadDatabaseEvents,
}));

import { useObjectOverviewState } from './hooks/useObjectOverviewState';

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

describe('useObjectOverviewState schema scoping', () => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  beforeEach(() => {
    mocks.connections = [];
    mocks.loadViews.mockReset();
    mocks.loadFunctions.mockReset();
    mocks.loadDatabaseEvents.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('scopes loadViews to tab.schemaName and filters cross-schema rows case-sensitively on PostgreSQL', async () => {
    mocks.connections = [{
      id: 'pg-1',
      name: 'PG',
      config: { type: 'postgres', host: '127.0.0.1', port: 5432, database: 'app' },
    } as SavedConnection];
    mocks.loadViews.mockResolvedValue({
      supported: true,
      views: [
        { schemaName: 'sales', viewName: 'sales.v_orders' },
        { schemaName: 'Sales', viewName: 'Sales.v_upper' },
        { schemaName: 'public', viewName: 'public.v_users' },
      ],
    });

    let state!: ReturnType<typeof useObjectOverviewState>;
    const Probe = () => {
      state = useObjectOverviewState({
        tab: {
          id: 'object-overview-pg-1-app-sales-views',
          title: 'Views - sales',
          type: 'object-overview',
          overviewKind: 'views',
          connectionId: 'pg-1',
          dbName: 'app',
          schemaName: 'sales',
        },
      });
      return null;
    };

    const container = document.createElement('div');
    const root = createRoot(container);
    act(() => root.render(<Probe />));
    await flush();

    expect(mocks.loadViews).toHaveBeenCalledTimes(1);
    const [calledConn, calledDb] = mocks.loadViews.mock.calls[0];
    expect(calledDb).toBe('app');
    expect(calledConn.schemaVisibilityByDatabase?.app).toEqual({
      mode: 'include',
      schemas: ['sales'],
    });
    expect(state.rows.map((row) => row.name)).toEqual(['sales.v_orders']);

    act(() => root.unmount());
  });

  it('scopes loadFunctions to tab.schemaName and filters other schemas case-insensitively on SQL Server', async () => {
    mocks.connections = [{
      id: 'mssql-1',
      name: 'SQLServer',
      config: { type: 'sqlserver', host: '127.0.0.1', port: 1433, database: 'LeYanERP' },
    } as SavedConnection];
    mocks.loadFunctions.mockResolvedValue({
      supported: true,
      routines: [
        { displayName: 'DBO.sp_calc [P]', routineName: 'DBO.sp_calc', routineType: 'PROCEDURE' },
        { displayName: 'audit.sp_log [P]', routineName: 'audit.sp_log', routineType: 'PROCEDURE' },
      ],
    });

    let state!: ReturnType<typeof useObjectOverviewState>;
    const Probe = () => {
      state = useObjectOverviewState({
        tab: {
          id: 'object-overview-mssql-1-LeYanERP-dbo-routines',
          title: 'Routines - dbo',
          type: 'object-overview',
          overviewKind: 'routines',
          connectionId: 'mssql-1',
          dbName: 'LeYanERP',
          schemaName: 'dbo',
        },
      });
      return null;
    };

    const container = document.createElement('div');
    const root = createRoot(container);
    act(() => root.render(<Probe />));
    await flush();

    expect(mocks.loadFunctions).toHaveBeenCalledTimes(1);
    const [calledConn, calledDb] = mocks.loadFunctions.mock.calls[0];
    expect(calledDb).toBe('LeYanERP');
    expect(calledConn.schemaVisibilityByDatabase?.LeYanERP).toEqual({
      mode: 'include',
      schemas: ['dbo'],
    });
    expect(state.rows.map((row) => row.name)).toEqual(['DBO.sp_calc']);

    act(() => root.unmount());
  });

  it('scopes loadDatabaseEvents to tab.schemaName and keeps all rows when schemaName is omitted', async () => {
    mocks.connections = [{
      id: 'mysql-1',
      name: 'MySQL',
      config: { type: 'mysql', host: '127.0.0.1', port: 3306, database: 'shop' },
    } as SavedConnection];
    mocks.loadDatabaseEvents.mockResolvedValue({
      supported: true,
      events: [
        { displayName: 'ev_cleanup', eventName: 'ev_cleanup', schemaName: 'shop', eventType: 'RECURRING', status: 'ENABLED' },
        { displayName: 'ev_other', eventName: 'ev_other', schemaName: 'other_db', eventType: 'RECURRING', status: 'ENABLED' },
      ],
    });

    let scopedState!: ReturnType<typeof useObjectOverviewState>;
    const ScopedProbe = () => {
      scopedState = useObjectOverviewState({
        tab: {
          id: 'object-overview-mysql-1-shop-events',
          title: 'Events - shop',
          type: 'object-overview',
          overviewKind: 'events',
          connectionId: 'mysql-1',
          dbName: 'shop',
          schemaName: 'shop',
        },
      });
      return null;
    };

    const container = document.createElement('div');
    const root = createRoot(container);
    act(() => root.render(<ScopedProbe />));
    await flush();

    expect(scopedState.rows.map((row) => row.name)).toEqual(['ev_cleanup']);

    let unscopedState!: ReturnType<typeof useObjectOverviewState>;
    const UnscopedProbe = () => {
      unscopedState = useObjectOverviewState({
        tab: {
          id: 'object-overview-mysql-1-all-events',
          title: 'Events',
          type: 'object-overview',
          overviewKind: 'events',
          connectionId: 'mysql-1',
          dbName: 'shop',
        },
      });
      return null;
    };
    act(() => root.render(<UnscopedProbe />));
    await flush();

    expect(unscopedState.rows.map((row) => row.name)).toEqual(['ev_cleanup', 'ev_other']);

    act(() => root.unmount());
  });
});
