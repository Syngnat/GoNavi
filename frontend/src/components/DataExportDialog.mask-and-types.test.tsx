import React from 'react';
import { create } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { showDataExportDialog } from './DataExportDialog';
import { showSQLExportOptionsDialog } from './SQLExportOptionsDialog';
import { ExportProgressDialog } from './ExportProgressModal';
import { buildDataGridBackendExportOptions } from './dataGridExportOptions';
import { buildQueryEditorStreamingExportFileOptions } from './queryEditor/queryEditorStreamingExport';
import Modal from './common/ResizableDraggableModal';

vi.mock('antd', async () => {
  const { createElement } = await import('react');
  const component = (tag: string) => ({ children, ...props }: any) => createElement(tag, props, children);
  return {
    Alert: component('mock-alert'),
    Button: component('mock-button'),
    Checkbox: component('mock-checkbox'),
    Form: Object.assign(component('mock-form'), { Item: component('mock-form-item') }),
    InputNumber: component('mock-input-number'),
    Progress: component('mock-progress'),
    Select: component('mock-select'),
    Space: component('mock-space'),
    Typography: {
      Paragraph: component('mock-paragraph'),
      Text: component('mock-text'),
      Title: component('mock-title'),
    },
    message: {
      error: vi.fn(),
      warning: vi.fn(),
      success: vi.fn(),
      info: vi.fn(),
    },
  };
});

vi.mock('./common/ResizableDraggableModal', async () => {
  const { createElement } = await import('react');
  const MockModal = ({ children, ...props }: any) => createElement('mock-modal', props, children);
  return {
    default: Object.assign(MockModal, {
      confirm: vi.fn(),
      useModal: vi.fn(),
    }),
  };
});

describe('export dialog non-mask-closable guards and xlsx columnTypes propagation', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('opens DataExportDialog with maskClosable=false and closable=true', async () => {
    const confirmMock = vi.fn((config: any) => {
      config.onCancel?.();
      return { destroy: vi.fn(), update: vi.fn() };
    });
    await showDataExportDialog({ confirm: confirmMock } as any, {
      title: 'Export Data',
      scopeOptions: [{ value: 'all', label: 'All rows' }],
      availableColumns: ['id', 'barcode'],
    });
    expect(confirmMock).toHaveBeenCalledTimes(1);
    const config = confirmMock.mock.calls[0][0];
    expect(config.maskClosable).toBe(false);
    expect(config.closable).toBe(true);
  });

  it('opens SQLExportOptionsDialog with maskClosable=false and closable=true', async () => {
    vi.mocked(Modal.confirm).mockImplementation((config: any) => {
      config.onCancel?.();
      return { destroy: vi.fn(), update: vi.fn() } as any;
    });
    await showSQLExportOptionsDialog();
    expect(Modal.confirm).toHaveBeenCalledTimes(1);
    const config = vi.mocked(Modal.confirm).mock.calls[0][0];
    expect(config.maskClosable).toBe(false);
    expect(config.closable).toBe(true);
  });

  it('passes maskClosable=false to ExportProgressDialog', () => {
    const renderer = create(
      <ExportProgressDialog
        state={{
          open: true,
          jobId: 'job-1',
          title: 'Export',
          targetName: 'products',
          format: 'XLSX',
          startedAt: 1000,
          finishedAt: 0,
          status: 'running',
          stage: 'Writing',
          current: 10,
          total: 100,
          totalRowsKnown: true,
          filePath: '/tmp/products.xlsx',
          message: '',
        }}
        reset={vi.fn()}
        cancelExport={vi.fn(async () => true)}
      />,
    );
    const modal = renderer.root.findByType('mock-modal' as any);
    expect(modal.props.maskClosable).toBe(false);
    renderer.unmount();
  });

  it('includes columnTypes, comment_name mode, and type-in-header for tabular exports', () => {
    const gridXlsx = buildDataGridBackendExportOptions(
      {
        format: 'xlsx',
        columns: ['id', 'barcode'],
        useColumnComments: true,
        columnHeaderMode: 'comment_name',
        includeColumnTypeInHeader: true,
      },
      {
        columnMetaMap: { id: { comment: '主键' }, barcode: { comment: '条形码' } },
        columnMetaMapByLowerName: {},
        displayOutputColumnNames: ['id', 'barcode'],
        dbType: 'mysql',
        hasResolvedInsertSQLTarget: true,
        tableName: 'products',
        insertSQLColumnTypes: { ID: 'bigint', Barcode: 'varchar(64)' },
        insertSQLTargetColumns: { id: 'id', barcode: 'barcode' },
      },
    );
    expect(gridXlsx.columnTypes).toEqual({ id: 'bigint', barcode: 'varchar(64)' });
    expect(gridXlsx.columnComments).toEqual({ id: '主键', barcode: '条形码' });
    expect(gridXlsx.columnHeaderMode).toBe('comment_name');
    expect(gridXlsx.includeColumnTypeInHeader).toBe(true);

    const gridCsvWithType = buildDataGridBackendExportOptions(
      { format: 'csv', columns: ['id', 'barcode'], includeColumnTypeInHeader: true },
      {
        columnMetaMap: {},
        columnMetaMapByLowerName: {},
        displayOutputColumnNames: ['id', 'barcode'],
        dbType: 'mysql',
        hasResolvedInsertSQLTarget: true,
        tableName: 'products',
        insertSQLColumnTypes: { ID: 'bigint', Barcode: 'varchar(64)' },
        insertSQLTargetColumns: {},
      },
    );
    expect(gridCsvWithType.columnTypes).toEqual({ id: 'bigint', barcode: 'varchar(64)' });
    expect(gridCsvWithType.includeColumnTypeInHeader).toBe(true);

    const gridJson = buildDataGridBackendExportOptions(
      {
        format: 'json',
        columns: ['id', 'barcode'],
        useColumnComments: true,
        columnHeaderMode: 'comment_name',
        includeColumnTypeInHeader: true,
      },
      {
        columnMetaMap: { id: { comment: '主键' } },
        columnMetaMapByLowerName: {},
        displayOutputColumnNames: ['id', 'barcode'],
        dbType: 'mysql',
        hasResolvedInsertSQLTarget: true,
        tableName: 'products',
        insertSQLColumnTypes: { id: 'bigint', barcode: 'varchar(64)' },
        insertSQLTargetColumns: {},
      },
    );
    expect(gridJson.columnTypes).toBeUndefined();
    expect(gridJson.columnComments).toBeUndefined();
    expect(gridJson.columnHeaderMode).toBeUndefined();
    expect(gridJson.includeColumnTypeInHeader).toBeUndefined();

    const streamXlsx = buildQueryEditorStreamingExportFileOptions(
      {
        format: 'xlsx',
        columns: ['barcode', 'id'],
        useColumnComments: true,
        columnHeaderMode: 'comment_name',
        includeColumnTypeInHeader: true,
      },
      'mysql',
      'products',
      ['id', 'barcode'],
      {
        id: { comment: '主键', type: 'bigint' },
        barcode: { comment: '条形码', type: 'varchar(64)' },
      },
    );
    expect(streamXlsx.columnTypes).toEqual({ id: 'bigint', barcode: 'varchar(64)' });
    expect(streamXlsx.columnComments).toEqual({ id: '主键', barcode: '条形码' });
    expect(streamXlsx.columnHeaderMode).toBe('comment_name');
    expect(streamXlsx.includeColumnTypeInHeader).toBe(true);
  });
});
