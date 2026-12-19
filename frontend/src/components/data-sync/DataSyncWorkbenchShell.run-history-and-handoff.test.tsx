import TestRenderer, { act } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStaticDataSyncWorkbenchGateway } from './gateway';
import {
  createDataSyncTableMapping,
  createDataSyncTaskDraft,
  reviseDataSyncTask,
  type DataSyncErrorRow,
  type DataSyncRunRecord,
} from './model';
import { createSyncTaskFromCompare, DataSyncWorkbenchShell } from './DataSyncWorkbenchShell';
import { setDataSyncHandoff } from '../../utils/dataSyncHandoff';

const modalConfirm = vi.hoisted(() => vi.fn());

vi.mock('../common/ResizableDraggableModal', () => ({
  default: Object.assign(({ children }: { children?: React.ReactNode }) => children, { confirm: modalConfirm }),
}));

const buildTask = () => {
  const draft = createDataSyncTaskDraft({
    id: 'orders-task',
    kind: 'reconcile',
    name: '订单同步',
    now: '2026-08-08T00:00:00.000Z',
  });
  return reviseDataSyncTask(draft, {
    source: {
      connectionId: 'mysql-prod',
      connectionName: 'MySQL 生产库',
      type: 'mysql',
      database: 'sales',
      schema: '',
    },
    target: {
      connectionId: 'postgres-warehouse',
      connectionName: 'PostgreSQL 数仓',
      type: 'postgres',
      database: 'warehouse',
      schema: 'ods',
    },
    mappings: [
      {
        ...createDataSyncTableMapping('orders-map', 'orders', 'ods.orders'),
        keyColumns: ['id'],
      },
    ],
  });
};

const latestConfirmation = (): {
  title: string;
  content: string;
  okText: string;
  onOk: () => Promise<void>;
} => modalConfirm.mock.calls[modalConfirm.mock.calls.length - 1]![0];

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
};

const flush = async (ticks = 4) => {
  await act(async () => {
    for (let i = 0; i < ticks; i += 1) {
      await Promise.resolve();
    }
  });
};

describe('DataSyncWorkbenchShell run history and handoff', () => {
  afterEach(() => {
    modalConfirm.mockReset();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('reloads the authoritative first run page after one-click direct sync', async () => {
    const task = { ...buildTask(), lifecycle: 'ready' as const };
    const runs: DataSyncRunRecord[] = Array.from({ length: 10 }, (_, index) => ({
      id: `existing-run-${index + 1}`,
      taskId: task.id,
      taskName: task.name,
      status: 'succeeded',
      trigger: 'manual',
      attempt: 1,
      resumable: false,
      message: '',
      startedAt: '2026-08-08T01:00:00.000Z',
      finishedAt: '2026-08-08T01:01:00.000Z',
      rowsRead: 1,
      rowsWritten: 1,
      rowsFailed: 0,
      throughput: 1,
      checkpoint: '',
    }));
    const gateway = createStaticDataSyncWorkbenchGateway({
      tasks: [task],
      runs,
      capabilities: {
        [task.id]: {
          level: 'full',
          canExecute: true,
          supportsAutoCreate: true,
          supportsCdc: false,
        },
      },
    });
    const renderer = TestRenderer.create(
      <DataSyncWorkbenchShell initialTasks={[task]} gateway={gateway} locale="zh-CN" />,
    );
    await flush();

    // Direct one-click sync lands in the in-tab Execution View and reloads runs.
    await act(async () => {
      renderer.root.findByProps({ 'data-studio-primary-run': 'true' }).props.onClick();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(renderer.root.findByProps({ 'data-studio-execution-view': 'true' })).toBeTruthy();

    // Switching to Runs shows the authoritative reloaded page (11 total, 10 per page).
    act(() => {
      renderer.root
        .findAllByType('button')
        .find((button) => button.children.includes('运行记录'))!
        .props.onClick();
    });
    expect(renderer.root.findByType('tbody').findAllByType('tr')).toHaveLength(10);
    expect(renderer.root.findAllByProps({ children: '共 11 条' })).toHaveLength(1);
  });

  it('keeps opened run details when refreshing a visible active run', async () => {
    const task = buildTask();
    const run: DataSyncRunRecord = {
      id: 'active-run',
      taskId: task.id,
      taskName: task.name,
      status: 'running',
      trigger: 'manual',
      attempt: 1,
      resumable: true,
      message: '',
      startedAt: '2026-08-08T01:00:00.000Z',
      finishedAt: '',
      rowsRead: 10,
      rowsWritten: 8,
      rowsFailed: 1,
      throughput: 8,
      checkpoint: 'orders:8',
    };
    const errorRow: DataSyncErrorRow = {
      id: 'active-error',
      runId: run.id,
      taskId: task.id,
      mappingId: 'orders-map',
      sourceObject: 'orders',
      reason: 'pending row error',
      payloadPreview: '{"id":8}',
      retryable: false,
      status: 'pending',
      operation: 'update',
    };
    const gateway = createStaticDataSyncWorkbenchGateway({
      tasks: [task],
      runs: [run],
      errorRowsByRun: { [run.id]: [errorRow] },
      runEventsByRun: {
        [run.id]: [{ runId: run.id, sequence: 1, type: 'error_row', message: '', payload: { id: errorRow.id }, createdAt: '' }],
      },
    });
    const renderer = TestRenderer.create(
      <DataSyncWorkbenchShell initialTasks={[task]} gateway={gateway} locale="en-US" />,
    );
    await flush();

    act(() => {
      renderer.root
        .findAllByType('button')
        .find((button) => button.children.includes('Runs'))!
        .props.onClick();
    });
    await act(async () => {
      renderer.root
        .findAllByType('button')
        .find((button) => button.children.includes('View run details'))!
        .props.onClick();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(renderer.root.findAllByProps({ children: '{"id":8}' })).toHaveLength(0);
    act(() => renderer.root.findByProps({ 'data-view-event-error': 1 }).props.onClick());
    expect(renderer.root.findAllByProps({ children: '{"id":8}' })).toHaveLength(1);

    await act(async () => {
      renderer.root
        .findAllByType('button')
        .find((button) => button.children.includes('Refresh'))!
        .props.onClick();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(renderer.root.findAllByProps({ children: '{"id":8}' })).toHaveLength(1);
    expect(renderer.root.findAllByProps({ children: 'pending row error' })).toHaveLength(1);
  });

  it('refreshes the task revision after a run starts', async () => {
    const task = { ...buildTask(), lifecycle: 'ready' as const };
    const refreshedTask = { ...task, revision: task.revision + 1 };
    const baseGateway = createStaticDataSyncWorkbenchGateway({
      tasks: [task],
      capabilities: {
        [task.id]: {
          level: 'full',
          canExecute: true,
          supportsAutoCreate: true,
          supportsCdc: false,
        },
      },
    });
    let listCount = 0;
    const gateway = {
      ...baseGateway,
      listTasks: vi.fn(async () => {
        listCount += 1;
        return listCount === 1 ? [task] : [refreshedTask];
      }),
    };
    const renderer = TestRenderer.create(
      <DataSyncWorkbenchShell initialTasks={[task]} gateway={gateway} locale="en-US" />,
    );
    await flush();

    await act(async () => {
      renderer.root.findByProps({ 'data-studio-primary-run': 'true' }).props.onClick();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(gateway.listTasks).toHaveBeenCalledTimes(2);
  });

  it('preserves edits made while the post-start task refresh is pending', async () => {
    const task = { ...buildTask(), lifecycle: 'ready' as const };
    const refreshedTask = { ...task, revision: task.revision + 1 };
    const pendingRefresh = deferred<typeof task[]>();
    const baseGateway = createStaticDataSyncWorkbenchGateway({
      tasks: [task],
      capabilities: {
        [task.id]: {
          level: 'full',
          canExecute: true,
          supportsAutoCreate: true,
          supportsCdc: false,
        },
      },
    });
    let listCount = 0;
    const gateway = {
      ...baseGateway,
      listTasks: vi.fn(() => {
        listCount += 1;
        return listCount === 1 ? Promise.resolve([task]) : pendingRefresh.promise;
      }),
    };
    const renderer = TestRenderer.create(
      <DataSyncWorkbenchShell initialTasks={[task]} gateway={gateway} locale="en-US" />,
    );
    await flush();

    await act(async () => {
      renderer.root.findByProps({ 'data-studio-primary-run': 'true' }).props.onClick();
      await Promise.resolve();
      await Promise.resolve();
    });

    // Rename the task via the Task Switcher while post-start refresh is still pending.
    act(() => {
      renderer.root.findByProps({ 'data-studio-task-trigger': 'true' }).props.onClick();
    });
    const taskName = renderer.root
      .findAllByType('input')
      .find((input) => input.props.value === task.name)!;
    act(() => taskName.props.onChange({ target: { value: 'Edited during start' } }));

    await act(async () => {
      pendingRefresh.resolve([refreshedTask]);
      await pendingRefresh.promise;
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(
      renderer.root.findAllByType('input').some(
        (input) => input.props.value === 'Edited during start',
      ),
    ).toBe(true);
    expect(renderer.root.findByProps({ 'data-dirty': 'true' })).toBeTruthy();
  });

  it('ignores stale run-detail responses after another run is selected', async () => {
    const task = buildTask();
    const runA: DataSyncRunRecord = {
      id: 'run-a', taskId: task.id, taskName: task.name, status: 'failed', trigger: 'manual',
      attempt: 1, resumable: true, message: '', startedAt: '', finishedAt: '', rowsRead: 0,
      rowsWritten: 0, rowsFailed: 1, throughput: 0, checkpoint: '',
    };
    const runB: DataSyncRunRecord = { ...runA, id: 'run-b' };
    let resolveRunA: (rows: DataSyncErrorRow[]) => void = () => undefined;
    const runARows = new Promise<DataSyncErrorRow[]>((resolve) => {
      resolveRunA = resolve;
    });
    const rowFor = (runId: string): DataSyncErrorRow => ({
      id: `error-${runId}`,
      runId,
      taskId: task.id,
      mappingId: 'orders-map',
      sourceObject: 'orders',
      reason: `failure-${runId}`,
      payloadPreview: `{"run":"${runId}"}`,
      retryable: false,
      status: 'pending',
      operation: 'insert',
    });
    const baseGateway = createStaticDataSyncWorkbenchGateway({
      tasks: [task],
      runs: [runA, runB],
      runEventsByRun: { [runB.id]: [{ runId: runB.id, sequence: 1, type: 'failed', message: '', createdAt: '' }] },
    });
    const gateway = {
      ...baseGateway,
      listErrorRows: vi.fn((runId: string) =>
        runId === runA.id ? runARows : Promise.resolve([rowFor(runId)]),
      ),
    };
    const renderer = TestRenderer.create(
      <DataSyncWorkbenchShell initialTasks={[task]} gateway={gateway} locale="en-US" />,
    );
    await flush();

    act(() => {
      renderer.root
        .findAllByType('button')
        .find((button) => button.children.includes('Runs'))!
        .props.onClick();
    });
    const detailButtons = renderer.root
      .findAllByType('button')
      .filter((button) => button.children.includes('View run details'));
    act(() => {
      detailButtons[0]!.props.onClick();
      detailButtons[1]!.props.onClick();
    });
    await flush(2);
    act(() => renderer.root.findByProps({ 'data-view-event-error': 1 }).props.onClick());
    expect(renderer.root.findAllByProps({ children: '{"run":"run-b"}' })).toHaveLength(1);

    await act(async () => {
      resolveRunA([rowFor(runA.id)]);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(renderer.root.findAllByProps({ children: '{"run":"run-b"}' })).toHaveLength(1);
    expect(renderer.root.findAllByProps({ children: '{"run":"run-a"}' })).toHaveLength(0);
  });

  it('surfaces inline blocker guard and refuses to start when silent validation is blocked', async () => {
    const task = buildTask();
    const baseGateway = createStaticDataSyncWorkbenchGateway({ tasks: [task] });
    const startTask = vi.fn(baseGateway.startTask);
    const gateway = {
      ...baseGateway,
      startTask,
      preflightTask: vi.fn(async (submitted: typeof task) => ({
        taskId: submitted.id,
        taskRevision: submitted.revision,
        taskEditEpoch: submitted.editEpoch,
        status: 'blocked' as const,
        issues: [
          {
            id: 'target-required',
            code: 'target_connection_required' as const,
            severity: 'blocker' as const,
            stage: 'endpoints' as const,
            message: 'target configuration is incomplete',
          },
        ],
        definitionHash: 'blocked-run',
        approvalRequired: false,
        approvalSatisfied: false,
        checkedAt: '2026-08-08T00:00:00.000Z',
      })),
    };
    const renderer = TestRenderer.create(
      <DataSyncWorkbenchShell initialTasks={[task]} gateway={gateway} locale="en-US" />,
    );
    await flush();

    await act(async () => {
      renderer.root.findByProps({ 'data-studio-primary-run': 'true' }).props.onClick();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(startTask).not.toHaveBeenCalled();
    expect(renderer.root.findByProps({ 'data-studio-guard': 'blockers' })).toBeTruthy();
  });

  it('prompts production write confirmation modal and starts after approval', async () => {
    const task = buildTask();
    const baseGateway = createStaticDataSyncWorkbenchGateway({
      tasks: [task],
      approvalRequiredByTask: { [task.id]: true },
      definitionHashByTask: { [task.id]: 'production-definition' },
    });
    let approved = false;
    const startTask = vi.fn(baseGateway.startTask.bind(baseGateway));
    const beginApproval = vi.fn(async (_submitted: typeof task, snapshot: { definitionHash: string }) => ({
      definitionHash: snapshot.definitionHash,
      notBefore: '2000-01-01T00:00:00.000Z',
      expiresAt: '2099-01-01T00:00:00.000Z',
    }));
    const approveTask = vi.fn(async () => {
      approved = true;
      return {
        definitionHash: 'production-definition',
        expiresAt: '2099-01-01T00:00:00.000Z',
      };
    });
    const preflightTask = vi.fn(async (submitted: typeof task) => {
      const snap = await baseGateway.preflightTask(submitted);
      return approved
        ? { ...snap, approvalRequired: false, approvalSatisfied: true }
        : snap;
    });
    const gateway = { ...baseGateway, startTask, beginApproval, approveTask, preflightTask };
    const renderer = TestRenderer.create(
      <DataSyncWorkbenchShell initialTasks={[task]} gateway={gateway} locale="en-US" />,
    );
    await flush();

    await act(async () => {
      renderer.root.findByProps({ 'data-studio-primary-run': 'true' }).props.onClick();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(startTask).not.toHaveBeenCalled();
    expect(renderer.root.findByProps({ 'data-studio-guard': 'approval' })).toBeTruthy();

    await act(async () => {
      renderer.root
        .findAllByType('button')
        .find((button) => button.children.includes('Approve & sync now'))!
        .props.onClick();
      for (let i = 0; i < 10; i += 1) {
        await Promise.resolve();
      }
    });

    expect(approveTask).toHaveBeenCalledTimes(1);
    expect(startTask).toHaveBeenCalledTimes(1);
    expect(renderer.root.findByProps({ 'data-studio-execution-view': 'true' })).toBeTruthy();
  });

  it('reuses the exact preflight candidate when approving a draft direct sync', async () => {
    vi.useFakeTimers();
    const baseNow = Date.parse('2030-01-01T00:00:00.000Z');
    vi.setSystemTime(baseNow);
    try {
      const task = buildTask();
      const baseGateway = createStaticDataSyncWorkbenchGateway({
        tasks: [task],
        approvalRequiredByTask: { [task.id]: true },
        definitionHashByTask: { [task.id]: 'production-definition' },
      });
      let approved = false;
      let firstCandidateSignature = '';
      const startTask = vi.fn(baseGateway.startTask.bind(baseGateway));
      const preflightTask = vi.fn(async (submitted: typeof task) => {
        if (!firstCandidateSignature) firstCandidateSignature = JSON.stringify(submitted);
        const snapshot = await baseGateway.preflightTask(submitted);
        return {
          ...snapshot,
          approvalRequired: !approved,
          approvalSatisfied: approved,
        };
      });
      const beginApproval = vi.fn(async (_submitted: typeof task, snapshot: { definitionHash: string }) => ({
        definitionHash: snapshot.definitionHash,
        notBefore: new Date(baseNow).toISOString(),
        expiresAt: new Date(baseNow + 120_000).toISOString(),
      }));
      const approveTask = vi.fn(async (submitted: typeof task) => {
        if (JSON.stringify(submitted) !== firstCandidateSignature) {
          throw new Error('data sync preflight: task definition changed; run preflight again');
        }
        approved = true;
        return {
          definitionHash: 'production-definition',
          expiresAt: new Date(baseNow + 600_000).toISOString(),
        };
      });
      const gateway = { ...baseGateway, startTask, preflightTask, beginApproval, approveTask };
      const renderer = TestRenderer.create(
        <DataSyncWorkbenchShell initialTasks={[task]} gateway={gateway} locale="en-US" />,
      );
      await flush(8);

      await act(async () => {
        renderer.root.findByProps({ 'data-studio-primary-run': 'true' }).props.onClick();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(renderer.root.findByProps({ 'data-studio-guard': 'approval' })).toBeTruthy();

      vi.setSystemTime(baseNow + 1_000);
      await act(async () => {
        renderer.root
          .findAllByType('button')
          .find((button) => button.children.includes('Approve & sync now'))!
          .props.onClick();
        for (let i = 0; i < 12; i += 1) await Promise.resolve();
      });

      expect(approveTask).toHaveBeenCalledTimes(1);
      expect(startTask).toHaveBeenCalledTimes(1);
      expect(renderer.root.findByProps({ 'data-studio-execution-view': 'true' })).toBeTruthy();
      act(() => renderer.unmount());
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not leave an approval guard open when the challenge cannot be created', async () => {
    const task = buildTask();
    const baseGateway = createStaticDataSyncWorkbenchGateway({
      tasks: [task],
      approvalRequiredByTask: { [task.id]: true },
    });
    const gateway = {
      ...baseGateway,
      beginApproval: vi.fn(async () => {
        throw new Error('approval service unavailable');
      }),
    };
    const renderer = TestRenderer.create(
      <DataSyncWorkbenchShell initialTasks={[task]} gateway={gateway} locale="en-US" />,
    );
    await flush();

    await act(async () => {
      renderer.root.findByProps({ 'data-studio-primary-run': 'true' }).props.onClick();
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
    });

    expect(renderer.root.findAllByProps({ 'data-studio-guard': 'approval' })).toHaveLength(0);
    expect(renderer.root.findByProps({ role: 'alert' })).toBeTruthy();
    act(() => renderer.unmount());
  });

  it('clears the approval guard when the approved start fails', async () => {
    const task = buildTask();
    const baseGateway = createStaticDataSyncWorkbenchGateway({
      tasks: [task],
      approvalRequiredByTask: { [task.id]: true },
      definitionHashByTask: { [task.id]: 'production-definition' },
    });
    let approved = false;
    const preflightTask = vi.fn(async (submitted: typeof task) => {
      const snapshot = await baseGateway.preflightTask(submitted);
      return approved
        ? { ...snapshot, approvalRequired: false, approvalSatisfied: true }
        : snapshot;
    });
    const gateway = {
      ...baseGateway,
      preflightTask,
      beginApproval: vi.fn(async (_submitted: typeof task, snapshot: { definitionHash: string }) => ({
        definitionHash: snapshot.definitionHash,
        notBefore: '2000-01-01T00:00:00.000Z',
        expiresAt: '2099-01-01T00:00:00.000Z',
      })),
      approveTask: vi.fn(async () => {
        approved = true;
        return {
          definitionHash: 'production-definition',
          expiresAt: '2099-01-01T00:00:00.000Z',
        };
      }),
      startTask: vi.fn(async () => {
        throw new Error('run start failed');
      }),
    };
    const renderer = TestRenderer.create(
      <DataSyncWorkbenchShell initialTasks={[task]} gateway={gateway} locale="en-US" />,
    );
    await flush();

    await act(async () => {
      renderer.root.findByProps({ 'data-studio-primary-run': 'true' }).props.onClick();
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
    });
    expect(renderer.root.findByProps({ 'data-studio-guard': 'approval' })).toBeTruthy();

    await act(async () => {
      renderer.root
        .findAllByType('button')
        .find((button) => button.children.includes('Approve & sync now'))!
        .props.onClick();
      for (let i = 0; i < 12; i += 1) await Promise.resolve();
    });

    expect(gateway.startTask).toHaveBeenCalledTimes(1);
    expect(renderer.root.findAllByProps({ 'data-studio-guard': 'approval' })).toHaveLength(0);
    expect(renderer.root.findByProps({ role: 'alert' })).toBeTruthy();
    act(() => renderer.unmount());
  });

  it('enables checkpoint reset only for a paused task and requires confirmation', async () => {
    const task = { ...buildTask(), lifecycle: 'paused' as const };
    const run: DataSyncRunRecord = {
      id: 'checkpoint-run',
      taskId: task.id,
      taskName: task.name,
      status: 'failed',
      trigger: 'manual',
      attempt: 1,
      resumable: true,
      message: '',
      startedAt: '2026-08-08T01:00:00.000Z',
      finishedAt: '2026-08-08T01:01:00.000Z',
      rowsRead: 10,
      rowsWritten: 10,
      rowsFailed: 0,
      throughput: 10,
      checkpoint: 'orders:10',
    };
    const baseGateway = createStaticDataSyncWorkbenchGateway({
      tasks: [task],
      runs: [run],
      checkpointsByTask: {
        [task.id]: {
          taskId: task.id,
          runId: run.id,
          kind: 'watermark',
          phase: 'batch_committed',
          cursorPreview: '{"id":10}',
          updatedAt: '2026-08-08T01:01:00.000Z',
        },
      },
    });
    const resetCheckpoint = vi.fn(baseGateway.resetCheckpoint.bind(baseGateway));
    const gateway = { ...baseGateway, resetCheckpoint };
    const renderer = TestRenderer.create(
      <DataSyncWorkbenchShell initialTasks={[task]} gateway={gateway} locale="en-US" />,
    );
    await flush();

    act(() => {
      renderer.root
        .findAllByType('button')
        .find((button) => button.children.includes('Runs'))!
        .props.onClick();
    });
    await act(async () => {
      renderer.root
        .findAllByType('button')
        .find((button) => button.children.includes('View run details'))!
        .props.onClick();
      await Promise.resolve();
      await Promise.resolve();
    });
    const resetButton = () =>
      renderer.root
        .findAllByType('button')
        .find((button) => button.children.includes('Reset checkpoint'))!;
    expect(resetButton().props.disabled).toBe(false);

    await act(async () => {
      resetButton().props.onClick();
      await Promise.resolve();
    });
    expect(latestConfirmation()).toMatchObject({
      title: 'Reset checkpoint',
      okText: 'Reset checkpoint',
      centered: true,
      closable: true,
      maskClosable: true,
    });
    expect(resetCheckpoint).not.toHaveBeenCalled();

    await act(async () => {
      resetButton().props.onClick();
      await Promise.resolve();
    });
    await act(async () => {
      await latestConfirmation().onOk();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(resetCheckpoint).toHaveBeenCalledWith(task.id, task.revision);
    expect(renderer.root.findAllByProps({ 'data-data-sync-checkpoint': 'true' })).toHaveLength(0);
  });

  it('opens a handed-off sync task directly in Studio config with source, target, and object filled', async () => {
    const compareTask = reviseDataSyncTask(
      createDataSyncTaskDraft({
        id: 'compare-handoff',
        kind: 'compare',
        compareMode: 'schema',
        name: '结构比对',
      }),
      {
        source: {
          connectionId: 'src-1',
          connectionName: '开发240',
          type: 'mysql',
          database: 'mkefu_ai_dev',
          schema: '',
        },
        target: {
          connectionId: 'tgt-1',
          connectionName: '本地',
          type: 'mysql',
          database: 'mkefu_ai_dev',
          schema: '',
        },
        mappings: [
          createDataSyncTableMapping('m1', 'mkefu_env_info', 'mkefu_env_info'),
        ],
      },
    );
    const handed = createSyncTaskFromCompare({
      compareTask,
      id: 'sync-from-compare',
      name: '结构比对 · 差异同步',
      tables: ['mkefu_env_info'],
    });
    expect(handed?.source.connectionId).toBe('src-1');
    expect(handed?.target.database).toBe('mkefu_ai_dev');
    expect(handed?.mappings.map((mapping) => mapping.sourceObject)).toEqual([
      'mkefu_env_info',
    ]);
    setDataSyncHandoff({
      task: handed!,
      stage: 'mappings',
      requestId: 'req-1',
    });
    const renderer = TestRenderer.create(
      <DataSyncWorkbenchShell
        initialTasks={[]}
        locale="zh-CN"
        workbenchFamily="sync"
        focusTaskId={handed!.id}
        focusStage="mappings"
        focusRequestId="req-1"
      />,
    );
    await flush();

    // Task switcher displays the handed-off task and object inspector shows mkefu_env_info immediately.
    expect(renderer.root.findByProps({ 'data-studio-config': 'true' })).toBeTruthy();
    const triggerText = renderer.root
      .findByProps({ 'data-studio-task-trigger': 'true' })
      .findAll((node) => typeof node.children[0] === 'string')
      .map((node) => node.children.join(''))
      .join('');
    expect(triggerText).toContain('结构比对 · 差异同步');
    expect(renderer.root.findByProps({ 'data-inspector-target-table': 'true' }).props.value).toBe(
      'mkefu_env_info',
    );
    act(() => renderer.unmount());
  });
});
