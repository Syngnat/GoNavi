import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { setCurrentLanguage } from '../i18n';
import { loadDataImportPreferences } from './dataImportPreferences';
import ImportPreviewModal from './ImportPreviewModal';

const mocks = vi.hoisted(() => ({
  previewImportFile: vi.fn(),
  dbGetColumns: vi.fn(),
  importDataWithProgressOptions: vi.fn(),
  exportImportErrorRows: vi.fn(),
  cancelImportJob: vi.fn(),
  progressHandler: null as ((data: any) => void) | null,
  eventsOn: vi.fn((_event: string, handler: (data: any) => void) => {
    mocks.progressHandler = handler;
    return vi.fn();
  }),
  confirmProductionRisk: vi.fn(),
  storeState: {
    theme: 'light',
    connections: [
      {
        id: 'conn-1',
        name: 'MySQL',
        config: { type: 'mysql', host: '127.0.0.1', port: 3306, user: 'root' },
      },
    ],
  },
}));

vi.mock('../../wailsjs/go/app/App', () => ({
  PreviewImportFileWithOptions: mocks.previewImportFile,
  DBGetColumns: mocks.dbGetColumns,
  ImportDataWithProgressOptions: mocks.importDataWithProgressOptions,
  ExportImportErrorRows: mocks.exportImportErrorRows,
  CancelImportJob: mocks.cancelImportJob,
}));

vi.mock('../../wailsjs/runtime/runtime', () => ({
  EventsOn: mocks.eventsOn,
}));

vi.mock('../utils/productionRiskConfirm', () => ({
  confirmProductionRisk: mocks.confirmProductionRisk,
}));

vi.mock('../store', () => ({
  useStore: (selector: (state: typeof mocks.storeState) => unknown) => selector(mocks.storeState),
}));

vi.mock('./common/ResizableDraggableModal', () => ({
  default: ({ open, children, footer }: any) => (
    open ? React.createElement('section', null, children, footer) : null
  ),
}));

vi.mock('antd', async () => {
  const React = await import('react');
  return {
    Alert: ({ message }: any) => React.createElement('div', null, message),
    Button: ({ children, ...props }: any) => React.createElement('button', props, children),
    Checkbox: ({ children, ...props }: any) => React.createElement('mock-checkbox', props, children),
    Progress: (props: any) => React.createElement('mock-progress', props),
    Select: ({ value, options, onChange }: any) => React.createElement(
      'select',
      { value, onChange: (e: any) => onChange?.(e.target.value) },
      options?.map((opt: any) => React.createElement('option', { key: opt.value, value: opt.value }, opt.label)),
    ),
    Space: ({ children }: any) => React.createElement('div', null, children),
    Spin: (props: any) => React.createElement('mock-spin', props),
    Table: () => React.createElement('div', null, 'table'),
  };
});

vi.mock('@ant-design/icons', () => ({
  CheckCircleOutlined: () => null,
  CloseCircleOutlined: () => null,
  StopOutlined: () => null,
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

describe('ImportPreviewModal rollback snapshot & stage progress', () => {
  const originalStorage = globalThis.localStorage;
  let storage: Storage;

  beforeEach(() => {
    setCurrentLanguage('en-US');
    storage = createMemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
    mocks.progressHandler = null;
    mocks.confirmProductionRisk.mockReset().mockResolvedValue(true);
    mocks.previewImportFile.mockReset().mockResolvedValue({
      success: true,
      data: {
        columns: ['id'],
        totalRows: 10,
        totalRowsKnown: true,
        fileSize: 128,
        previewRows: [{ id: 1 }],
      },
    });
    mocks.dbGetColumns.mockReset().mockResolvedValue({
      success: true,
      data: [{ name: 'id', type: 'bigint' }],
    });
    mocks.importDataWithProgressOptions.mockReset();
  });

  it('shows standalone rollback checkbox off by default, persists toggle, forwards true, and renders snapshot stage detail', async () => {
    let resolveImport!: (value: any) => void;
    mocks.importDataWithProgressOptions.mockImplementation(
      () => new Promise((resolve) => { resolveImport = resolve; }),
    );
    let renderer!: ReactTestRenderer;
    try {
      await act(async () => {
        renderer = create(
          <ImportPreviewModal
            visible
            filePath="/tmp/users.csv"
            connectionId="conn-1"
            dbName="app"
            tableName="users"
            onClose={vi.fn()}
            onSuccess={vi.fn()}
          />,
        );
        await Promise.resolve();
        await Promise.resolve();
      });

      const checkbox = () => renderer.root.findByProps({
        'data-import-preview-create-rollback-snapshot': 'true',
      });
      expect(checkbox().props.checked).toBe(false);

      await act(async () => {
        checkbox().props.onChange({ target: { checked: true } });
        await Promise.resolve();
      });
      expect(checkbox().props.checked).toBe(true);
      expect(loadDataImportPreferences(storage, 'table').createRollbackSnapshot).toBe(true);

      const startButton = renderer.root.findAllByType('button').find(
        (btn) => btn.props.type === 'primary',
      );
      await act(async () => {
        startButton?.props.onClick();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(mocks.importDataWithProgressOptions).toHaveBeenCalledTimes(1);
      const sentOptions = mocks.importDataWithProgressOptions.mock.calls[0][4];
      expect(sentOptions.createRollbackSnapshot).toBe(true);

      await act(async () => {
        mocks.progressHandler?.({
          jobId: sentOptions.jobId,
          stage: 'snapshot',
          stageDetail: 'Saving rollback snapshot: users (1/1, 500 rows exported)',
          snapshotTable: 'users',
          snapshotRows: 500,
        });
        await Promise.resolve();
      });

      expect(renderer.root.findByProps({
        'data-import-progress-mode': 'indeterminate',
      })).toBeTruthy();
      expect(renderer.root.findByProps({
        'data-import-progress-stage': 'true',
      }).props.children).toBe('Saving rollback snapshot: users (1/1, 500 rows exported)');

      await act(async () => {
        resolveImport({ success: true, data: { success: 10, failed: 0, total: 10, errorLogs: [] } });
        await Promise.resolve();
      });
    } finally {
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: originalStorage });
    }
  });
});
