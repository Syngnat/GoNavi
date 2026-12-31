import {
  controlAgentRun,
  readAgentRun,
  readAgentSession,
  type AIRunHarnessService,
  type RunSnapshot,
} from '../aiRunHarnessClient';
import {
  isRevisionConflictError,
  isTerminalRunState,
  positiveRevision,
} from './aiChatPanelRunState';

export interface ActiveRunRefEntry {
  state: string;
  revision: number;
  sessionId?: string;
}

export interface StopTargetRun {
  runId: string;
  sessionId: string;
  state: string;
  revision: number;
}

export interface RequestCancelAgentRunOptions {
  runId: string;
  sessionId?: string;
  knownRevision?: unknown;
  service: AIRunHarnessService;
  requestIdPrefix: string;
  resolveRunRevision: (
    runId: string,
    knownRevision: unknown,
    service: AIRunHarnessService | undefined,
  ) => Promise<number>;
  onObservedSnapshot?: (runId: string, state: string, revision: number) => void;
  maxRevisionRetries?: number;
}

export interface RequestCancelAgentRunResult {
  snapshot?: RunSnapshot;
  alreadyTerminal: boolean;
}

export interface StopTargetResolution {
  target: StopTargetRun | null;
  confirmedIdle: boolean;
  latestTerminal?: StopTargetRun;
}

const createCancelRequestId = (prefix: string): string =>
  `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const readLiveRunSnapshot = async (
  runId: string,
  service: AIRunHarnessService,
): Promise<{ state: string; revision: number } | null> => {
  if (!service.AIReadAgentRun) return null;
  try {
    const projection = await readAgentRun({ runId, afterSequence: 0, limit: 1 }, service);
    const state = String(projection?.run?.state || '').trim();
    const revision = positiveRevision(projection?.run?.revision);
    if (!state && revision <= 0) return null;
    return { state, revision };
  } catch {
    return null;
  }
};

export const findLocalStopTargetRun = (
  activeRuns: ReadonlyMap<string, ActiveRunRefEntry>,
  sid: string,
): StopTargetRun | null => {
  const localCandidate = Array.from(activeRuns.entries())
    .reverse()
    .find(([, run]) => run.sessionId === sid && !isTerminalRunState(run.state));
  if (!localCandidate) return null;
  const [runId, run] = localCandidate;
  return {
    runId,
    sessionId: run.sessionId || sid,
    state: run.state,
    revision: positiveRevision(run.revision),
  };
};

export const resolveStopTargetRunWithStatus = async (
  activeRuns: ReadonlyMap<string, ActiveRunRefEntry>,
  sid: string,
  service: AIRunHarnessService | undefined,
): Promise<StopTargetResolution> => {
  const localTarget = findLocalStopTargetRun(activeRuns, sid);
  if (localTarget) {
    return { target: localTarget, confirmedIdle: false };
  }
  if (!sid || !service?.AIReadAgentSession) {
    return { target: null, confirmedIdle: false };
  }
  try {
    const projection = await readAgentSession({ sessionId: sid, limit: 1 }, service);
    const runs = Array.isArray(projection?.runs) ? projection.runs : [];
    const activeRun = [...runs]
      .reverse()
      .find((run) => run?.id && !isTerminalRunState(String(run.state || '').trim()));
    if (activeRun?.id) {
      return {
        target: {
          runId: String(activeRun.id),
          sessionId: String(activeRun.sessionId || sid),
          state: String(activeRun.state || 'queued').trim() || 'queued',
          revision: positiveRevision(activeRun.revision),
        },
        confirmedIdle: false,
      };
    }
    const latestRun = [...runs].reverse().find((run) => run?.id);
    const latestTerminal: StopTargetRun | undefined = latestRun?.id
      ? {
          runId: String(latestRun.id),
          sessionId: String(latestRun.sessionId || sid),
          state: String(latestRun.state || '').trim(),
          revision: positiveRevision(latestRun.revision),
        }
      : undefined;
    return { target: null, confirmedIdle: true, latestTerminal };
  } catch {
    return { target: null, confirmedIdle: false };
  }
};

export const resolveStopTargetRun = async (
  activeRuns: ReadonlyMap<string, ActiveRunRefEntry>,
  sid: string,
  service: AIRunHarnessService | undefined,
): Promise<StopTargetRun | null> => {
  const resolved = await resolveStopTargetRunWithStatus(activeRuns, sid, service);
  return resolved.target;
};

export const requestCancelAgentRun = async ({
  runId,
  sessionId,
  knownRevision,
  service,
  requestIdPrefix,
  resolveRunRevision,
  onObservedSnapshot,
  maxRevisionRetries = 2,
}: RequestCancelAgentRunOptions): Promise<RequestCancelAgentRunResult> => {
  const retries = Math.max(0, maxRevisionRetries);
  let lastError: unknown;
  const initialRevision = positiveRevision(knownRevision);

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    let expectedRevision = attempt === 0 ? initialRevision : 0;
    if (expectedRevision <= 0) {
      const live = await readLiveRunSnapshot(runId, service);
      if (live) {
        if (live.state && live.revision > 0) {
          onObservedSnapshot?.(runId, live.state, live.revision);
        }
        if (isTerminalRunState(live.state)) {
          return { alreadyTerminal: true };
        }
        if (live.revision > 0) {
          expectedRevision = live.revision;
        }
      }
      if (expectedRevision <= 0) {
        expectedRevision = await resolveRunRevision(runId, knownRevision, service);
      }
    }

    try {
      const snapshot = await controlAgentRun({
        requestId: createCancelRequestId(requestIdPrefix),
        runId,
        sessionId,
        action: 'cancel',
        expectedRevision,
      }, service);
      const nextState = String(snapshot?.state || '').trim();
      const nextRevision = positiveRevision(snapshot?.revision);
      if (nextState && nextRevision > 0) {
        onObservedSnapshot?.(runId, nextState, nextRevision);
      }
      return {
        snapshot,
        alreadyTerminal: isTerminalRunState(nextState),
      };
    } catch (error) {
      lastError = error;
      if (!isRevisionConflictError(error) || attempt >= retries || !service.AIReadAgentRun) {
        throw error;
      }
    }
  }

  throw lastError;
};
