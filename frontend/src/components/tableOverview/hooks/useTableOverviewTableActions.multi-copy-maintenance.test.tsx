// @vitest-environment jsdom

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';

import { t } from '../../../i18n';
import { V2MultiTableContextMenuView } from '../../V2TableContextMenu';
import { useTableOverviewTableActions } from './useTableOverviewTableActions';

const mocks = vi.hoisted(() => ({
  clear: vi.fn(),
  copyNames: vi.fn(),
  copyStructures: vi.fn(),
  drop: vi.fn(),
  openRenameModal: vi.fn(),
  truncate: vi.fn(),
}));

vi.mock('../../sidebar/sidebarMultiTableActions', () => ({
  copySidebarMultiTableNames: mocks.copyNames,
  copySidebarMultiTableStructures: mocks.copyStructures,
  runSidebarMultiTableClear: mocks.clear,
  runSidebarMultiTableDrop: mocks.drop,
  runSidebarMultiTableTruncate: mocks.truncate,
}));

vi.mock('../../sidebar/useSidebarMultiTableRename', () => ({
  useSidebarMultiTableRename: () => ({
    openMultiTableRenameModal: mocks.openRenameModal,
    multiTableRenameModal: null,
  }),
}));

const table = {
  name: 'orders',
  comment: '',
  rows: 0,
  dataSize: 0,
  indexSize: 0,
  engine: 'InnoDB',
  charset: 'utf8mb4',
  collation: 'utf8mb4_general_ci',
  createTime: '',
  updateTime: '',
};

const captureActions = (options?: { configType?: string; supportsCopyTable?: boolean }) => {
  let api: ReturnType<typeof useTableOverviewTableActions> | null = null;
  const addTab = vi.fn();
  const loadData = vi.fn(async () => undefined);
  const handleCopyTables = vi.fn();
  const setV2ContextMenu = vi.fn();
  const noop = vi.fn();
  const connection = {
    id: 'conn-1',
    name: 'shop',
    environmentType: 'local',
    config: {
      type: options?.configType || 'mysql',
      host: '127.0.0.1',
      port: 3306,
      user: 'root',
      password: '',
      database: 'shop',
    },
  };
  const Probe = () => {
    api = useTableOverviewTableActions({
      tab: { id: 'overview', title: 'Tables', type: 'table-overview', connectionId: 'conn-1', dbName: 'shop' },
      addTab,
      schemaName: '',
      buildConfig: () => connection.config as any,
      connection: connection as any,
      loadData,
      allowClear: true,
      pinnedSidebarTables: [],
      setSidebarTablePinned: noop,
      addAIContext: noop,
      setAIPanelVisible: noop,
      sortField: 'name',
      setSortField: noop,
      setSortOrder: noop,
      sortOrder: 'asc',
      tables: [table],
      sortedFiltered: [table],
      openTable: noop,
      openDesign: noop,
      openQueryForTable: noop,
      openTableDdl: noop,
      openTableInER: noop,
      handleCopyTableName: noop,
      handleCopyStructure: noop,
      handleCopyTable: noop,
      handleCopyTables,
      activeShortcutPlatform: 'mac',
      supportsCopyTable: options?.supportsCopyTable ?? true,
      metadataDialect: options?.configType === 'mongodb' ? 'mongodb' : 'mysql',
      setV2ContextMenu,
    });
    return null;
  };
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() => root.render(<Probe />));
  act(() => root.unmount());
  return {
    addTab,
    api: api as unknown as ReturnType<typeof useTableOverviewTableActions>,
    handleCopyTables,
    loadData,
    setV2ContextMenu,
  };
};

describe('table overview multi-table copy and maintenance actions', () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

  it('routes copy and maintenance actions to every selected overview table', () => {
    const { addTab, api, handleCopyTables, loadData, setV2ContextMenu } = captureActions();
    const menu = api.renderV2OverviewTableContextMenu(
      table,
      ['orders', 'customers', 'orders'],
    ) as React.ReactElement;

    expect(menu.type).toBe(V2MultiTableContextMenuView);
    expect(menu.props.supportsCopyTableName).toBe(true);
    expect(menu.props.supportsCopyTable).toBe(true);
    expect(menu.props.supportsSqlExport).toBe(true);
    expect(menu.props.supportsRename).toBe(true);
    expect(menu.props.supportsBatchTables).toBe(false);

    act(() => menu.props.onAction('copy-table-name'));
    expect(mocks.copyNames).toHaveBeenCalledTimes(1);
    expect(mocks.copyNames.mock.calls[0][0].map((node: any) => node.dataRef.tableName)).toEqual(['orders', 'customers']);

    act(() => menu.props.onAction('copy-structure'));
    expect(mocks.copyStructures).toHaveBeenCalledTimes(1);
    expect(mocks.copyStructures.mock.calls[0][0].map((node: any) => node.dataRef.tableName)).toEqual(['orders', 'customers']);

    act(() => menu.props.onAction('copy-table'));
    expect(handleCopyTables).toHaveBeenCalledWith(['orders', 'customers']);

    act(() => menu.props.onAction('rename-table'));
    expect(mocks.openRenameModal).toHaveBeenCalledTimes(1);
    expect(mocks.openRenameModal.mock.calls[0][0].map((node: any) => node.dataRef.tableName)).toEqual(['orders', 'customers']);

    act(() => menu.props.onAction('copy-insert'));
    expect(addTab).toHaveBeenLastCalledWith(expect.objectContaining({
      exportWorkbenchMode: 'batch-tables',
      tableExportInitialObjectNames: ['orders', 'customers'],
      tableExportContentMode: 'dataOnly',
      tableExportRequestKey: expect.stringMatching(/^table-overview-dataOnly-/),
      title: t('file.backend.dialog.export_tables_sql'),
    }));

    act(() => menu.props.onAction('backup-table'));
    expect(addTab).toHaveBeenLastCalledWith(expect.objectContaining({
      exportWorkbenchMode: 'batch-tables',
      tableExportInitialObjectNames: ['orders', 'customers'],
      tableExportContentMode: 'backup',
      tableExportLaunchKey: expect.stringMatching(/^table-overview-backup-/),
      tableExportRequestKey: undefined,
    }));

    act(() => menu.props.onAction('refresh-stats'));
    expect(loadData).toHaveBeenCalledTimes(1);
    expect(setV2ContextMenu).toHaveBeenCalledWith(null);
  });

  it('reflects data source capabilities in the overview multi menu', () => {
    const { api } = captureActions({ configType: 'mongodb', supportsCopyTable: false });
    const menu = api.renderV2OverviewTableContextMenu(
      table,
      ['orders', 'customers'],
    ) as React.ReactElement;

    expect(menu.props.supportsCopyTable).toBe(false);
    expect(menu.props.supportsSqlExport).toBe(false);
  });
});
