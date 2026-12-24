/** @vitest-environment jsdom */

import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hoistedMocks = vi.hoisted(() => ({
  exportQueryWithOptions: vi.fn(),
  showDataExportDialog: vi.fn(),
  runExportWithProgress: vi.fn(),
  modalConfirm: vi.fn(),
  messageError: vi.fn(),
  messageWarning: vi.fn(),
  connections: [] as any[],
}));

vi.mock('../../../wailsjs/go/app/App', () => ({
  ExportQueryWithOptions: hoistedMocks.exportQueryWithOptions,
}));

vi.mock('../DataExportDialog', () => ({
  showDataExportDialog: hoistedMocks.showDataExportDialog,
}));

vi.mock('../ExportProgressModal', () => ({
  useExportProgressDialog: () => ({
    exportProgressModal: <div data-export-progress-modal="true" />,
    runExportWithProgress: hoistedMocks.runExportWithProgress,
  }),
}));

vi.mock('../../store', () => ({
  useStore: (selector: (state: any) => any) => selector({
    connections: hoistedMocks.connections,
    theme: 'light',
  }),
}));

vi.mock('antd', async () => {
  const actual = await vi.importActual<any>('antd');
  return {
    ...actual,
    Button: ({ children, onClick, icon, ...rest }: any) => (
      <button type="button" onClick={onClick} {...rest}>
        {icon}
        {children}
      </button>
    ),
    Modal: {
      ...actual.Modal,
      useModal: () => [{ confirm: hoistedMocks.modalConfirm }, <div data-modal-holder="true" key="holder" />],
    },
    message: {
      error: hoistedMocks.messageError,
      warning: hoistedMocks.messageWarning,
      info: vi.fn(),
      success: vi.fn(),
    },
  };
});

import QueryEditorResultTruncatedBanner from './QueryEditorResultTruncatedBanner';
import QueryEditorStreamingExportRunner from './QueryEditorStreamingExportRunner';
import {
  buildQueryEditorStreamingExportConnectionConfig,
  buildQueryEditorStreamingExportFileOptions,
  hasStreamingExportQueryParameters,
  isQueryResultSqlStreamExportable,
  resolveQueryEditorStreamingExportSql,
  resolveStreamingExportResultSql,
} from './queryEditorStreamingExport';

describe('queryEditorStreamingExport helpers', () => {
  it('resolves selected SQL and rejects multi-statement selections', () => {
    const conn = { type: 'mysql' } as any;
    const selected = resolveQueryEditorStreamingExportSql({
      fullText: 'SELECT * FROM a;\nSELECT * FROM b;',
      selectedText: 'SELECT * FROM b;',
      connectionConfig: conn,
    });
    expect(selected).toEqual({
      ok: true,
      sql: 'SELECT * FROM b',
      dialect: 'mysql',
    });

    const multi = resolveQueryEditorStreamingExportSql({
      fullText: 'SELECT * FROM a; SELECT * FROM b;',
      selectedText: 'SELECT * FROM a; SELECT * FROM b;',
      connectionConfig: conn,
    });
    expect(multi).toEqual({
      ok: false,
      messageKey: 'query_editor.export.message.select_required',
    });
  });

  it('resolves the SQL statement at the current cursor position', () => {
    const conn = { type: 'mysql' } as any;
    const fullText = 'SELECT 1;\nWITH cte AS (SELECT id FROM big_table) SELECT * FROM cte;';
    const resolved = resolveQueryEditorStreamingExportSql({
      fullText,
      cursorPosition: { lineNumber: 2, column: 10 },
      connectionConfig: conn,
    });
    expect(resolved).toEqual({
      ok: true,
      sql: 'WITH cte AS (SELECT id FROM big_table) SELECT * FROM cte',
      dialect: 'mysql',
    });
  });

  it('rejects empty SQL, DML statements, read-only mutating queries, and parameterized queries', () => {
    expect(resolveQueryEditorStreamingExportSql({
      fullText: '   -- only a comment\n',
      connectionConfig: { type: 'mysql' } as any,
    })).toEqual({
      ok: false,
      messageKey: 'query_editor.message.no_executable_sql',
    });

    expect(resolveQueryEditorStreamingExportSql({
      fullText: 'DELETE FROM orders WHERE id = 1',
      connectionConfig: { type: 'mysql' } as any,
    })).toEqual({
      ok: false,
      messageKey: 'query_editor.export.message.select_required',
    });

    expect(resolveQueryEditorStreamingExportSql({
      fullText: 'SELECT * INTO backup_orders FROM orders',
      connectionConfig: { type: 'postgres', readOnly: true } as any,
    })).toEqual({
      ok: false,
      messageKey: 'query_editor.message.connection_readonly_blocked',
    });

    expect(resolveQueryEditorStreamingExportSql({
      fullText: 'SELECT * FROM orders WHERE tenant_id = :tenantId',
      connectionConfig: { type: 'mysql' } as any,
      parameterAnalysis: {
        supported: true,
        parameterNames: ['tenantId'],
        statements: [
          { index: 0, text: 'SELECT * FROM orders WHERE tenant_id = :tenantId', parameters: ['tenantId'] },
        ],
      },
    })).toEqual({
      ok: false,
      messageKey: 'query_editor.export.message.params_unresolved',
    });

    // Multi-statement editor where only statement 1 has params should still export statement 2.
    expect(resolveQueryEditorStreamingExportSql({
      fullText: 'SELECT * FROM orders WHERE id = :id;\nSELECT * FROM users;',
      cursorPosition: { lineNumber: 2, column: 5 },
      connectionConfig: { type: 'mysql' } as any,
      parameterAnalysis: {
        supported: true,
        parameterNames: ['id'],
        statements: [
          { index: 0, text: 'SELECT * FROM orders WHERE id = :id', parameters: ['id'] },
          { index: 1, text: 'SELECT * FROM users', parameters: [] },
        ],
      },
    })).toEqual({
      ok: true,
      sql: 'SELECT * FROM users',
      dialect: 'mysql',
    });
    // Selecting a sub-statement containing column `id` must not false-positive
    // against statement 1's parameter `:id`.
    expect(hasStreamingExportQueryParameters(
      'SELECT id FROM users',
      {
        supported: true,
        parameterNames: ['id'],
        statements: [
          { index: 0, text: 'SELECT * FROM orders WHERE id = :id', parameters: ['id'] },
        ],
      },
    )).toBe(false);
  });

  it('recognizes read-only MongoDB JSON/shell queries and rejects write commands', () => {
    expect(isQueryResultSqlStreamExportable('{"find":"orders","filter":{}}', 'mongodb')).toBe(true);
    expect(isQueryResultSqlStreamExportable('{"aggregate":"orders","pipeline":[{"$out":"archive"}]}', 'mongodb')).toBe(false);
    expect(isQueryResultSqlStreamExportable('{"delete":"orders","deletes":[]}', 'mongodb')).toBe(false);
    expect(JSON.parse(resolveStreamingExportResultSql('db.orders.find({ status: "paid" })', 'mongodb'))).toMatchObject({
      find: 'orders',
    });

    const mongoShell = resolveQueryEditorStreamingExportSql({
      fullText: 'db.orders.find({ status: "paid" })',
      connectionConfig: { type: 'mongodb' } as any,
    });
    expect(mongoShell.ok).toBe(true);
    if (mongoShell.ok) {
      expect(JSON.parse(mongoShell.sql)).toMatchObject({ find: 'orders' });
    }
  });

  it('builds export file options for CSV, XLSX, INSERT SQL, and Hive lossless mode', () => {
    expect(buildQueryEditorStreamingExportFileOptions({ format: 'xlsx', xlsxMaxRowsPerSheet: 500000 }, 'mysql')).toEqual({
      format: 'xlsx',
      xlsxMaxRowsPerSheet: 500000,
    });

    expect(buildQueryEditorStreamingExportFileOptions({ format: 'csv' }, 'mysql')).toEqual({
      format: 'csv',
      csvEncoding: 'utf-8-bom',
    });

    expect(buildQueryEditorStreamingExportFileOptions({ format: 'sql' }, 'mysql', '')).toEqual({
      format: 'sql',
      insertSQLDialect: 'mysql',
      insertSQLTargetTable: '',
      insertSQLAllowEmptyTargetTable: true,
    });

    expect(buildQueryEditorStreamingExportFileOptions({ format: 'sql' }, 'mysql', 'orders')).toEqual({
      format: 'sql',
      insertSQLDialect: 'mysql',
      insertSQLTargetTable: 'orders',
      insertSQLAllowEmptyTargetTable: false,
    });

    expect(buildQueryEditorStreamingExportFileOptions({ format: 'csv' }, 'hive')).toEqual({
      format: 'csv',
      csvEncoding: 'utf-8-bom',
      losslessHive: true,
    });

    expect(buildQueryEditorStreamingExportFileOptions(
      { format: 'xlsx', useColumnComments: true, columns: ['id', 'amount'] },
      'mysql',
      '',
      ['id', 'amount'],
      { ID: { comment: 'Order ID' }, amount: { comment: 'Total' } },
    )).toEqual({
      format: 'xlsx',
      useColumnComments: true,
      columns: ['id', 'amount'],
      columnComments: { id: 'Order ID', amount: 'Total' },
    });
  });

  it('applies PostgreSQL search_path schema override when building RPC connection config', () => {
    const rpcConfig = buildQueryEditorStreamingExportConnectionConfig(
      {
        type: 'postgres',
        host: '127.0.0.1',
        port: 5432,
        user: 'postgres',
        password: 'secret',
        database: 'app',
      } as any,
      'app',
      'analytics',
    );
    expect(rpcConfig.database).toBe('app');
    expect(new URLSearchParams(String(rpcConfig.connectionParams || '')).get('search_path')).toBe('"analytics","public"');
  });

  it('appends sys_catalog fallback to Kingbase search_path when building streaming export RPC config', () => {
    const rpcConfig = buildQueryEditorStreamingExportConnectionConfig(
      {
        type: 'kingbase',
        host: '127.0.0.1',
        port: 54321,
        user: 'system',
        password: 'secret',
        database: 'ldf_server_dbs',
      } as any,
      'ldf_server_dbs',
      'ldf_server',
    );
    expect(rpcConfig.database).toBe('ldf_server_dbs');
    expect(new URLSearchParams(String(rpcConfig.connectionParams || '')).get('search_path')).toBe('"ldf_server","public","sys_catalog"');
  });
});

describe('QueryEditorResultTruncatedBanner', () => {
  it('displays formatted preview count and triggers export action when clicked', () => {
    const onExportAll = vi.fn();
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(
        <QueryEditorResultTruncatedBanner rowCount={200000} darkMode={false} onExportAll={onExportAll} />,
      );
    });

    const banner = renderer.root.findByProps({ 'data-query-result-truncated-banner': 'true' });
    expect(banner).toBeTruthy();
    expect(JSON.stringify(renderer.toJSON())).toContain('200,000');

    const exportBtn = renderer.root.findByProps({ 'data-query-result-truncated-export': 'true' });
    act(() => {
      exportBtn.props.onClick();
    });
    expect(onExportAll).toHaveBeenCalledTimes(1);
    renderer.unmount();
  });

  it('hides export button when onExportAll is omitted', () => {
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(
        <QueryEditorResultTruncatedBanner rowCount={50000} darkMode />,
      );
    });
    expect(renderer.root.findAllByProps({ 'data-query-result-truncated-export': 'true' })).toHaveLength(0);
    renderer.unmount();
  });
});

describe('QueryEditorStreamingExportRunner', () => {
  beforeEach(() => {
    hoistedMocks.exportQueryWithOptions.mockReset();
    hoistedMocks.showDataExportDialog.mockReset();
    hoistedMocks.runExportWithProgress.mockReset();
    hoistedMocks.messageError.mockReset();
    hoistedMocks.messageWarning.mockReset();
    hoistedMocks.connections = [
      {
        id: 'conn-mysql',
        name: 'MySQL',
        config: {
          type: 'mysql',
          host: '127.0.0.1',
          port: 3306,
          user: 'root',
          password: 'pw',
          database: 'sales',
        },
      },
    ];
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('opens the export dialog and calls ExportQueryWithOptions with streaming options', async () => {
    hoistedMocks.showDataExportDialog.mockResolvedValue({
      format: 'csv',
      scope: 'all',
      csvEncoding: 'utf-8-bom',
      columns: ['id', 'amount'],
      useColumnComments: true,
    });
    hoistedMocks.exportQueryWithOptions.mockResolvedValue({ success: true });
    hoistedMocks.runExportWithProgress.mockImplementation(async (params: any) => params.run('job-42'));
    const onDone = vi.fn();

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        <QueryEditorStreamingExportRunner
          request={{
            requestId: 'req-1',
            sql: 'SELECT id, amount FROM orders',
            connectionId: 'conn-mysql',
            dbName: 'sales',
            tableName: 'orders',
            availableColumns: ['id', 'amount'],
            columnMetaMap: { id: { comment: 'ID' }, amount: { comment: 'Amount' } },
          }}
          onDone={onDone}
        />,
      );
    });

    expect(hoistedMocks.showDataExportDialog).toHaveBeenCalledTimes(1);
    const dialogOpts = hoistedMocks.showDataExportDialog.mock.calls[0][1];
    expect(dialogOpts.scopeOptions).toHaveLength(1);
    expect(dialogOpts.scopeOptions[0].value).toBe('all');
    expect(dialogOpts.allowInsertSql).toBe(true);
    expect(dialogOpts.allowColumnCommentHeaders).toBe(true);
    expect(dialogOpts.availableColumns).toEqual(['id', 'amount']);

    expect(hoistedMocks.exportQueryWithOptions).toHaveBeenCalledTimes(1);
    const [rpcConfig, dbName, sql, defaultName, fileOptions] = hoistedMocks.exportQueryWithOptions.mock.calls[0];
    expect(rpcConfig.type).toBe('mysql');
    expect(dbName).toBe('sales');
    expect(sql).toBe('SELECT id, amount FROM orders');
    expect(defaultName).toBe('orders');
    expect(fileOptions).toMatchObject({
      format: 'csv',
      csvEncoding: 'utf-8-bom',
      columns: ['id', 'amount'],
      columnComments: { id: 'ID', amount: 'Amount' },
      jobId: 'job-42',
      totalRowsHint: 0,
      totalRowsKnown: false,
    });
    expect(onDone).toHaveBeenCalledTimes(1);

    renderer.unmount();
  });

  it('cancels cleanly without calling ExportQueryWithOptions when user dismisses dialog', async () => {
    hoistedMocks.showDataExportDialog.mockResolvedValue(null);
    const onDone = vi.fn();

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        <QueryEditorStreamingExportRunner
          request={{
            requestId: 'req-cancel',
            sql: 'SELECT * FROM orders',
            connectionId: 'conn-mysql',
            dbName: 'sales',
          }}
          onDone={onDone}
        />,
      );
    });

    expect(hoistedMocks.exportQueryWithOptions).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalledTimes(1);
    renderer.unmount();
  });
});
