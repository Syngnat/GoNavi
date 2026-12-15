import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { SavedConnection } from '../../types';
import { t } from '../../i18n';
import { showSQLExportOptionsDialog } from '../SQLExportOptionsDialog';
import { resolveBatchConnectionIds, resolveBatchWorkbenchContext, useSidebarBatchExport } from './useSidebarBatchExport';

const messageMocks = vi.hoisted(() => ({
  warning: vi.fn(),
  error: vi.fn(),
}));

vi.mock('antd', () => ({ message: messageMocks }));

vi.mock('../SQLExportOptionsDialog', () => ({
  showSQLExportOptionsDialog: vi.fn(),
}));

const connections = [
  {
    id: 'es-1',
    name: 'Search',
    config: { type: 'elasticsearch' },
  },
  {
    id: 'sql-1',
    name: 'SQL',
    config: { type: 'postgresql' },
  },
] as SavedConnection[];

describe('resolveBatchWorkbenchContext', () => {
  it('prefills the selected SQL connection and database', () => {
    expect(resolveBatchWorkbenchContext([{
      type: 'view',
      dataRef: { id: 'sql-1', dbName: 'app' },
    }], connections)).toEqual({ connectionId: 'sql-1', dbName: 'app' });
  });

  it('falls back to a SQL-export-capable connection without carrying an unsupported database', () => {
    expect(resolveBatchWorkbenchContext([{
      type: 'database',
      title: 'search-index',
      dataRef: { id: 'es-1' },
    }], connections)).toEqual({ connectionId: 'sql-1', dbName: '' });
  });
});

describe('resolveBatchConnectionIds', () => {
  it('prefills existing connection nodes and ignores unknown ids', () => {
    expect(resolveBatchConnectionIds([
      { type: 'connection', key: 'sql-1' },
      { type: 'database', dataRef: { id: 'es-1' } },
      { type: 'connection', key: 'missing' },
      { type: 'connection', key: 'sql-1' },
    ], connections)).toEqual(['sql-1', 'es-1']);
  });
});

describe('useSidebarBatchExport', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    [false, 'schema'],
    [true, 'backup'],
  ] as const)('opens database export mode %s directly in the workbench', async (includeData, contentMode) => {
    const addTab = vi.fn();
    const { handleExportDatabaseSQL } = useSidebarBatchExport({
      connections,
      selectedNodesRef: { current: [] },
      addTab,
    });

    await handleExportDatabaseSQL({
      type: 'database',
      title: 'app',
      dataRef: { id: 'sql-1', dbName: 'app' },
    }, includeData);

    expect(showSQLExportOptionsDialog).not.toHaveBeenCalled();
    expect(addTab).toHaveBeenCalledOnce();
    expect(addTab).toHaveBeenCalledWith(expect.objectContaining({
      exportWorkbenchMode: 'database',
      connectionId: 'sql-1',
      dbName: 'app',
      tableExportContentMode: contentMode,
      tableExportIncludeDropIfExists: false,
      tableExportLaunchKey: expect.stringMatching(/^database-/),
      tableExportRequestKey: undefined,
    }));
  });

  it('opens a shared batch connection workbench with the current host preselected', () => {
    const addTab = vi.fn();
    const { openBatchConnectionWorkbench } = useSidebarBatchExport({
      connections,
      selectedNodesRef: { current: [{ type: 'connection', key: 'es-1', dataRef: { id: 'es-1' } }] },
      addTab,
    });

    openBatchConnectionWorkbench();

    expect(addTab).toHaveBeenCalledOnce();
    expect(addTab).toHaveBeenCalledWith(expect.objectContaining({
      id: 'table-export-batch-connections',
      exportWorkbenchMode: 'batch-connections',
      tableExportInitialConnectionIds: ['es-1'],
    }));
    expect(addTab.mock.calls[0][0].connectionId).toBe('');
  });

  it('preselects the invoked table in the shared batch table workbench', () => {
    const addTab = vi.fn();
    const { openBatchTableWorkbench } = useSidebarBatchExport({
      connections,
      selectedNodesRef: { current: [] },
      addTab,
    });

    openBatchTableWorkbench({
      type: 'table',
      title: 'users',
      dataRef: { id: 'sql-1', dbName: 'app', tableName: 'users' },
    });

    expect(addTab).toHaveBeenCalledOnce();
    expect(addTab).toHaveBeenCalledWith(expect.objectContaining({
      exportWorkbenchMode: 'batch-tables',
      connectionId: 'sql-1',
      dbName: 'app',
      tableExportInitialObjectNames: ['users'],
    }));
  });

  it('ignores menu event payloads and uses the selected tree table as the workbench context', () => {
    const addTab = vi.fn();
    const { openBatchTableWorkbench } = useSidebarBatchExport({
      connections,
      selectedNodesRef: {
        current: [{
          type: 'table',
          title: 'users',
          dataRef: { id: 'sql-1', dbName: 'app', tableName: 'users' },
        }],
      },
      addTab,
    });

    openBatchTableWorkbench({
      key: 'batch-tables',
      keyPath: ['data-workflow', 'batch-tables'],
      domEvent: { type: 'click' },
    });

    expect(addTab).toHaveBeenCalledWith(expect.objectContaining({
      exportWorkbenchMode: 'batch-tables',
      connectionId: 'sql-1',
      dbName: 'app',
      tableExportInitialObjectNames: ['users'],
      tableExportLaunchKey: expect.stringMatching(/^batch-tables-/),
    }));
  });

  it('preselects every selected table for multi-table SQL backup', () => {
    const addTab = vi.fn();
    const { openBatchTableWorkbench } = useSidebarBatchExport({
      connections,
      selectedNodesRef: { current: [] },
      addTab,
    });
    const selectedNodes = [
      { type: 'table', title: 'users', dataRef: { id: 'sql-1', dbName: 'app', tableName: 'users' } },
      { type: 'table', title: 'orders', dataRef: { id: 'sql-1', dbName: 'app', tableName: 'orders' } },
    ];

    openBatchTableWorkbench(undefined, {
      nodes: selectedNodes,
      contentMode: 'backup',
      includeDropIfExists: false,
      title: t('file.backend.dialog.export_tables_sql'),
    });

    expect(addTab).toHaveBeenCalledOnce();
    expect(addTab).toHaveBeenCalledWith(expect.objectContaining({
      exportWorkbenchMode: 'batch-tables',
      connectionId: 'sql-1',
      dbName: 'app',
      tableExportInitialObjectNames: ['users', 'orders'],
      tableExportContentMode: 'backup',
      tableExportIncludeDropIfExists: false,
      tableExportLaunchKey: expect.stringMatching(/^batch-tables-/),
      tableExportRequestKey: undefined,
      title: t('file.backend.dialog.export_tables_sql'),
    }));
  });

  it('auto-starts multi-table data-only SQL export for copy-as-INSERT', () => {
    const addTab = vi.fn();
    const { openBatchTableWorkbench } = useSidebarBatchExport({
      connections,
      selectedNodesRef: { current: [] },
      addTab,
    });
    const selectedNodes = [
      { type: 'table', title: 'users', dataRef: { id: 'sql-1', dbName: 'app', tableName: 'users' } },
      { type: 'table', title: 'orders', dataRef: { id: 'sql-1', dbName: 'app', tableName: 'orders' } },
    ];

    openBatchTableWorkbench(undefined, {
      nodes: selectedNodes,
      contentMode: 'dataOnly',
      includeDropIfExists: false,
      autoStart: true,
      title: t('file.backend.dialog.export_tables_sql'),
    });

    expect(addTab).toHaveBeenCalledWith(expect.objectContaining({
      tableExportInitialObjectNames: ['users', 'orders'],
      tableExportContentMode: 'dataOnly',
      tableExportLaunchKey: expect.stringMatching(/^batch-tables-/),
      tableExportRequestKey: expect.stringMatching(/^batch-tables-/),
    }));
  });

  it('rejects multi-table workbench export when selected tables span databases', () => {
    const addTab = vi.fn();
    const { openBatchTableWorkbench } = useSidebarBatchExport({
      connections,
      selectedNodesRef: { current: [] },
      addTab,
    });

    openBatchTableWorkbench(undefined, {
      nodes: [
        { type: 'table', title: 'users', dataRef: { id: 'sql-1', dbName: 'app', tableName: 'users' } },
        { type: 'table', title: 'orders', dataRef: { id: 'sql-1', dbName: 'archive', tableName: 'orders' } },
      ],
      contentMode: 'backup',
    });

    expect(messageMocks.warning).toHaveBeenCalledWith(
      t('sidebar.message.export_tables_same_database_required'),
    );
    expect(addTab).not.toHaveBeenCalled();
  });
});
