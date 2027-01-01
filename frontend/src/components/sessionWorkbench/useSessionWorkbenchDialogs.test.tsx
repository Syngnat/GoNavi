import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useSessionWorkbenchDialogs } from './useSessionWorkbenchDialogs';

const capability = {
  supported: true,
  canCancelQuery: true,
  canTerminateSession: true,
  cancelTarget: 'sessionId' as const,
  terminateTarget: 'sessionId' as const,
};

const session = {
  key: 'mysql:101',
  sessionId: '101',
  statement: 'SHOW DATABASES',
};

describe('useSessionWorkbenchDialogs', () => {
  let renderer: ReactTestRenderer | null = null;
  let latest!: ReturnType<typeof useSessionWorkbenchDialogs>;
  const executeAction = vi.fn();
  const messageApi = {
    warning: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
  };

  const Probe = () => {
    latest = useSessionWorkbenchDialogs({
      capability,
      workbench: { executeAction },
      contextKey: 'scope-a',
      t: (key) => key,
      messageApi,
    });
    return null;
  };

  afterEach(() => {
    renderer?.unmount();
    renderer = null;
    executeAction.mockReset();
    messageApi.warning.mockReset();
    messageApi.error.mockReset();
    messageApi.success.mockReset();
  });

  const render = () => {
    act(() => {
      renderer = create(<Probe />);
    });
  };

  it('closes the confirmation dialog with a warning when the session already ended (rejected)', async () => {
    executeAction.mockResolvedValue({
      success: false,
      message: 'session already ended',
      data: { rejected: true },
    });
    render();

    act(() => latest.handleDirectAction(session, 'cancelQuery'));
    expect(latest.confirmRow?.key).toBe('mysql:101');
    expect(latest.confirmAction).toBe('cancelQuery');

    await act(async () => {
      await latest.handleConfirm();
    });

    expect(messageApi.warning).toHaveBeenCalledWith('session already ended');
    expect(messageApi.error).not.toHaveBeenCalled();
    expect(latest.confirmRow).toBeNull();
    expect(latest.confirmAction).toBeNull();
  });

  it('keeps the confirmation dialog open with an error toast on unexpected server failures', async () => {
    executeAction.mockResolvedValue({
      success: false,
      message: 'permission denied',
    });
    render();

    act(() => latest.handleDirectAction(session, 'cancelQuery'));
    await act(async () => {
      await latest.handleConfirm();
    });

    expect(messageApi.error).toHaveBeenCalledWith('permission denied');
    expect(messageApi.warning).not.toHaveBeenCalled();
    expect(latest.confirmRow?.key).toBe('mysql:101');
  });
});
