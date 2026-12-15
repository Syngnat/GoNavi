import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setCurrentLanguage, t } from '../../i18n';
import {
  copySidebarMultiTableStructures,
  runSidebarMultiTableCopyMaintenanceAction,
  runSidebarMultiTableClear,
  runSidebarMultiTableDrop,
  runSidebarMultiTableStatsRefresh,
  runSidebarMultiTableTruncate,
} from './sidebarMultiTableActions';

const mocks = vi.hoisted(() => ({
  clearTables: vi.fn(),
  confirmModal: vi.fn(),
  confirmProduction: vi.fn(),
  countdownConfirm: vi.fn(),
  dropTable: vi.fn(),
  error: vi.fn(),
  hide: vi.fn(),
  loading: vi.fn(),
  showCreateTable: vi.fn(),
  success: vi.fn(),
  truncateTables: vi.fn(),
}));

vi.mock('antd', () => ({
  Modal: { confirm: mocks.confirmModal },
  message: {
    loading: mocks.loading,
    success: mocks.success,
    error: mocks.error,
  },
}));

vi.mock('../common/countdownDangerConfirm', () => ({
  showCountdownDangerConfirm: mocks.countdownConfirm,
}));

vi.mock('../../utils/productionRiskConfirm', () => ({
  confirmProductionMutation: mocks.confirmProduction,
}));

vi.mock('../../../wailsjs/go/app/App', () => ({
  ClearTables: mocks.clearTables,
  DBShowCreateTable: mocks.showCreateTable,
  DropTable: mocks.dropTable,
  TruncateTables: mocks.truncateTables,
}));

const nodes = ['orders', 'customers', 'events'].map((tableName) => ({
  key: `conn-1-shop-${tableName}`,
  type: 'table',
  title: tableName,
  dataRef: {
    id: 'conn-1',
    dbName: 'shop',
    schemaName: '',
    tableName,
    config: { type: 'mysql' },
  },
}));

const buildDeps = () => ({
  buildRuntimeConfig: (conn: any, dbName?: string) => ({ ...conn.config, database: dbName }),
  loadTables: vi.fn(async () => undefined),
  getDatabaseNodeRef: vi.fn(() => null),
});

describe('sidebar multi-table danger actions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setCurrentLanguage('zh-CN');
    mocks.confirmProduction.mockResolvedValue(true);
    mocks.loading.mockReturnValue(mocks.hide);
    mocks.truncateTables.mockResolvedValue({ success: true });
    mocks.clearTables.mockResolvedValue({ success: true });
    mocks.dropTable.mockResolvedValue({ success: true });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('passes every selected table to the batch truncate API', async () => {
    const deps = buildDeps();
    const operation = runSidebarMultiTableTruncate(deps, nodes);

    await vi.waitFor(() => expect(mocks.confirmModal).toHaveBeenCalledTimes(1));
    expect(mocks.confirmModal.mock.calls[0][0].title).toBe('截断 3 张表？');
    await mocks.confirmModal.mock.calls[0][0].onOk();
    await operation;

    expect(mocks.truncateTables).toHaveBeenCalledWith(expect.anything(), 'shop', [
      'orders',
      'customers',
      'events',
    ]);
    expect(deps.loadTables).toHaveBeenCalledTimes(1);
  });

  it('passes every selected table to the batch clear API', async () => {
    const deps = buildDeps();
    const operation = runSidebarMultiTableClear(deps, nodes);

    await vi.waitFor(() => expect(mocks.confirmModal).toHaveBeenCalledTimes(1));
    expect(mocks.confirmModal.mock.calls[0][0].title).toBe('清空 3 张表？');
    await mocks.confirmModal.mock.calls[0][0].onOk();
    await operation;

    expect(mocks.clearTables).toHaveBeenCalledWith(expect.anything(), 'shop', [
      'orders',
      'customers',
      'events',
    ]);
    expect(deps.loadTables).toHaveBeenCalledTimes(1);
  });

  it('drops every selected table and refreshes the database once', async () => {
    const deps = buildDeps();
    runSidebarMultiTableDrop(deps, nodes);

    expect(mocks.countdownConfirm).toHaveBeenCalledTimes(1);
    await mocks.countdownConfirm.mock.calls[0][0].onOk();

    expect(mocks.dropTable.mock.calls.map((call) => call[2])).toEqual([
      'orders',
      'customers',
      'events',
    ]);
    expect(deps.loadTables).toHaveBeenCalledTimes(1);
  });

  it('uses batch DropTables RPC when available for multi-table drop', async () => {
    const dispatchEvent = vi.fn();
    const batchDropTables = vi.fn().mockResolvedValue({
      success: false,
      message: 'customers: foreign key constraint',
      data: {
        dropped: ['orders', 'events'],
        failed: [{ table: 'customers', error: 'foreign key constraint' }],
      },
    });
    vi.stubGlobal('window', {
      dispatchEvent,
      go: { app: { App: { DropTables: batchDropTables } } },
    });
    const deps = buildDeps();
    runSidebarMultiTableDrop(deps, nodes);

    await mocks.countdownConfirm.mock.calls[0][0].onOk();

    expect(batchDropTables).toHaveBeenCalledTimes(1);
    expect(batchDropTables).toHaveBeenCalledWith(expect.anything(), 'shop', ['orders', 'customers', 'events']);
    expect(mocks.dropTable).not.toHaveBeenCalled();
    expect(deps.loadTables).toHaveBeenCalledWith(
      null,
      expect.objectContaining({ droppedTables: ['orders', 'events'] }),
    );
  });

  it('notifies table tab cleanup only for tables that were actually dropped', async () => {
    const dispatchEvent = vi.fn();
    vi.stubGlobal('window', { dispatchEvent });
    mocks.dropTable.mockImplementation(async (_config: any, _dbName: string, tableName: string) => (
      tableName === 'customers'
        ? { success: false, message: 'permission denied' }
        : { success: true }
    ));
    const deps = buildDeps();
    runSidebarMultiTableDrop(deps, nodes);

    await mocks.countdownConfirm.mock.calls[0][0].onOk();

    const tabCleanupEvent = dispatchEvent.mock.calls
      .map(([event]) => event as CustomEvent)
      .find((event) => event.type === 'gonavi:table-tabs-dropped');
    expect(tabCleanupEvent?.detail).toEqual({
      connectionId: 'conn-1',
      dbName: 'shop',
      tableNames: ['orders', 'events'],
    });
    expect(deps.loadTables).toHaveBeenCalledWith(
      null,
      expect.objectContaining({
        droppedTables: ['orders', 'events'],
      }),
    );
  });

  it('truncate zeroes sidebar row counts and notifies open table tabs for succeeded groups only', async () => {
    const dispatchEvent = vi.fn();
    vi.stubGlobal('window', { dispatchEvent });
    const otherDbNodes = ['archive'].map((tableName) => ({
      key: `conn-1-archive-${tableName}`,
      type: 'table',
      title: tableName,
      dataRef: {
        id: 'conn-1',
        dbName: 'archive',
        schemaName: '',
        tableName,
        config: { type: 'mysql' },
      },
    }));
    mocks.truncateTables.mockImplementation(async (_config: any, dbName: string) => (
      dbName === 'archive' ? { success: false, message: 'lock timeout' } : { success: true }
    ));
    const deps = buildDeps();
    const operation = runSidebarMultiTableTruncate(deps, [...nodes, ...otherDbNodes]);

    await vi.waitFor(() => expect(mocks.confirmModal).toHaveBeenCalledTimes(1));
    await mocks.confirmModal.mock.calls[0][0].onOk();
    await operation;

    expect(deps.loadTables).toHaveBeenCalledWith(
      null,
      expect.objectContaining({
        clearedTables: ['orders', 'customers', 'events'],
      }),
    );
    const clearedEvent = dispatchEvent.mock.calls
      .map(([event]) => event as CustomEvent)
      .find((event) => event.type === 'gonavi:table-tabs-cleared');
    expect(clearedEvent?.detail).toEqual({
      connectionId: 'conn-1',
      dbName: 'shop',
      tableNames: ['orders', 'customers', 'events'],
    });
  });

  it('clear zeroes sidebar row counts and notifies open table tabs', async () => {
    const dispatchEvent = vi.fn();
    vi.stubGlobal('window', { dispatchEvent });
    const deps = buildDeps();
    const operation = runSidebarMultiTableClear(deps, nodes);

    await vi.waitFor(() => expect(mocks.confirmModal).toHaveBeenCalledTimes(1));
    await mocks.confirmModal.mock.calls[0][0].onOk();
    await operation;

    expect(deps.loadTables).toHaveBeenCalledWith(
      null,
      expect.objectContaining({
        clearedTables: ['orders', 'customers', 'events'],
      }),
    );
    const clearedEvent = dispatchEvent.mock.calls
      .map(([event]) => event as CustomEvent)
      .find((event) => event.type === 'gonavi:table-tabs-cleared');
    expect(clearedEvent?.detail?.tableNames).toEqual(['orders', 'customers', 'events']);
  });
});

describe('sidebar multi-table copy and maintenance actions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setCurrentLanguage('zh-CN');
    mocks.loading.mockReturnValue(mocks.hide);
    mocks.showCreateTable.mockImplementation(async (_config: any, _dbName: string, tableName: string) => ({
      success: true,
      data: `CREATE TABLE ${tableName} (id INT);`,
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('copies every selected table structure in selection order', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });

    await copySidebarMultiTableStructures(nodes);

    expect(mocks.showCreateTable).toHaveBeenCalledTimes(3);
    expect(mocks.showCreateTable.mock.calls.map((call) => [call[1], call[2]])).toEqual([
      ['shop', 'orders'],
      ['shop', 'customers'],
      ['shop', 'events'],
    ]);
    expect(writeText).toHaveBeenCalledWith([
      'CREATE TABLE orders (id INT);',
      'CREATE TABLE customers (id INT);',
      'CREATE TABLE events (id INT);',
    ].join('\n\n'));
    expect(mocks.success).toHaveBeenCalledWith(t('table_overview.message.copy_structure_success'));
    expect(mocks.hide).toHaveBeenCalledTimes(1);
  });

  it('does not overwrite the clipboard when any structure lookup fails', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    mocks.showCreateTable
      .mockResolvedValueOnce({ success: true, data: 'CREATE TABLE orders (id INT);' })
      .mockResolvedValueOnce({ success: false, message: 'permission denied' })
      .mockResolvedValueOnce({ success: true, data: 'CREATE TABLE events (id INT);' });

    await copySidebarMultiTableStructures(nodes);

    expect(writeText).not.toHaveBeenCalled();
    expect(mocks.success).not.toHaveBeenCalled();
    expect(mocks.error).toHaveBeenCalledTimes(1);
    expect(mocks.error.mock.calls[0][0]).toContain('customers');
    expect(mocks.error.mock.calls[0][0]).toContain('permission denied');
    expect(mocks.hide).toHaveBeenCalledTimes(1);
  });

  it('refreshes every selected table while bounding concurrent requests', async () => {
    const manyNodes = Array.from({ length: 6 }, (_, index) => ({
      ...nodes[0],
      key: `conn-1-shop-table-${index}`,
      title: `table_${index}`,
      dataRef: { ...nodes[0].dataRef, tableName: `table_${index}` },
    }));
    let active = 0;
    let peak = 0;
    const pending: Array<() => void> = [];
    const refresh = vi.fn(() => new Promise<void>((resolve) => {
      active += 1;
      peak = Math.max(peak, active);
      pending.push(() => {
        active -= 1;
        resolve();
      });
    }));

    const operation = runSidebarMultiTableStatsRefresh(refresh, manyNodes);
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(4));
    expect(peak).toBe(4);
    pending.splice(0).forEach((resolve) => resolve());
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(6));
    pending.splice(0).forEach((resolve) => resolve());
    await operation;

    expect(refresh).toHaveBeenCalledTimes(6);
    expect(peak).toBeLessThanOrEqual(4);
  });

  it('routes multi-table copy and maintenance actions to the expected handlers', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const deps = {
      openBatchTableWorkbench: vi.fn(),
      handleCopyTables: vi.fn(),
      openMultiTableRenameModal: vi.fn(),
      refreshV2TableContextMenuStats: vi.fn(async () => undefined),
    };

    expect(runSidebarMultiTableCopyMaintenanceAction(deps, nodes, 'copy-structure')).toBe(true);
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));

    expect(runSidebarMultiTableCopyMaintenanceAction(deps, nodes, 'copy-table')).toBe(true);
    expect(deps.handleCopyTables).toHaveBeenCalledWith(nodes);

    expect(runSidebarMultiTableCopyMaintenanceAction(deps, nodes, 'copy-insert')).toBe(true);
    expect(deps.openBatchTableWorkbench).toHaveBeenLastCalledWith(undefined, expect.objectContaining({
      nodes,
      contentMode: 'dataOnly',
      includeDropIfExists: false,
      autoStart: true,
      title: t('file.backend.dialog.export_tables_sql'),
    }));

    expect(runSidebarMultiTableCopyMaintenanceAction(deps, nodes, 'backup-table')).toBe(true);
    expect(deps.openBatchTableWorkbench).toHaveBeenLastCalledWith(undefined, expect.objectContaining({
      nodes,
      contentMode: 'backup',
      includeDropIfExists: false,
      title: t('file.backend.dialog.export_tables_sql'),
    }));
    expect(deps.openBatchTableWorkbench.mock.calls.at(-1)?.[1]?.autoStart).toBeUndefined();

    expect(runSidebarMultiTableCopyMaintenanceAction(deps, nodes, 'rename-table')).toBe(true);
    expect(deps.openMultiTableRenameModal).toHaveBeenCalledWith(nodes);

    expect(runSidebarMultiTableCopyMaintenanceAction(deps, nodes, 'refresh-stats')).toBe(true);
    await vi.waitFor(() => expect(deps.refreshV2TableContextMenuStats).toHaveBeenCalledTimes(3));
    expect(deps.refreshV2TableContextMenuStats).toHaveBeenCalledWith(nodes[0]);

    expect(runSidebarMultiTableCopyMaintenanceAction(deps, nodes, 'open-data')).toBe(false);
  });
});
