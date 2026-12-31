import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConnectionConfig } from '../../../types';
import {
  invalidateColumnDatabaseValueCountsCache,
  useColumnDatabaseValueCountsLoader,
  type UseColumnDatabaseValueCountsLoaderInput,
} from './useColumnDatabaseValueCountsLoader';
import type { DatabaseColumnValueCountsProvider } from './columnValueCountsTypes';

const {
  dbQueryWithCancelMock,
  cancelQueryMock,
  addSqlLogMock,
} = vi.hoisted(() => ({
  dbQueryWithCancelMock: vi.fn(),
  cancelQueryMock: vi.fn().mockResolvedValue({ success: true }),
  addSqlLogMock: vi.fn(),
}));

vi.mock('../../../../wailsjs/go/app/App', () => ({
  DBQueryApplicationWithCancel: dbQueryWithCancelMock,
  CancelQuery: cancelQueryMock,
}));

vi.mock('../../../store', () => ({
  useStore: {
    getState: () => ({
      addSqlLog: addSqlLogMock,
    }),
  },
}));

const makeConnConfig = (overrides: Partial<ConnectionConfig> = {}): ConnectionConfig => ({
  type: 'oracle',
  host: '127.0.0.1',
  port: 1521,
  user: 'app',
  password: '',
  database: 'orcl',
  queryTimeout: 120,
  ...overrides,
});

const mountLoader = (overrides: Partial<UseColumnDatabaseValueCountsLoaderInput> = {}) => {
  let api!: ReturnType<typeof useColumnDatabaseValueCountsLoader>;
  const props: UseColumnDatabaseValueCountsLoaderInput = {
    exportScope: 'table',
    currentConnConfig: makeConnConfig(),
    connectionId: 'conn-1',
    dbName: 'APP',
    tableName: 'ORDERS',
    dbType: 'oracle',
    appliedFilterConditions: [],
    quickWhereCondition: '',
    getColumnFilterType: () => 'VARCHAR2(14)',
    ...overrides,
  };
  const Harness: React.FC<{ input: UseColumnDatabaseValueCountsLoaderInput }> = ({ input }) => {
    api = useColumnDatabaseValueCountsLoader(input);
    return null;
  };
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<Harness input={props} />);
  });
  return {
    getApi: () => api,
    update: (next: Partial<UseColumnDatabaseValueCountsLoaderInput>) => {
      act(() => {
        tree.update(<Harness input={{ ...props, ...next }} />);
      });
    },
    unmount: () => {
      act(() => tree.unmount());
    },
  };
};

beforeEach(() => {
  vi.clearAllMocks();
  invalidateColumnDatabaseValueCountsCache();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useColumnDatabaseValueCountsLoader', () => {
  it('disables database counts for queryResult scope or non-SQL sources', () => {
    const queryResultLoader = mountLoader({ exportScope: 'queryResult' });
    expect(queryResultLoader.getApi().supportsDatabaseValueCounts).toBe(false);
    expect(queryResultLoader.getApi().getColumnDatabaseValueCountsProvider('STATUS')).toBeNull();
    queryResultLoader.unmount();

    const mongoLoader = mountLoader({
      dbType: 'mongodb',
      currentConnConfig: makeConnConfig({ type: 'mongodb' }),
    });
    expect(mongoLoader.getApi().supportsDatabaseValueCounts).toBe(false);
    mongoLoader.unmount();
  });

  it('clamps queryTimeout to 30s, caches within TTL, respects forceRefresh, and logs SQL', async () => {
    dbQueryWithCancelMock.mockResolvedValue({
      success: true,
      data: [
        { GONAVI_VAL: '20210324090221', GONAVI_CNT: 5 },
        { GONAVI_VAL: null, GONAVI_CNT: 2 },
      ],
    });

    const harness = mountLoader();
    const provider = harness.getApi().getColumnDatabaseValueCountsProvider('REC_REVISE_TIME') as DatabaseColumnValueCountsProvider;
    expect(provider).not.toBeNull();

    const controller = new AbortController();
    const first = await provider.load({ keyword: '', forceRefresh: false }, controller.signal);
    expect(first.items).toHaveLength(2);
    expect(first.totalDistinct).toBe(2);
    expect(first.truncated).toBe(false);
    expect(dbQueryWithCancelMock).toHaveBeenCalledTimes(1);
    expect(dbQueryWithCancelMock.mock.calls[0][0].queryTimeout).toBe(30);
    expect(addSqlLogMock).toHaveBeenCalledTimes(1);

    // Second call hits cache without extra DB query.
    const second = await provider.load({ keyword: '', forceRefresh: false }, controller.signal);
    expect(second).toEqual(first);
    expect(dbQueryWithCancelMock).toHaveBeenCalledTimes(1);

    // forceRefresh bypasses cache.
    await provider.load({ keyword: '', forceRefresh: true }, controller.signal);
    expect(dbQueryWithCancelMock).toHaveBeenCalledTimes(2);

    // Explicit invalidation clears table cache.
    invalidateColumnDatabaseValueCountsCache('conn-1', 'APP', 'ORDERS');
    await provider.load({ keyword: '', forceRefresh: false }, controller.signal);
    expect(dbQueryWithCancelMock).toHaveBeenCalledTimes(3);

    harness.unmount();
  });

  it('runs 2nd-stage COUNT(DISTINCT) when truncated and falls back cleanly on distinct query failure', async () => {
    const truncatedRows = Array.from({ length: 201 }, (_, idx) => ({
      gonavi_val: `v_${idx}`,
      gonavi_cnt: 300 - idx,
    }));

    dbQueryWithCancelMock
      .mockResolvedValueOnce({ success: true, data: truncatedRows })
      .mockResolvedValueOnce({ success: true, data: [{ gonavi_distinct_cnt: '12479', gonavi_has_null: 1 }] });

    const harness = mountLoader();
    const provider = harness.getApi().getColumnDatabaseValueCountsProvider('CODE')!;
    const res = await provider.load({ keyword: '' }, new AbortController().signal);
    expect(res.truncated).toBe(true);
    expect(res.items).toHaveLength(200);
    expect(res.totalDistinct).toBe(12480);
    expect(dbQueryWithCancelMock).toHaveBeenCalledTimes(2);

    // When COUNT(DISTINCT) fails, top-200 list still succeeds with totalDistinct=null.
    dbQueryWithCancelMock
      .mockResolvedValueOnce({ success: true, data: truncatedRows })
      .mockRejectedValueOnce(new Error('distinct unsupported'));
    const fallbackRes = await provider.load({ keyword: '', forceRefresh: true }, new AbortController().signal);
    expect(fallbackRes.truncated).toBe(true);
    expect(fallbackRes.items).toHaveLength(200);
    expect(fallbackRes.totalDistinct).toBeNull();

    harness.unmount();
  });

  it('calls CancelQuery immediately on AbortSignal abort and rejects with AbortError', async () => {
    dbQueryWithCancelMock.mockImplementation(() => new Promise(() => undefined));
    const harness = mountLoader();
    const provider = harness.getApi().getColumnDatabaseValueCountsProvider('STATUS')!;
    const controller = new AbortController();

    const promise = provider.load({ keyword: '' }, controller.signal);
    controller.abort();

    expect(cancelQueryMock).toHaveBeenCalledTimes(1);
    expect(String(cancelQueryMock.mock.calls[0][0])).toMatch(/^col-val-counts-/);
    await expect(provider.load({ keyword: '' }, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    void promise.catch(() => undefined);
    harness.unmount();
  });
});
