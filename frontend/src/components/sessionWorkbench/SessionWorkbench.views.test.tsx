import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => ({
  workbench: null as any,
  lockWaits: null as any,
  lockWaitOptions: null as any,
  dialogOptions: null as any,
  toolbarProps: null as any,
  tableProps: null as any,
  inspectorProps: null as any,
  activeFiltersProps: null as any,
  switchProps: null as any,
  lockPanelProps: null as any,
  batchOptions: null as any,
  batchOpen: vi.fn(),
}));

vi.mock('../../i18n/provider', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

vi.mock('antd', () => ({
  Alert: () => <div />,
  Button: ({ children, ...props }: any) => <button type="button" {...props}>{children}</button>,
  Empty: () => <div />,
  Pagination: () => null,
  Select: () => null,
  Spin: () => <div />,
  Segmented: (props: any) => {
    harness.switchProps = props;
    return null;
  },
  message: { useMessage: () => [{ success: vi.fn(), error: vi.fn(), warning: vi.fn() }, null] },
}));

vi.mock('./useSessionWorkbench', () => ({
  DEFAULT_SLOW_THRESHOLD_SECONDS: 5,
  useSessionWorkbench: () => harness.workbench,
}));

vi.mock('./useLockWaits', () => ({
  useLockWaits: (options: any) => {
    harness.lockWaitOptions = options;
    return harness.lockWaits;
  },
}));

vi.mock('./useSessionWorkbenchDialogs', () => ({
  useSessionWorkbenchDialogs: (options: any) => {
    harness.dialogOptions = options;
    return {
      chooserRow: null,
      confirmRow: null,
      confirmAction: null,
      confirmLoading: false,
      handleRowAction: vi.fn(),
      handleDirectAction: vi.fn(),
      selectAction: vi.fn(),
      closeChooser: vi.fn(),
      closeConfirmation: vi.fn(),
      handleConfirm: vi.fn(),
    };
  },
}));

vi.mock('./useSessionBatchTermination', () => ({
  useSessionBatchTermination: (options: any) => {
    harness.batchOptions = options;
    return {
      target: null,
      loading: false,
      open: harness.batchOpen,
      close: vi.fn(),
      confirm: vi.fn(),
    };
  },
}));

vi.mock('./SessionToolbar', () => ({
  default: (props: any) => {
    harness.toolbarProps = props;
    return null;
  },
}));

vi.mock('./SessionTable', () => ({
  default: (props: any) => {
    harness.tableProps = props;
    return null;
  },
}));

vi.mock('./LockWaitPanel', () => ({
  default: (props: any) => {
    harness.lockPanelProps = props;
    return null;
  },
}));

vi.mock('./SessionHeader', () => ({ default: (props: any) => <div>{props.extra}</div> }));
vi.mock('./SessionConnectionSelect', () => ({ default: () => null }));
vi.mock('./SessionSqlInspector', () => ({
  default: (props: any) => {
    harness.inspectorProps = props;
    return null;
  },
}));
vi.mock('../sessionAlerts/SessionAlertSettingsButton', () => ({ default: () => null }));
vi.mock('../sessionAlerts/SessionAlertHistoryPanel', () => ({ default: () => <div>alert-history-panel</div> }));
vi.mock('./SessionSummary', () => ({ default: () => null }));
vi.mock('./SessionActiveFiltersBar', () => ({
  default: (props: any) => {
    harness.activeFiltersProps = props;
    return null;
  },
}));
vi.mock('./SessionActionChooser', () => ({ default: () => null }));
vi.mock('./SessionBatchTerminateModal', () => ({ default: () => null }));
vi.mock('./SessionConfirmModal', () => ({ default: () => null }));

import SessionWorkbench from './SessionWorkbench';

const sessions = [
  {
    key: 'running',
    sessionId: '1',
    state: 'Query',
    statement: 'SELECT SLEEP(30)',
    databaseOrTenant: 'shop',
  },
  {
    key: 'idle',
    sessionId: '2',
    state: 'Sleep',
    statement: '',
    databaseOrTenant: 'shop',
  },
];

const buildWorkbench = (runningOnly: boolean, overrides: Record<string, unknown> = {}) => ({
  connections: [],
  selectedConnection: { id: 'c1', name: 'Local', config: { type: 'mysql' } },
  selectedConnectionId: 'c1',
  setSelectedConnectionId: vi.fn(),
  databaseName: 'shop',
  selectDatabase: vi.fn(),
  filter: '',
  setFilter: vi.fn(),
  quickSlice: runningOnly ? 'running' : 'all',
  setQuickSlice: vi.fn(),
  slowThresholdSeconds: 5,
  setSlowThresholdSeconds: vi.fn(),
  runningOnly,
  setRunningOnly: vi.fn(),
  hideEmptyStatement: false,
  setHideEmptyStatement: vi.fn(),
  columnFilters: [],
  applyColumnFilter: vi.fn(() => true),
  clearColumnFilter: vi.fn(() => true),
  clearColumnFilters: vi.fn(),
  clearAllFilters: vi.fn(),
  darkMode: false,
  databases: [],
  loadDatabases: vi.fn(),
  databasesLoading: false,
  payload: {
    engine: 'mysql',
    capability: {
      supported: true,
      canCancelQuery: true,
      canTerminateSession: true,
      terminateTarget: 'sessionId',
    },
    sessions,
  },
  loading: false,
  error: '',
  scopeRevision: 0,
  refresh: vi.fn(async () => true),
  executeAction: vi.fn(async () => ({ success: true })),
  executeActionBatch: vi.fn(async () => ({
    total: 0,
    succeeded: 0,
    failed: 0,
    results: [],
  })),
  ...overrides,
});

const buildLockWaits = () => ({
  payload: null,
  loading: false,
  error: '',
  autoRefresh: false,
  setAutoRefresh: vi.fn(),
  refresh: vi.fn(async () => true),
});

const render = (): ReactTestRenderer => {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<SessionWorkbench tab={{ connectionId: 'c1', dbName: '' }} isActive />);
  });
  return renderer;
};

describe('SessionWorkbench running-only shortcut', () => {
  beforeEach(() => {
    harness.toolbarProps = null;
    harness.tableProps = null;
    harness.inspectorProps = null;
    harness.activeFiltersProps = null;
    harness.lockPanelProps = null;
    harness.lockWaits = buildLockWaits();
    harness.batchOpen.mockReset();
  });

  it('drives the shared workbench state from the toolbar checkbox', () => {
    harness.workbench = buildWorkbench(false);
    render();

    expect(harness.toolbarProps.runningOnly).toBe(false);
    harness.toolbarProps.onRunningOnlyChange(true);
    expect(harness.workbench.setRunningOnly).toHaveBeenCalledWith(true);
  });

  it('shows only executing sessions once the shortcut is on', () => {
    harness.workbench = buildWorkbench(true);
    render();

    expect(harness.toolbarProps.runningOnly).toBe(true);
    expect(harness.tableProps.sessions.map((session: { key: string }) => session.key)).toEqual(['running']);
  });

  it('keeps suspended requests while hiding idle sessions', () => {
    harness.workbench = buildWorkbench(true, {
      payload: {
        engine: 'sqlserver',
        capability: {
          supported: true,
          canCancelQuery: false,
          canTerminateSession: true,
          terminateTarget: 'sessionId',
        },
        sessions: [
          {
            key: 'suspended',
            sessionId: '1',
            state: 'suspended',
            statement: 'SELECT 1',
            databaseOrTenant: 'shop',
          },
          {
            key: 'idle',
            sessionId: '2',
            state: 'sleeping',
            statement: '',
            databaseOrTenant: 'shop',
          },
        ],
      },
    });
    render();

    expect(harness.tableProps.sessions.map((session: { key: string }) => session.key)).toEqual(['suspended']);
  });

  it('filters out system-level and statementless connections in running-only mode', () => {
    harness.workbench = buildWorkbench(true, {
      databaseName: '',
      payload: {
        engine: 'mysql',
        capability: {
          supported: true,
          canCancelQuery: true,
          canTerminateSession: true,
          terminateTarget: 'sessionId',
        },
        sessions: [
          {
            key: 'polardb-sys-1',
            sessionId: '3260114',
            state: 'Connect',
            user: 'system user',
            durationMs: 62989200000,
          },
          {
            key: 'sys-query',
            sessionId: '945',
            state: 'Query',
            user: 'system user',
            statement: 'UPDATE repl_meta SET ts = 1',
            databaseOrTenant: 'shop',
          },
          {
            key: 'unauth',
            sessionId: '948',
            state: 'Connect',
            user: 'unauthenticated user',
          },
          {
            key: 'empty-active',
            sessionId: '949',
            state: 'active',
            user: 'omm',
          },
          {
            key: 'dameng-bg',
            sessionId: '950',
            state: 'ACTIVE',
            databaseOrTenant: 'DAMENG',
            user: 'SYS',
          },
          {
            key: 'cross-db-sql',
            sessionId: '101',
            state: 'Query',
            statement: 'SELECT * FROM shop.orders',
            user: 'analyst',
          },
          {
            key: 'oracle-sqlid',
            sessionId: '102',
            state: 'ACTIVE',
            queryId: '8f3k9m1',
            databaseOrTenant: 'SCOTT',
            user: 'SCOTT',
          },
          {
            key: 'masked-no-db',
            sessionId: '103',
            state: 'active',
            statement: '<insufficient privilege>',
            user: 'app',
          },
          {
            key: 'masked-with-db',
            sessionId: '104',
            state: 'active',
            statement: '<insufficient privilege>',
            databaseOrTenant: 'shop',
            user: 'app',
          },
        ],
      },
    });
    render();

    expect(harness.tableProps.sessions.map((session: { key: string }) => session.key))
      .toEqual(['cross-db-sql', 'oracle-sqlid', 'masked-with-db']);

    harness.tableProps = null;
    harness.workbench = buildWorkbench(true, {
      databaseName: '',
      payload: {
        engine: 'mysql',
        capability: {
          supported: true,
          canCancelQuery: true,
          canTerminateSession: true,
          terminateTarget: 'sessionId',
        },
        sessions: [
          {
            key: 'polardb-sys-1',
            sessionId: '3260114',
            state: 'Connect',
            user: 'system user',
            durationMs: 62989200000,
          },
          {
            key: 'polardb-sys-2',
            sessionId: '945',
            state: 'Connect',
            user: 'system user',
            durationMs: 1000,
          },
        ],
      },
    });
    render();

    expect(harness.tableProps.sessions).toEqual([]);
    expect(harness.toolbarProps.batchTerminateCount).toBe(0);
    expect(harness.toolbarProps.batchTerminateDisabled).toBe(true);
  });

  it('supports hideEmptyStatement, column header filters, cross-filtered value counts, and checkbox batch terminate', () => {
    harness.workbench = buildWorkbench(false, {
      databaseName: '',
      hideEmptyStatement: false,
      columnFilters: [{
        column: 'statement',
        op: 'NOT_IN',
        value: '',
        valueSelection: { values: ['show full processlist'], includeNull: true },
      }],
      payload: {
        engine: 'mysql',
        capability: {
          supported: true,
          canCancelQuery: true,
          canTerminateSession: true,
          terminateTarget: 'sessionId',
        },
        sessions: [
          { key: 'null-sleep', sessionId: '1', state: 'Sleep', statement: '' },
          { key: 'self-show', sessionId: '2', state: 'Query', statement: 'show full processlist' },
          { key: 'slow-1', sessionId: '3', state: 'Query', statement: 'SELECT * FROM big_a', durationMs: 12_000 },
          { key: 'slow-2', sessionId: '4', state: 'Query', statement: 'SELECT * FROM big_b', durationMs: 25_000 },
        ],
      },
    });
    render();

    expect(harness.tableProps.sessions.map((row: { key: string }) => row.key)).toEqual(['slow-1', 'slow-2']);
    // Column filter unlocks bulk terminate and exposes full statement value counts (excluding its own filter).
    expect(harness.toolbarProps.batchTerminateDisabled).toBe(false);
    expect(harness.toolbarProps.batchTerminateCount).toBe(2);
    const statementCounts = harness.tableProps.getColumnValueCounts('statement');
    expect(statementCounts.find((item: { kind: string }) => item.kind === 'nullish')?.count).toBe(1);
    expect(statementCounts.find((item: { display: string }) => item.display === 'show full processlist')?.count).toBe(1);

    // Selecting one specific row switches batch termination to target only that selected session.
    act(() => harness.tableProps.onSelectedRowKeysChange(['slow-2']));
    expect(harness.toolbarProps.batchTerminateCount).toBe(1);
    expect(harness.toolbarProps.batchTerminateLabel).toBe('session_workbench.batch.selected_button');
    harness.toolbarProps.onBatchTerminate();
    expect(harness.batchOpen).toHaveBeenCalledWith({
      sessions: [expect.objectContaining({ key: 'slow-2' })],
      skippedCount: 0,
      totalVisible: 1,
    });
  });

  it('hides rows with empty SQL when hideEmptyStatement is checked', () => {
    harness.workbench = buildWorkbench(false, {
      quickSlice: 'hasSql',
      hideEmptyStatement: true,
    });
    render();

    expect(harness.tableProps.sessions.map((row: { key: string }) => row.key)).toEqual(['running']);
    expect(harness.toolbarProps.batchTerminateDisabled).toBe(false);
    expect(harness.toolbarProps.batchTerminateCount).toBe(1);
  });

  it('filters abnormal sessions using customizable slowThresholdSeconds and auto-focuses bottom SQL inspector', () => {
    const abnormalRows = [
      { key: 'fast-sql', sessionId: '1', state: 'Query', statement: 'SELECT 1', durationMs: 2_000, user: 'app' },
      { key: 'slow-sql', sessionId: '2', state: 'Query', statement: 'UPDATE orders SET x=1', durationMs: 8_000, user: 'app' },
      { key: 'uncommitted', sessionId: '3', state: 'idle in transaction', statement: 'BEGIN', durationMs: 1_500, user: 'app' },
      { key: 'lock-wait', sessionId: '4', state: 'Query', detailState: 'Waiting for table metadata lock', statement: 'ALTER TABLE t ADD c INT', durationMs: 500, user: 'dba' },
      { key: 'daemon', sessionId: '5', state: 'Daemon', durationMs: 999_000, user: 'event_scheduler' },
    ];

    harness.workbench = buildWorkbench(false, {
      databaseName: '',
      quickSlice: 'abnormal',
      slowThresholdSeconds: 5,
      payload: {
        engine: 'mysql',
        capability: {
          supported: true,
          canCancelQuery: true,
          canTerminateSession: true,
          cancelTarget: 'sessionId',
          terminateTarget: 'sessionId',
        },
        sessions: abnormalRows,
      },
    });
    render();

    expect(harness.toolbarProps.sliceCounts).toEqual({
      all: 5,
      abnormal: 3,
      running: 3,
      hasSql: 4,
    });
    expect(harness.tableProps.sessions.map((row: { key: string }) => row.key))
      .toEqual(['slow-sql', 'uncommitted', 'lock-wait']);
    // First abnormal session is auto-focused in the bottom SQL inspector.
    expect(harness.inspectorProps?.session?.key).toBe('slow-sql');

    // Closing the inspector collapses it until the user clicks another row.
    act(() => harness.inspectorProps.onClose());
    harness.inspectorProps = null;
    act(() => harness.tableProps.onFocusRow(abnormalRows[2]));
    expect(harness.inspectorProps?.session?.key).toBe('uncommitted');

    // Raising slowThresholdSeconds to 10s excludes the 8s query from abnormal slice.
    harness.workbench = buildWorkbench(false, {
      databaseName: '',
      quickSlice: 'abnormal',
      slowThresholdSeconds: 10,
      payload: {
        engine: 'mysql',
        capability: {
          supported: true,
          canCancelQuery: true,
          canTerminateSession: true,
          cancelTarget: 'sessionId',
          terminateTarget: 'sessionId',
        },
        sessions: abnormalRows,
      },
    });
    render();
    expect(harness.tableProps.sessions.map((row: { key: string }) => row.key))
      .toEqual(['uncommitted', 'lock-wait']);
  });

  it('narrows rows to the selected database before applying text and run filters', () => {
    harness.workbench = buildWorkbench(true, {
      databaseName: 'shop',
      filter: 'SELECT',
      payload: {
        engine: 'mysql',
        capability: {
          supported: true,
          canCancelQuery: true,
          canTerminateSession: true,
          terminateTarget: 'sessionId',
        },
        sessions: [
          {
            key: 'shop-query',
            sessionId: '1',
            state: 'Query',
            statement: 'SELECT 1',
            databaseOrTenant: 'shop',
          },
          {
            key: 'shop-idle',
            sessionId: '2',
            state: 'Sleep',
            statement: 'SELECT 2',
            databaseOrTenant: 'shop',
          },
          {
            key: 'archive-query',
            sessionId: '3',
            state: 'Query',
            statement: 'SELECT 3',
            databaseOrTenant: 'archive',
          },
        ],
      },
    });
    render();

    expect(harness.tableProps.sessions.map((session: { key: string }) => session.key))
      .toEqual(['shop-query']);
  });

  it('does not apply a stale scope value that is absent from the database picker', () => {
    harness.workbench = buildWorkbench(false, {
      databaseName: 'service-name',
      databases: ['archive', 'shop'],
      payload: {
        engine: 'mysql',
        capability: {
          supported: true,
          canCancelQuery: true,
          canTerminateSession: true,
          terminateTarget: 'sessionId',
        },
        sessions: [
          { key: 'shop', sessionId: '1', state: 'Query', databaseOrTenant: 'shop' },
          { key: 'archive', sessionId: '2', state: 'Sleep', databaseOrTenant: 'archive' },
        ],
      },
    });
    render();

    expect(harness.tableProps.sessions.map((session: { key: string }) => session.key))
      .toEqual(['shop', 'archive']);
  });

  it('enables bulk termination only for an active filter and snapshots eligible rows', () => {
    harness.workbench = buildWorkbench(false, {
      filter: 'shop',
      payload: {
        engine: 'mysql',
        capability: {
          supported: true,
          canCancelQuery: true,
          canTerminateSession: true,
          terminateTarget: 'sessionId',
        },
        sessions: [
          ...sessions.map((item) => ({ ...item, databaseOrTenant: 'shop' })),
          {
            key: 'daemon',
            sessionId: '3',
            state: 'Daemon',
            statement: 'SELECT 1',
            databaseOrTenant: 'shop',
          },
        ],
      },
    });
    render();

    expect(harness.toolbarProps.batchTerminateCount).toBe(2);
    expect(harness.toolbarProps.batchTerminateDisabled).toBe(false);
    harness.toolbarProps.onBatchTerminate();
    expect(harness.batchOpen).toHaveBeenCalledWith({
      sessions: [
        expect.objectContaining({ key: 'running' }),
        expect.objectContaining({ key: 'idle' }),
      ],
      skippedCount: 1,
      totalVisible: 3,
    });
  });

  it('keeps bulk termination disabled until a filter is active', () => {
    harness.workbench = buildWorkbench(false);
    render();

    expect(harness.toolbarProps.batchTerminateCount).toBe(2);
    expect(harness.toolbarProps.batchTerminateDisabled).toBe(true);
    expect(harness.toolbarProps.batchTerminateHint).toBe('session_workbench.batch.requires_filter');
  });

  it('deduplicates multi-node rows in batch termination without counting duplicates as skipped', () => {
    harness.workbench = buildWorkbench(false, {
      filter: 'shop',
      payload: {
        engine: 'mysql',
        capability: {
          supported: true,
          canCancelQuery: true,
          canTerminateSession: true,
          terminateTarget: 'sessionId',
        },
        sessions: [
          { key: 'mysql::613786648::', sessionId: '613786648', state: 'Sleep', databaseOrTenant: 'shop', user: 'app' },
          { key: 'mysql::613786648::#2', sessionId: '613786648', state: 'Sleep', databaseOrTenant: 'shop', user: 'app' },
          { key: 'mysql::613798199::', sessionId: '613798199', state: 'Query', statement: 'UPDATE t SET a=1', databaseOrTenant: 'shop', user: 'app' },
          { key: 'mysql::5::', sessionId: '5', state: 'Daemon', databaseOrTenant: 'shop', user: 'event_scheduler' },
        ],
      },
    });
    render();

    expect(harness.toolbarProps.batchTerminateCount).toBe(2);
    harness.toolbarProps.onBatchTerminate();
    expect(harness.batchOpen).toHaveBeenCalledWith({
      sessions: [
        expect.objectContaining({ sessionId: '613786648' }),
        expect.objectContaining({ sessionId: '613798199' }),
      ],
      skippedCount: 1,
      totalVisible: 4,
    });
  });
});

describe('SessionWorkbench lock-wait view', () => {
  beforeEach(() => {
    harness.workbench = buildWorkbench(false);
    harness.lockWaits = buildLockWaits();
    harness.lockPanelProps = null;
  });

  it('loads lock waits only once the view is opened, for the same connection scope', () => {
    render();
    expect(harness.lockWaitOptions).toMatchObject({ enabled: false, databaseName: 'shop', active: true });
    expect(harness.lockPanelProps).toBeNull();

    act(() => harness.switchProps.onChange('lockWaits'));

    expect(harness.lockWaitOptions.enabled).toBe(true);
    expect(harness.lockWaitOptions.connection).toBe(harness.workbench.selectedConnection);
    expect(harness.lockPanelProps.sessionCapability).toBe(harness.workbench.payload.capability);
    // The text filter only narrows the session list.
    expect(harness.toolbarProps.showSessionFilters).toBe(false);
    harness.toolbarProps.onRefresh();
    expect(harness.lockWaits.refresh).toHaveBeenCalledTimes(1);
    expect(harness.workbench.refresh).not.toHaveBeenCalled();
  });

  it('re-reads blocking chains after a blocker is terminated from the lock view', async () => {
    render();
    act(() => harness.switchProps.onChange('lockWaits'));

    const request = { action: 'terminateSession', sessionId: '10' };
    await act(async () => {
      await harness.dialogOptions.workbench.executeAction(request);
    });

    expect(harness.workbench.executeAction).toHaveBeenCalledWith(request);
    expect(harness.lockWaits.refresh).toHaveBeenCalledTimes(1);
  });

  it('does not re-read lock waits for actions taken from the session list', async () => {
    render();
    await act(async () => {
      await harness.dialogOptions.workbench.executeAction({ action: 'cancelQuery', sessionId: '1' });
    });
    expect(harness.lockWaits.refresh).not.toHaveBeenCalled();
  });
});
