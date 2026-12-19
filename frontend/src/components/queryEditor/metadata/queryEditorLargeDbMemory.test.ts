import { beforeEach, describe, expect, it, vi } from 'vitest';

const { dbGetTablesMock, dbGetAllColumnsMock, fetchCommentMapMock, queryMetadataRowsMock } = vi.hoisted(() => ({
  dbGetTablesMock: vi.fn(),
  dbGetAllColumnsMock: vi.fn(),
  fetchCommentMapMock: vi.fn(),
  queryMetadataRowsMock: vi.fn(),
}));

vi.mock('../../../../wailsjs/go/app/App', () => ({
  DBGetTables: dbGetTablesMock,
  DBGetAllColumns: dbGetAllColumnsMock,
  DBQuery: vi.fn(),
  DBGetColumns: vi.fn(),
}));

vi.mock('../queryEditorCompletionTables', async () => {
  const actual = await vi.importActual<typeof import('../queryEditorCompletionTables')>('../queryEditorCompletionTables');
  return {
    ...actual,
    fetchCompletionTableCommentMap: fetchCommentMapMock,
  };
});

vi.mock('../QueryEditorHelpers', async () => {
  const actual = await vi.importActual<typeof import('../QueryEditorHelpers')>('../QueryEditorHelpers');
  return {
    ...actual,
    queryCompletionMetadataRowsBySpecs: queryMetadataRowsMock,
  };
});

import {
  QUERY_EDITOR_EAGER_ALL_COLUMNS_MAX_TABLES,
  fetchQueryEditorDatabaseMetadata,
} from './queryEditorDatabaseMetadataFetch';
import { estimateQueryEditorMetadataBytes } from '../queryEditorMetadataCache';
import {
  clearSharedLazyTableCommentsAttempted,
  hasSharedLazyTableCommentsAttempted,
  invalidateSharedLazyTablesCache,
  markSharedLazyTableCommentsAttempted,
} from '../queryEditorLazyTablesCache';

describe('QueryEditor large database memory optimizations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearSharedLazyTableCommentsAttempted();
    fetchCommentMapMock.mockImplementation(async (_cfg, _db, _dialect, onStatus?: (ok: boolean) => void) => {
      onStatus?.(true);
      return new Map<string, string>();
    });
    queryMetadataRowsMock.mockResolvedValue([{ rows: [] }]);
    dbGetAllColumnsMock.mockResolvedValue({ success: true, data: [] });
  });

  it('skips eager DBGetAllColumns and marks columnsIncomplete on large databases', async () => {
    const tableCount = QUERY_EDITOR_EAGER_ALL_COLUMNS_MAX_TABLES + 25;
    const rows = Array.from({ length: tableCount }, (_, i) => ({ Table: `table_${i}` }));
    dbGetTablesMock.mockResolvedValue({ success: true, data: rows });

    const snapshots: Array<{ tables: number; columns: number; columnsIncomplete?: boolean }> = [];
    const result = await fetchQueryEditorDatabaseMetadata(
      {
        connection: { id: 'conn-large', name: 'Large', config: { type: 'mysql', host: '127.0.0.1', port: 3306, user: 'root', database: 'bigdb' } } as any,
        config: { type: 'mysql', host: '127.0.0.1', port: 3306, user: 'root', database: 'bigdb' },
        metadataDialect: 'mysql',
        oracleMetadataOwner: '',
      },
      'bigdb',
      (partial) => {
        snapshots.push({
          tables: partial.tables.length,
          columns: partial.columns.length,
          columnsIncomplete: partial.columnsIncomplete,
        });
      },
      () => false,
    );

    expect(dbGetAllColumnsMock).not.toHaveBeenCalled();
    expect(result?.cacheable).toBe(true);
    expect(result?.value.tables).toHaveLength(tableCount);
    expect(result?.value.columns).toHaveLength(0);
    expect(result?.value.columnsIncomplete).toBe(true);
    expect(snapshots.some((s) => s.columnsIncomplete === true)).toBe(true);
  });

  it('still loads DBGetAllColumns eagerly for small databases within threshold', async () => {
    dbGetTablesMock.mockResolvedValue({ success: true, data: [{ Table: 'users' }, { Table: 'orders' }] });
    dbGetAllColumnsMock.mockResolvedValue({
      success: true,
      data: [{ tableName: 'users', name: 'id', type: 'bigint', comment: '' }],
    });

    const result = await fetchQueryEditorDatabaseMetadata(
      {
        config: { type: 'mysql', host: '127.0.0.1', port: 3306, user: 'root', database: 'smalldb' },
        metadataDialect: 'mysql',
        oracleMetadataOwner: '',
      },
      'smalldb',
      () => undefined,
      () => false,
    );

    expect(dbGetAllColumnsMock).toHaveBeenCalledTimes(1);
    expect(result?.value.columns).toHaveLength(1);
    expect(result?.value.columnsIncomplete).toBe(false);
  });

  it('estimates large 50k-table metadata payload size rapidly via sampling', () => {
    const bigTables = Array.from({ length: 50_000 }, (_, i) => ({
      dbName: 'bigdb',
      tableName: `orders_partition_${i}`,
      comment: i % 10 === 0 ? 'partition table' : '',
    }));

    const start = performance.now();
    const bytes = estimateQueryEditorMetadataBytes(bigTables);
    const elapsedMs = performance.now() - start;

    expect(bytes).toBeGreaterThan(2 * 1024 * 1024);
    expect(bytes).toBeLessThan(32 * 1024 * 1024);
    expect(elapsedMs).toBeLessThan(100);
  });

  it('tracks attempted table comment enrichment and clears it on invalidation', () => {
    const key = 'conn-1|bigdb';
    expect(hasSharedLazyTableCommentsAttempted(key)).toBe(false);
    markSharedLazyTableCommentsAttempted(key);
    expect(hasSharedLazyTableCommentsAttempted(key)).toBe(true);

    invalidateSharedLazyTablesCache('conn-1', 'bigdb');
    expect(hasSharedLazyTableCommentsAttempted(key)).toBe(false);
  });

  it('does not mark table comment enrichment attempted when comment query transiently fails', async () => {
    dbGetTablesMock.mockResolvedValue({ success: true, data: [{ Table: 'users' }] });
    fetchCommentMapMock.mockImplementationOnce(async (_cfg, _db, _dialect, onStatus?: (ok: boolean) => void) => {
      onStatus?.(false);
      return new Map<string, string>();
    });

    await fetchQueryEditorDatabaseMetadata(
      {
        connection: { id: 'conn-retry', name: 'Retry', config: { type: 'mysql', host: '127.0.0.1', port: 3306, user: 'root', database: 'app' } } as any,
        config: { type: 'mysql', host: '127.0.0.1', port: 3306, user: 'root', database: 'app' },
        metadataDialect: 'mysql',
        oracleMetadataOwner: '',
      },
      'app',
      () => undefined,
      () => false,
    );

    expect(hasSharedLazyTableCommentsAttempted('conn-retry|app')).toBe(false);
  });
});
