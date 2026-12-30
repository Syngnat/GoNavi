import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { setCurrentLanguage } from '../i18n';
import type { TabData } from '../types';
import { loadDataImportPreferences } from './dataImportPreferences';
import DataImportWorkbench from './DataImportWorkbench';

const mocks = vi.hoisted(() => ({
  dbGetDatabases: vi.fn(),
  dbGetTables: vi.fn(),
  dataImportCapability: vi.fn(),
  selectSQLFileForExecution: vi.fn(),
  importData: vi.fn(),
  isWebRuntime: vi.fn(),
  storeState: {
    theme: 'light',
    connections: [
      {
        id: 'conn-mysql',
        name: 'MySQL Local',
        config: { type: 'mysql', host: '127.0.0.1', port: 3306, user: 'root' },
      },
    ],
    addTab: vi.fn(),
  },
  lastDatabasePanelProps: null as Record<string, unknown> | null,
  lastTablePanelProps: null as Record<string, unknown> | null,
}));

vi.mock('../utils/browserFileTransfer', () => ({
  isWebRuntime: mocks.isWebRuntime,
  uploadBrowserFile: vi.fn(),
}));

vi.mock('../../wailsjs/go/app/App', () => ({
  DBGetDatabases: mocks.dbGetDatabases,
  DBGetTables: mocks.dbGetTables,
  DataImportCapability: mocks.dataImportCapability,
  SelectSQLFileForExecution: mocks.selectSQLFileForExecution,
  ImportData: mocks.importData,
  InferImportTableSchema: vi.fn(),
  PreviewImportFileWithOptions: vi.fn(),
  ListImportJobs: vi.fn().mockResolvedValue({ success: true, data: [] }),
  ClearCompletedImportJobs: vi.fn(),
  DeleteImportJob: vi.fn(),
  RollbackImportJob: vi.fn(),
  ResumeImportJob: vi.fn(),
  RetryImportJobFailedRows: vi.fn(),
  ExportImportErrorRows: vi.fn(),
  CancelImportJob: vi.fn(),
}));

vi.mock('../store', () => ({
  useStore: (selector: (state: typeof mocks.storeState) => unknown) => selector(mocks.storeState),
}));

vi.mock('./DatabaseImportExecutionPanel', () => ({
  default: (props: Record<string, unknown>) => {
    mocks.lastDatabasePanelProps = props;
    return React.createElement('mock-db-import-panel', props);
  },
}));

vi.mock('./ImportPreviewModal', () => ({
  default: (props: Record<string, unknown>) => {
    mocks.lastTablePanelProps = props;
    return React.createElement('mock-table-import-panel', props);
  },
}));

vi.mock('./ImportJobHistoryPanel', () => ({
  default: () => React.createElement('mock-import-history'),
}));

vi.mock('./dataImport/ImportTableCreateModal', () => ({
  ImportTableCreateModal: () => null,
}));

vi.mock('antd', async () => {
  const React = await import('react');
  const Alert = (props: Record<string, unknown>) => React.createElement('mock-alert', props);
  const Button = ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => (
    <button {...props}>{children}</button>
  );
  const Checkbox = ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => (
    React.createElement('mock-checkbox', props, children)
  );
  const Empty = Object.assign(
    (props: Record<string, unknown>) => React.createElement('mock-empty', props),
    { PRESENTED_IMAGE_SIMPLE: 'simple' },
  );
  const Segmented = (props: Record<string, unknown>) => React.createElement('mock-segmented', props);
  const Select = (props: Record<string, unknown>) => React.createElement('mock-select', props);
  const Text = ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => (
    <span {...props}>{children}</span>
  );
  const Title = ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => (
    <h3 {...props}>{children}</h3>
  );
  return {
    Alert,
    Button,
    Checkbox,
    Empty,
    Segmented,
    Select,
    Typography: { Text, Title },
    message: { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() },
  };
});

vi.mock('@ant-design/icons', () => ({
  DatabaseOutlined: () => null,
  TableOutlined: () => null,
  FileTextOutlined: () => null,
  FileAddOutlined: () => null,
  ImportOutlined: () => null,
  UploadOutlined: () => null,
  ReloadOutlined: () => null,
  FolderOpenOutlined: () => null,
  ClearOutlined: () => null,
}));

const createMemoryStorage = (): Storage => {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: (key: string) => values.get(key) ?? null,
    key: (index: number) => Array.from(values.keys())[index] ?? null,
    removeItem: (key: string) => values.delete(key),
    setItem: (key: string, value: string) => values.set(key, value),
  };
};

describe('DataImportWorkbench rollback snapshot switch', () => {
  const originalStorage = globalThis.localStorage;
  let storage: Storage;

  beforeEach(() => {
    setCurrentLanguage('en-US');
    storage = createMemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
    mocks.lastDatabasePanelProps = null;
    mocks.lastTablePanelProps = null;
    mocks.isWebRuntime.mockReset().mockReturnValue(false);
    mocks.dbGetDatabases.mockReset().mockResolvedValue({ success: true, data: [{ Database: 'app' }] });
    mocks.dbGetTables.mockReset().mockResolvedValue({ success: true, data: [{ Name: 'users' }] });
    mocks.dataImportCapability.mockReset().mockResolvedValue({
      databaseType: 'mysql',
      tableImport: { supported: true, supportsContinue: true, supportedConflictPolicies: ['stop'] },
      sqlFileImport: { supported: true, supportsContinue: true },
    });
    mocks.selectSQLFileForExecution.mockReset().mockResolvedValue({
      success: true,
      data: { filePath: '/tmp/update.sql', fileSizeMB: '1.2' },
    });
    mocks.importData.mockReset().mockResolvedValue({
      success: true,
      data: { filePath: '/tmp/users.csv' },
    });
  });

  it('defaults rollback snapshot to off, persists toggles, and passes state to DatabaseImportExecutionPanel', async () => {
    const tab: TabData = {
      id: 'import-db-1',
      title: 'Import',
      type: 'data-import',
      connectionId: 'conn-mysql',
      dbName: 'app',
      dataImportMode: 'database',
    };
    let renderer!: ReactTestRenderer;
    try {
      await act(async () => {
        renderer = create(<DataImportWorkbench tab={tab} />);
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      const checkbox = () => renderer.root.findByProps({
        'data-import-create-rollback-snapshot': 'true',
      });
      expect(checkbox().props.checked).toBe(false);

      await act(async () => {
        await renderer.root.findByProps({ 'data-import-select-file-action': 'true' }).props.onClick();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(mocks.lastDatabasePanelProps?.createRollbackSnapshot).toBe(false);

      await act(async () => {
        checkbox().props.onChange({ target: { checked: true } });
        await Promise.resolve();
      });
      expect(checkbox().props.checked).toBe(true);
      expect(mocks.lastDatabasePanelProps?.createRollbackSnapshot).toBe(true);
      expect(loadDataImportPreferences(storage, 'database').createRollbackSnapshot).toBe(true);
      expect(loadDataImportPreferences(storage, 'table').createRollbackSnapshot).toBe(false);
    } finally {
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: originalStorage });
    }
  });

  it('defaults table-mode rollback snapshot to off and passes it into ImportPreviewModal importOptions', async () => {
    const tab: TabData = {
      id: 'import-table-1',
      title: 'Import',
      type: 'data-import',
      connectionId: 'conn-mysql',
      dbName: 'app',
      tableName: 'users',
      dataImportMode: 'table',
    };
    let renderer!: ReactTestRenderer;
    try {
      await act(async () => {
        renderer = create(<DataImportWorkbench tab={tab} />);
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      const checkbox = () => renderer.root.findByProps({
        'data-import-create-rollback-snapshot': 'true',
      });
      expect(checkbox().props.checked).toBe(false);

      await act(async () => {
        await renderer.root.findByProps({ 'data-import-select-file-action': 'true' }).props.onClick();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect((mocks.lastTablePanelProps?.importOptions as { createRollbackSnapshot?: boolean })?.createRollbackSnapshot).toBe(false);

      await act(async () => {
        checkbox().props.onChange({ target: { checked: true } });
        await Promise.resolve();
      });
      expect(checkbox().props.checked).toBe(true);
      expect((mocks.lastTablePanelProps?.importOptions as { createRollbackSnapshot?: boolean })?.createRollbackSnapshot).toBe(true);
      expect(loadDataImportPreferences(storage, 'table').createRollbackSnapshot).toBe(true);
      expect(loadDataImportPreferences(storage, 'database').createRollbackSnapshot).toBe(false);
    } finally {
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: originalStorage });
    }
  });
});
