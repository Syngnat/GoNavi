/** @vitest-environment jsdom */

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSessionWorkbench } from './useSessionWorkbench';

const sessionRpc = vi.hoisted(() => ({
  list: vi.fn(),
  databases: vi.fn(),
  action: vi.fn(),
  batch: vi.fn(),
  state: {
    theme: 'light',
    connections: [
      {
        id: 'local-mysql',
        name: '本地',
        config: { id: 'local-mysql', type: 'mysql', database: '' },
      },
    ] as any[],
  },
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
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
};

const okResponse = (key: string) => ({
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

describe('useSessionWorkbench React 18 StrictMode mount', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;
  let latest!: ReturnType<typeof useSessionWorkbench>;

  const Probe = () => {
    latest = useSessionWorkbench({});
    return null;
  };

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    sessionRpc.list.mockReset();
    sessionRpc.databases.mockReset();
    sessionRpc.databases.mockResolvedValue(['mysql', 'app_db']);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount();
      });
    }
    container?.remove();
    root = null;
    container = null;
  });

  it('recovers after StrictMode mount-unmount-remount instead of spinning forever', async () => {
    const first = deferred<ReturnType<typeof okResponse>>();
    const second = deferred<ReturnType<typeof okResponse>>();
    sessionRpc.list
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);

    await act(async () => {
      root!.render(
        <React.StrictMode>
          <Probe />
        </React.StrictMode>,
      );
    });

    await act(async () => {
      first.resolve(okResponse('stale-mount-1'));
      second.resolve(okResponse('live-mount-2'));
    });
    await act(async () => {});

    expect(latest.loading).toBe(false);
    expect(latest.payload?.sessions[0]?.key).toBe('live-mount-2');
    expect(sessionRpc.list).toHaveBeenCalledTimes(2);
    expect(latest.databases).toEqual(['mysql', 'app_db']);
    expect(latest.databasesLoading).toBe(false);
  });
});
