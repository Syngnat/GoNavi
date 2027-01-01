import React from 'react';
import { Button, Checkbox, Select } from 'antd';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TableExportWorkbench from './TableExportWorkbench';
import {
  DBGetColumns,
  DBGetDatabases,
  DBGetTables,
  ExportTableWithOptions,
} from '../../wailsjs/go/app/App';
import { loadViews } from './sidebar/sidebarMetadataLoaders';
import { setCurrentLanguage } from '../i18n';
import { TableExportBatchColumnsModal } from './tableExport/TableExportBatchColumnsModal';
import { buildBatchTableExportWorkbenchTab, buildTableExportTab } from '../utils/tableExportTab';

const mockRunExportWithProgress = vi.fn();

const mockStoreState = {
  theme: 'light',
  connections: [
    {
      id: 'conn-1',
      name: 'Local MySQL',
      config: {
        type: 'mysql',
        host: 'localhost',
        port: 3306,
        user: 'root',
        database: 'mkefu_ai_dev',
      },
    },
  ],
  tableExportHistories: {},
  upsertTableExportHistory: vi.fn(),
  addTab: vi.fn(),
  addSqlLog: vi.fn(),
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
      warning: vi.fn(),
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
  const Modal = ({ children, footer, open, maskClosable }: any) => (
    open ? createElement('div', { 'data-mock-modal': 'true', 'data-mask-closable': String(maskClosable) }, children, footer) : null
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

vi.mock('../store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../store')>();
  return {
    ...actual,
    useStore: (selector: (state: any) => any) => selector(mockStoreState),
  };
});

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

vi.mock('./sidebar/sidebarMetadataLoaders', () => ({
  loadViews: vi.fn(),
}));

vi.mock('../utils/backendTableInfo', () => ({
  fetchTableInfo: vi.fn().mockResolvedValue({
    success: true,
    details: { comment: '系统交互日志表' },
  }),
}));

vi.mock('./useExportProgressRunner', () => ({
  useExportProgressRunner: () => ({
    state: {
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
    },
    logs: [],
    reset: vi.fn(),
    cancelExport: vi.fn(),
    runExportWithProgress: mockRunExportWithProgress,
    isRunning: false,
  }),
}));

const flushAsync = async () => {
  for (let i = 0; i < 4; i++) {
    await Promise.resolve();
  }
};

const sampleColumns = [
  { name: 'id', type: 'bigint', comment: '自增ID' },
  { name: 'barcode', type: 'varchar(64)', comment: '商品条形码' },
  { name: 'del_flag', type: 'char(1)', comment: '删除标志' },
];

describe('TableExportWorkbench comment headers, columnTypes, and batch columns modal', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    setCurrentLanguage('zh-CN');
    mockRunExportWithProgress.mockReset();
    mockRunExportWithProgress.mockImplementation(async (options: any) => options.run('job-1'));
    vi.mocked(DBGetDatabases).mockResolvedValue({
      success: true,
      data: [{ Database: 'mkefu_ai_dev' }],
    } as any);
    vi.mocked(DBGetTables).mockResolvedValue({
      success: true,
      data: [{ name: 'interaction_log' }],
    } as any);
    vi.mocked(DBGetColumns).mockResolvedValue({
      success: true,
      data: sampleColumns,
    } as any);
    vi.mocked(loadViews).mockResolvedValue({ views: [], supported: true });
    vi.mocked(ExportTableWithOptions).mockReset();
    vi.mocked(ExportTableWithOptions).mockResolvedValue({ success: true, message: 'ok' } as any);
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('forwards columnComments when checked and columnTypes for xlsx in single-table workbench', async () => {
    const tab = buildTableExportTab({
      connectionId: 'conn-1',
      dbName: 'mkefu_ai_dev',
      tableName: 'interaction_log',
      title: '导出 interaction_log',
    });

    await act(async () => {
      renderer = create(<TableExportWorkbench tab={tab} />);
      await flushAsync();
    });

    const checkbox = renderer!.root.findByProps({ 'data-export-use-column-comments': 'true' });
    expect(checkbox.type).toBe(Checkbox);
    expect(checkbox.props.checked).toBe(false);

    // Clicking "include field names with comment headers" auto-enables comment headers.
    const withNameCheckbox = renderer!.root.findByProps({ 'data-export-comment-with-name': 'true' });
    const withTypeCheckbox = renderer!.root.findByProps({ 'data-export-include-column-type': 'true' });
    await act(async () => {
      withNameCheckbox.props.onChange({ target: { checked: true } });
      withTypeCheckbox.props.onChange({ target: { checked: true } });
      await flushAsync();
    });

    const startButton = renderer!.root
      .findByProps({ 'data-export-workbench-actions': 'true' })
      .findAllByType(Button)
      .find((node) => node.props.type === 'primary');
    expect(startButton).toBeTruthy();
    await act(async () => {
      await startButton!.props.onClick();
      await flushAsync();
    });

    expect(ExportTableWithOptions).toHaveBeenCalledWith(
      expect.anything(),
      'mkefu_ai_dev',
      'interaction_log',
      expect.objectContaining({
        format: 'xlsx',
        columns: ['id', 'barcode', 'del_flag'],
        columnHeaderMode: 'comment_name',
        includeColumnTypeInHeader: true,
        columnComments: {
          id: '自增ID',
          barcode: '商品条形码',
          del_flag: '删除标志',
        },
        columnTypes: {
          id: 'bigint',
          barcode: 'varchar(64)',
          del_flag: 'char(1)',
        },
      }),
    );

    // Switching format to json hides all header checkboxes.
    const formatSelect = renderer!.root.findAllByType(Select).find((node) => node.props.value === 'xlsx');
    expect(formatSelect).toBeTruthy();
    await act(async () => {
      formatSelect!.props.onChange('json');
      await flushAsync();
    });
    expect(renderer!.root.findAllByProps({ 'data-export-use-column-comments': 'true' })).toHaveLength(0);
    expect(renderer!.root.findAllByProps({ 'data-export-comment-with-name': 'true' })).toHaveLength(0);
    expect(renderer!.root.findAllByProps({ 'data-export-include-column-type': 'true' })).toHaveLength(0);
  });

  it('forwards columnComments and columnTypes in batch-tables single-object xlsx export', async () => {
    const tab = buildBatchTableExportWorkbenchTab({
      connectionId: 'conn-1',
      dbName: 'mkefu_ai_dev',
      initialObjectNames: ['interaction_log'],
      initialFormat: 'xlsx',
      contentMode: 'dataOnly',
      title: '批量处理表',
    });

    await act(async () => {
      renderer = create(<TableExportWorkbench tab={tab} />);
      await flushAsync();
    });

    const checkbox = renderer!.root.findByProps({ 'data-export-use-column-comments': 'true' });
    await act(async () => {
      checkbox.props.onChange({ target: { checked: true } });
      await flushAsync();
    });

    const startButton = renderer!.root
      .findByProps({ 'data-export-workbench-actions': 'true' })
      .findAllByType(Button)
      .find((node) => node.props.type === 'primary');
    expect(startButton).toBeTruthy();
    await act(async () => {
      await startButton!.props.onClick();
      await flushAsync();
    });

    expect(ExportTableWithOptions).toHaveBeenCalledWith(
      expect.anything(),
      'mkefu_ai_dev',
      'interaction_log',
      expect.objectContaining({
        format: 'xlsx',
        columnComments: {
          id: '自增ID',
          barcode: '商品条形码',
          del_flag: '删除标志',
        },
        columnTypes: {
          id: 'bigint',
          barcode: 'varchar(64)',
          del_flag: 'char(1)',
        },
      }),
    );
  });

  it('renders batch columns table switcher as a native multi-line button immune to .ant-btn fixed height', async () => {
    await act(async () => {
      renderer = create(
        <TableExportBatchColumnsModal
          open
          selectedObjectNames={['interaction_log']}
          columnStates={{
            interaction_log: {
              availableColumns: ['id', 'barcode'],
              columnDefinitions: sampleColumns.slice(0, 2) as any,
              selectedColumns: ['id', 'barcode'],
              loading: false,
              error: '',
              loaded: true,
            },
          }}
          connectionConfig={mockStoreState.connections[0].config as any}
          selectedDbName="mkefu_ai_dev"
          onChange={vi.fn()}
          onClose={vi.fn()}
        />,
      );
      await flushAsync();
    });

    const tableItem = renderer!.root.findByProps({ 'data-batch-columns-table': 'interaction_log' });
    expect(tableItem.type).toBe('button');
    expect(tableItem.props.className).toContain('gn-table-export-columns-table-item');
    expect(tableItem.props['data-active']).toBe('true');
    const commentNode = renderer!.root.findByProps({ 'data-batch-columns-table-comment': 'interaction_log' });
    expect(commentNode.children.join('')).toBe('系统交互日志表');
  });
});
