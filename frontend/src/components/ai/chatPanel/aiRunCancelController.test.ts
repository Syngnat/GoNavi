import { describe, expect, it, vi } from 'vitest';
import type { AIRunHarnessService } from '../aiRunHarnessClient';
import {
  findLocalStopTargetRun,
  requestCancelAgentRun,
  resolveStopTargetRun,
  resolveStopTargetRunWithStatus,
} from './aiRunCancelController';

describe('aiRunCancelController', () => {
  it('uses knownRevision directly on the first attempt and avoids extra readAgentRun when fresh', async () => {
    const AIReadAgentRun = vi.fn();
    const AIControlAgentRun = vi.fn().mockResolvedValue({
      id: 'run-1',
      sessionId: 'sess-1',
      state: 'canceling',
      revision: 5,
    });
    const onObservedSnapshot = vi.fn();
    const resolveRunRevision = vi.fn();
    const service: AIRunHarnessService = { AIReadAgentRun, AIControlAgentRun };

    const result = await requestCancelAgentRun({
      runId: 'run-1',
      sessionId: 'sess-1',
      knownRevision: 4,
      service,
      requestIdPrefix: 'agent-control',
      resolveRunRevision,
      onObservedSnapshot,
    });

    expect(result.alreadyTerminal).toBe(false);
    expect(AIReadAgentRun).not.toHaveBeenCalled();
    expect(resolveRunRevision).not.toHaveBeenCalled();
    expect(AIControlAgentRun).toHaveBeenCalledWith(expect.objectContaining({
      runId: 'run-1',
      sessionId: 'sess-1',
      action: 'cancel',
      expectedRevision: 4,
    }));
    expect(onObservedSnapshot).toHaveBeenCalledWith('run-1', 'canceling', 5);
  });

  it('refreshes live revision and retries automatically on revision_conflict in one click', async () => {
    const AIReadAgentRun = vi.fn().mockResolvedValueOnce({
      run: { id: 'run-2', sessionId: 'sess-1', state: 'running_tool', revision: 7 },
      events: [],
    });
    const AIControlAgentRun = vi.fn()
      .mockRejectedValueOnce(new Error('revision_conflict: expected 5, got 7'))
      .mockResolvedValueOnce({
        id: 'run-2',
        sessionId: 'sess-1',
        state: 'canceling',
        revision: 8,
      });
    const onObservedSnapshot = vi.fn();
    const service: AIRunHarnessService = { AIReadAgentRun, AIControlAgentRun };

    const result = await requestCancelAgentRun({
      runId: 'run-2',
      sessionId: 'sess-1',
      knownRevision: 5,
      service,
      requestIdPrefix: 'agent-control',
      resolveRunRevision: vi.fn().mockResolvedValue(5),
      onObservedSnapshot,
    });

    expect(AIReadAgentRun).toHaveBeenCalledTimes(1);
    expect(AIControlAgentRun).toHaveBeenCalledTimes(2);
    expect(AIControlAgentRun.mock.calls[0][0].expectedRevision).toBe(5);
    expect(AIControlAgentRun.mock.calls[1][0].expectedRevision).toBe(7);
    expect(result.snapshot?.state).toBe('canceling');
    expect(onObservedSnapshot).toHaveBeenCalledWith('run-2', 'canceling', 8);
  });

  it('exits without sending a second cancel when live snapshot after conflict is already terminal', async () => {
    const AIReadAgentRun = vi.fn().mockResolvedValue({
      run: { id: 'run-3', sessionId: 'sess-1', state: 'canceled', revision: 12 },
      events: [],
    });
    const AIControlAgentRun = vi.fn()
      .mockRejectedValueOnce(new Error('revision_conflict: expected 8, got 12'));
    const onObservedSnapshot = vi.fn();
    const service: AIRunHarnessService = { AIReadAgentRun, AIControlAgentRun };

    const result = await requestCancelAgentRun({
      runId: 'run-3',
      sessionId: 'sess-1',
      knownRevision: 8,
      service,
      requestIdPrefix: 'agent-control',
      resolveRunRevision: vi.fn(),
      onObservedSnapshot,
    });

    expect(result.alreadyTerminal).toBe(true);
    expect(AIControlAgentRun).toHaveBeenCalledTimes(1);
    expect(onObservedSnapshot).toHaveBeenCalledWith('run-3', 'canceled', 12);
  });

  it('discovers an active session run via AIReadAgentSession and reports confirmedIdle when terminal', async () => {
    const local = findLocalStopTargetRun(
      new Map([['run-local', { sessionId: 'sess-local', state: 'running_tool', revision: 3 }]]),
      'sess-local',
    );
    expect(local?.runId).toBe('run-local');

    const AIReadAgentSession = vi.fn().mockResolvedValueOnce({
      id: 'sess-2',
      runs: [
        { id: 'run-old', sessionId: 'sess-2', state: 'completed', revision: 3 },
        { id: 'run-live', sessionId: 'sess-2', state: 'running_tool', revision: 7 },
      ],
    });
    const target = await resolveStopTargetRun(new Map(), 'sess-2', { AIReadAgentSession });
    expect(target).toEqual({
      runId: 'run-live',
      sessionId: 'sess-2',
      state: 'running_tool',
      revision: 7,
    });

    const idleSession = await resolveStopTargetRunWithStatus(new Map(), 'sess-3', {
      AIReadAgentSession: vi.fn().mockResolvedValueOnce({
        id: 'sess-3',
        runs: [{ id: 'run-done', sessionId: 'sess-3', state: 'completed', revision: 4 }],
      }),
    });
    expect(idleSession.target).toBeNull();
    expect(idleSession.confirmedIdle).toBe(true);
    expect(idleSession.latestTerminal).toMatchObject({ runId: 'run-done', state: 'completed', revision: 4 });

    const failedLookup = await resolveStopTargetRunWithStatus(new Map(), 'sess-4', {
      AIReadAgentSession: vi.fn().mockRejectedValueOnce(new Error('offline')),
    });
    expect(failedLookup.target).toBeNull();
    expect(failedLookup.confirmedIdle).toBe(false);
  });
});
