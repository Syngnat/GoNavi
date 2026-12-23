import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSessionWorkbench } from './useSessionWorkbench';

const sessionRpc = vi.hoisted(() => ({
  list: vi.fn(),
  databases: vi.fn(),
  action: vi.fn(),
  batch: vi.fn(),
  state: { connections: [] as any[] },
}));

vi.mock('../../store', () => ({
  useStore: (selector: (state: unknown) => unknown) => selector(sessionRpc.state),
}));

vi.mock('./sessionWorkbenchRpc', () => ({
  listDatabaseSessions: sessionRpc.list,
  listSessionDatabases: sessionRpc.databases,
  executeDatabaseSessionAction: sessionRpc.action,
  executeDatabaseSessionActions: sessionRpc.batch,
}));

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
};

type RpcResult = {
  success?: boolean;
  message?: string;
  data?: unknown;
};

const response = (key: string): RpcResult => ({
  success: true,
  data: {
    engine: 'mysql',
    capability: {
      supported: true,
      canCancelQuery: true,
      canTerminateSession: true,
      cancelTarget: 'sessionId',
      terminateTarget: 'sessionId',
    },
    sessions: [{ key, sessionId: key, statement: 'SELECT 1' }],
  },
});

const connections = [
  {
    id: 'connection-a',
    name: 'Connection A',
    config: { id: 'connection-a', type: 'mysql', database: 'db_a' },
  },
  {
    id: 'connection-b',
    name: 'Connection B',
    config: { id: 'connection-b', type: 'mysql', database: 'db_b' },
  },
] as any[];

describe('useSessionWorkbench request scope', () => {
  let renderer: ReactTestRenderer | null = null;
  let latest!: ReturnType<typeof useSessionWorkbench>;

  const Probe = ({ initialConnectionId = 'connection-a' }: { initialConnectionId?: string }) => {
    latest = useSessionWorkbench({ initialConnectionId });
    return null;
  };

  beforeEach(() => {
    sessionRpc.state.connections = connections;
    sessionRpc.list.mockReset();
    sessionRpc.databases.mockReset();
    sessionRpc.databases.mockResolvedValue(['db_a', 'db_b']);
    sessionRpc.action.mockReset();
    sessionRpc.batch.mockReset();
    renderer = null;
  });

  afterEach(() => {
    renderer?.unmount();
    renderer = null;
  });

  const render = async () => {
    await act(async () => {
      renderer = create(<Probe />);
    });
    // Flush the initial passive effect which starts the list request.
    await act(async () => {});
  };

  it('does not let an old connection response replace the selected connection', async () => {
    const pending = new Map<string, ReturnType<typeof deferred<RpcResult>>>();
    sessionRpc.list.mockImplementation((config: { id: string }) => {
      const request = deferred<RpcResult>();
      pending.set(config.id, request);
      return request.promise;
    });

    await render();
    expect(pending.has('connection-a')).toBe(true);

    act(() => latest.setSelectedConnectionId('connection-b'));
    await act(async () => {});
    expect(pending.has('connection-b')).toBe(true);

    await act(async () => {
      pending.get('connection-b')?.resolve(response('row-b'));
    });
    await act(async () => {
      pending.get('connection-a')?.resolve(response('row-a'));
    });

    expect(latest.selectedConnectionId).toBe('connection-b');
    expect(latest.payload?.sessions[0]?.key).toBe('row-b');
  });

  it('marks an action stale and skips the old-scope refresh after switching connection', async () => {
    sessionRpc.list.mockResolvedValue(response('row-a'));
    const pendingAction = deferred<RpcResult>();
    sessionRpc.action.mockReturnValue(pendingAction.promise);

    await render();
    expect(latest.payload?.sessions[0]?.key).toBe('row-a');

    const actionPromise = latest.executeAction({
      action: 'terminateSession',
      sessionId: 'row-a',
    });

    act(() => latest.setSelectedConnectionId('connection-b'));
    await act(async () => {});
    pendingAction.resolve({ success: true, message: 'done' });
    const actionResult = await actionPromise;

    expect(actionResult.stale).toBe(true);
    expect(sessionRpc.action).toHaveBeenCalledOnce();
    // Only the new connection's automatic list request is allowed after the
    // switch; the action must not refresh connection A.
    expect(sessionRpc.list.mock.calls.map(([config]) => config.id)).toEqual([
      'connection-a',
      'connection-b',
    ]);
  });

  it('refreshes the same scope after a successful action without marking it stale', async () => {
    const pendingRefresh = deferred<RpcResult>();
    sessionRpc.list
      .mockResolvedValueOnce(response('row-a'))
      .mockReturnValueOnce(pendingRefresh.promise);
    sessionRpc.action.mockResolvedValue({ success: true, message: 'done' });

    await render();
    const actionPromise = latest.executeAction({
      action: 'terminateSession',
      sessionId: 'row-a',
    });

    await act(async () => {});
    expect(sessionRpc.list).toHaveBeenCalledTimes(2);
    await act(async () => pendingRefresh.resolve(response('row-a-after')));
    const actionResult = await actionPromise;
    expect(actionResult.stale).not.toBe(true);
    expect(latest.payload?.sessions[0]?.key).toBe('row-a-after');
  });

  it('executes one batch request and refreshes the list only once', async () => {
    sessionRpc.list
      .mockResolvedValueOnce(response('row-a'))
      .mockResolvedValueOnce(response('row-a-after'));
    sessionRpc.batch.mockResolvedValue({
      success: true,
      data: {
        total: 2,
        succeeded: 2,
        failed: 0,
        results: [
          { index: 0, success: true },
          { index: 1, success: true },
        ],
      },
    });

    await render();
    const result = await latest.executeActionBatch([
      { action: 'terminateSession', sessionId: '1' },
      { action: 'terminateSession', sessionId: '2' },
    ]);

    expect(sessionRpc.batch).toHaveBeenCalledOnce();
    expect(sessionRpc.list).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ total: 2, succeeded: 2, failed: 0 });
    expect(latest.payload?.sessions[0]?.key).toBe('row-a-after');
  });

  it('marks a batch stale and skips its refresh after a connection switch', async () => {
    sessionRpc.list.mockResolvedValue(response('row-a'));
    const pendingBatch = deferred<RpcResult>();
    sessionRpc.batch.mockReturnValue(pendingBatch.promise);

    await render();
    const batchPromise = latest.executeActionBatch([
      { action: 'terminateSession', sessionId: '1' },
    ]);
    act(() => latest.setSelectedConnectionId('connection-b'));
    await act(async () => {});
    pendingBatch.resolve({
      success: true,
      data: { total: 1, succeeded: 1, failed: 0, results: [{ index: 0, success: true }] },
    });

    await expect(batchPromise).resolves.toMatchObject({ stale: true, succeeded: 1 });
    expect(sessionRpc.list.mock.calls.map(([config]) => config.id)).toEqual([
      'connection-a',
      'connection-b',
    ]);
  });

  it('starts in all-databases mode instead of auto-filtering by connection default database', async () => {
    sessionRpc.list.mockResolvedValue(response('row-a'));
    sessionRpc.databases.mockResolvedValue(['db_a', 'db_other']);

    await render();

    // Even though connection-a defines config.database = 'db_a', opening the
    // workbench must show all server sessions (including DB = NULL / other DBs)
    // until the user explicitly chooses a database filter.
    expect(latest.databaseName).toBe('');
    expect(sessionRpc.list).toHaveBeenCalledWith(connections[0].config, '');
    expect(latest.databases).toEqual(['db_a', 'db_other']);
  });

  it('retains the server database catalog when a database filter is selected and drops stale catalogs on connection switch', async () => {
    sessionRpc.list.mockResolvedValue(response('row-a'));
    const catalogA = deferred<string[]>();
    const lateCatalogA = deferred<string[]>();
    const catalogB = deferred<string[]>();
    sessionRpc.databases
      .mockReturnValueOnce(catalogA.promise)
      .mockReturnValueOnce(lateCatalogA.promise)
      .mockReturnValueOnce(catalogB.promise);

    await render();

    act(() => latest.selectDatabase('db_a'));
    await act(async () => {});
    await act(async () => {
      catalogA.resolve(['db_a', 'db_extra']);
    });
    // Selecting a database or running a session refresh must not discard the
    // per-connection database catalog.
    expect(latest.databaseName).toBe('db_a');
    expect(latest.databases).toEqual(['db_a', 'db_extra']);

    const catalogBeforeSwitch = latest.loadDatabases();
    act(() => latest.setSelectedConnectionId('connection-b'));
    await act(async () => {});
    await act(async () => {
      catalogB.resolve(['db_b']);
      lateCatalogA.resolve(['db_a_stale']);
      await catalogBeforeSwitch;
    });

    expect(latest.selectedConnectionId).toBe('connection-b');
    expect(latest.databaseName).toBe('');
    expect(latest.databases).toEqual(['db_b']);
  });

  it('refreshes the session list when the server reports the target session already ended (rejected)', async () => {
    sessionRpc.list
      .mockResolvedValueOnce(response('row-101'))
      .mockResolvedValueOnce(response('row-alive'));
    sessionRpc.action.mockResolvedValue({
      success: false,
      message: 'target session already ended',
      data: { rejected: true },
    });

    await render();
    expect(latest.payload?.sessions[0]?.key).toBe('row-101');

    let actionResult: Awaited<ReturnType<typeof latest.executeAction>> | undefined;
    await act(async () => {
      actionResult = await latest.executeAction({
        action: 'cancelQuery',
        sessionId: '101',
      });
    });

    expect(actionResult?.success).toBe(false);
    expect(sessionRpc.list).toHaveBeenCalledTimes(2);
    expect(latest.payload?.sessions[0]?.key).toBe('row-alive');
  });

  it('defers database catalog loading until the initial session snapshot finishes', async () => {
    const initialList = deferred<RpcResult>();
    sessionRpc.list.mockReturnValueOnce(initialList.promise);
    sessionRpc.databases.mockResolvedValue(['db_a', 'db_b']);

    await render();
    expect(sessionRpc.list).toHaveBeenCalledTimes(1);
    expect(sessionRpc.databases).not.toHaveBeenCalled();

    await act(async () => {
      initialList.resolve(response('row-a'));
    });
    await act(async () => {});

    expect(sessionRpc.databases).toHaveBeenCalledTimes(1);
    expect(latest.databases).toEqual(['db_a', 'db_b']);
  });
});
