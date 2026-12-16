import React from 'react';
import { Alert, Button } from 'antd';
import { act, create } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TableExportWorkbench from './TableExportWorkbench';
import {
  DBGetColumns,
  ExportQueryWithOptions,
  ExportTableWithOptions,
} from '../../wailsjs/go/app/App';
import { setCurrentLanguage } from '../i18n';
import type { ExportProgressState } from './useExportProgressRunner';

const mockUpsertTableExportHistory = vi.fn();
const mockRunExportWithProgress = vi.fn();
const mockAddTab = vi.fn();
const mockAddSqlLog = vi.fn();

const createIdleProgressState = (): ExportProgressState => ({
  open: false,
  jobId: '',
  title: '',
  targetName: '',
  format: '',
  startedAt: 0,
  finishedAt: 0,
  status: 'idle',
  stage: '',
  current: 0,
  total: 0,
  totalRowsKnown: false,
  filePath: '',
  message: '',
});

const mockStoreState = {
  theme: 'light',
  connections: [
    {
      id: 'mongo-1',
      name: 'Mongo Test',
      config: {
        type: 'mongodb',
        host: '192.168.2.242',
        port: 27017,
        user: '',
        database: 'policydb',
      },
    },
  ],
  tableExportHistories: {},
  upsertTableExportHistory: mockUpsertTableExportHistory,
  addTab: mockAddTab,
  addSqlLog: mockAddSqlLog,
  connectionTags: [],
  sidebarRootOrder: [],
  rootSortMode: 'manual',
  rootConnectionSortMode: 'createdAt',
};

vi.mock('antd', async () => {
  const { createElement } = await import('react');
  const component = (tag: string) => ({ children, ...props }: any) => createElement(tag, props, children);
  return {
    Alert: component('mock-alert'),
    Button: component('mock-button'),
    Checkbox: component('mock-checkbox'),
    Empty: component('mock-empty'),
    Input: component('mock-input'),
    InputNumber: component('mock-input-number'),
    Progress: component('mock-progress'),
    Segmented: component('mock-segmented'),
    Select: component('mock-select'),
    Tooltip: component('mock-tooltip'),
    Tree: component('mock-tree'),
    TreeSelect: Object.assign(component('mock-tree-select'), {
      SHOW_CHILD: 'SHOW_CHILD',
      SHOW_PARENT: 'SHOW_PARENT',
      SHOW_ALL: 'SHOW_ALL',
    }),
    message: {
      loading: vi.fn(() => vi.fn()),
      success: vi.fn(),
      error: vi.fn(),
    },
    Typography: {
      Paragraph: component('mock-paragraph'),
      Text: component('mock-text'),
      Title: component('mock-title'),
    },
  };
});

vi.mock('./common/ResizableDraggableModal', async () => {
  const { createElement } = await import('react');
  const Modal = ({ children, footer, open }: any) => (
    open ? createElement('div', { 'data-mock-modal': 'true' }, children, footer) : null
  );
  return { default: Object.assign(Modal, { confirm: vi.fn() }) };
});

vi.mock('@ant-design/icons', async () => {
  const { createElement } = await import('react');
  const icon = () => createElement('mock-icon');
  return {
    ClockCircleOutlined: icon,
    DeleteOutlined: icon,
    ExportOutlined: icon,
    FolderOutlined: icon,
    ReloadOutlined: icon,
  };
});

vi.mock('../store', () => ({
  useStore: (selector: (state: any) => any) => selector(mockStoreState),
}));

vi.mock('./useExportProgressRunner', () => ({
  useExportProgressRunner: () => ({
    state: createIdleProgressState(),
    logs: [],
    reset: vi.fn(),
    cancelExport: vi.fn(),
    runExportWithProgress: mockRunExportWithProgress,
    isRunning: false,
  }),
}));

vi.mock('../../wailsjs/go/app/App', () => ({
  ClearTables: vi.fn(),
  DBGetColumns: vi.fn(),
  DBGetDatabases: vi.fn(),
  DBGetTables: vi.fn(),
  DropDatabase: vi.fn(),
  DropTable: vi.fn(),
  TruncateTables: vi.fn(),
  ExportDatabaseSQLWithOptions: vi.fn(),
  ExportDatabasesSQLWithOptions: vi.fn(),
  ExportQueryWithOptions: vi.fn(),
  ExportSchemaSQLWithOptions: vi.fn(),
  ExportTableWithOptions: vi.fn(),
  ExportTablesSQLWithOptions: vi.fn(),
}));

const flushAsync = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

describe('TableExportWorkbench MongoDB support', () => {
  beforeEach(() => {
    setCurrentLanguage('zh-CN');
    vi.clearAllMocks();
    mockRunExportWithProgress.mockImplementation(async ({ run }: { run: (jobId: string) => Promise<any> }) => (
      run('job-mongo-1')
    ));
    vi.mocked(ExportTableWithOptions).mockResolvedValue({ success: true, message: 'ok' } as any);
    vi.mocked(ExportQueryWithOptions).mockResolvedValue({ success: true, message: 'ok' } as any);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('allows starting MongoDB export when a schemaless collection is empty without showing a column load error', async () => {
    vi.mocked(DBGetColumns).mockResolvedValue({ success: true, data: [] } as any);

    let renderer: any;
    await act(async () => {
      renderer = create(
        <TableExportWorkbench
          tab={{
            id: 'table-export-mongo-1-policydb-dictionarystore',
            title: '导出 dictionarystore',
            type: 'table-export',
            connectionId: 'mongo-1',
            dbName: 'policydb',
            tableName: 'dictionarystore',
            objectType: 'table',
            tableExportInitialFormat: 'json',
            tableExportInitialScope: 'all',
            tableExportScopeOptions: [
              { value: 'all', label: '全表数据' },
            ],
          }}
        />,
      );
      await flushAsync();
    });

    const errorAlerts = renderer.root.findAllByType(Alert).filter((node: any) => node.props.type === 'error');
    expect(errorAlerts).toHaveLength(0);

    const startBtn = renderer.root.findAllByType(Button).find((node: any) => node.props.type === 'primary');
    expect(startBtn).toBeDefined();
    expect(startBtn.props.disabled).toBe(false);

    await act(async () => {
      await startBtn.props.onClick();
    });

    expect(ExportTableWithOptions).toHaveBeenCalledTimes(1);
    const [, dbName, tableName, options] = vi.mocked(ExportTableWithOptions).mock.calls[0];
    expect(dbName).toBe('policydb');
    expect(tableName).toBe('dictionarystore');
    expect(options.format).toBe('json');
    expect(options.columns).toBeUndefined();
  });

  it('exports sampled MongoDB fields and replays filtered MongoDB JSON commands via ExportQueryWithOptions', async () => {
    vi.mocked(DBGetColumns).mockResolvedValue({
      success: true,
      data: [
        { name: '_id', type: 'objectId', key: 'PRI', nullable: 'NO' },
        { name: 'code', type: 'string', nullable: 'YES' },
      ],
    } as any);

    const mongoFilteredCommand = JSON.stringify({
      find: 'dictionarystore',
      filter: { code: 'DICT_01' },
    });

    let renderer: any;
    await act(async () => {
      renderer = create(
        <TableExportWorkbench
          tab={{
            id: 'table-export-mongo-1-policydb-dictionarystore',
            title: '导出 dictionarystore',
            type: 'table-export',
            connectionId: 'mongo-1',
            dbName: 'policydb',
            tableName: 'dictionarystore',
            objectType: 'table',
            tableExportInitialFormat: 'json',
            tableExportInitialScope: 'filteredAll',
            tableExportScopeOptions: [
              { value: 'filteredAll', label: '筛选结果（全部）' },
              { value: 'all', label: '全表数据' },
            ],
            tableExportQueryByScope: {
              filteredAll: mongoFilteredCommand,
            },
          }}
        />,
      );
      await flushAsync();
    });

    const startBtn = renderer.root.findAllByType(Button).find((node: any) => node.props.type === 'primary');
    expect(startBtn).toBeDefined();
    expect(startBtn.props.disabled).toBe(false);

    await act(async () => {
      await startBtn.props.onClick();
    });

    expect(ExportQueryWithOptions).toHaveBeenCalledTimes(1);
    const [, dbName, query, targetName, options] = vi.mocked(ExportQueryWithOptions).mock.calls[0];
    expect(dbName).toBe('policydb');
    expect(query).toBe(mongoFilteredCommand);
    expect(targetName).toBe('dictionarystore');
    expect(options.columns).toEqual(['_id', 'code']);
  });
});
