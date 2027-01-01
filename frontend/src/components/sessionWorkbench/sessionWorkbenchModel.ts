import type { SavedConnection } from '../../types';
import type { I18nParams } from '../../i18n/types';
import {
  SLOW_SESSION_THRESHOLD_MS,
  getSessionAnomalyKind,
  hasExecutingSessionPayload,
  isAbnormalSession,
  isExecutingSession,
  isServerInternalSession,
  isSessionExecuting,
  sessionStateTone,
  type SessionAnomalyKind,
  type SessionExecutionCandidate,
  type SessionStateTone,
} from './sessionExecutionFilter';

export {
  SLOW_SESSION_THRESHOLD_MS,
  getSessionAnomalyKind,
  hasExecutingSessionPayload,
  isAbnormalSession,
  isExecutingSession,
  isServerInternalSession,
  isSessionExecuting,
  sessionStateTone,
  type SessionAnomalyKind,
  type SessionExecutionCandidate,
  type SessionStateTone,
};

export type SessionAction = 'cancelQuery' | 'terminateSession';
export type SessionActionTarget = 'sessionId' | 'queryId';
export type SessionReasonCode = 'unsupported' | 'not_applicable' | string;
export type SessionTranslate = (key: string, params?: I18nParams) => string;

export interface SessionCapability {
  supported: boolean;
  canCancelQuery: boolean;
  canTerminateSession: boolean;
  cancelTarget?: SessionActionTarget | string;
  terminateTarget?: SessionActionTarget | string;
  terminateRequiresInstanceAndSerial?: boolean;
  /** Both actions address the session as 'sid,serial#' (e.g. YashanDB). */
  requiresSerial?: boolean;
  reasonCode?: SessionReasonCode;
}

export interface DatabaseSession {
  key: string;
  databaseOrTenant?: string;
  sessionId?: string;
  queryId?: string;
  instanceId?: string;
  serialNumber?: string;
  statement?: string;
  state?: string;
  detailState?: string;
  durationMs?: number;
  user?: string;
  clientHost?: string;
}

export interface SessionListPayload {
  engine: string;
  capability: SessionCapability;
  sessions: DatabaseSession[];
  /** Database this listing was read from; PostgreSQL-lineage servers scope here. */
  scopedDatabase: string;
}

export interface SessionActionRequest {
  action: SessionAction;
  sessionId?: string;
  queryId?: string;
  instanceId?: string;
  serialNumber?: string;
}

export interface SessionQueryResult {
  success?: boolean;
  message?: string;
  data?: unknown;
  /** The server call completed for a previous connection/database scope. */
  stale?: boolean;
}

/** True when the server reported that the target session already ended or rejected the action. */
export const isSessionActionRejectedResult = (
  result: SessionQueryResult | null | undefined,
): boolean => Boolean(
  result?.data
  && typeof result.data === 'object'
  && (result.data as { rejected?: unknown }).rejected === true,
);

export interface SessionBatchActionItemResult {
  index: number;
  success: boolean;
  message?: string;
}

export interface SessionBatchActionResult {
  total: number;
  succeeded: number;
  failed: number;
  results: SessionBatchActionItemResult[];
  stale?: boolean;
  failureMessage?: string;
}

export const SESSION_ACTIONS: readonly SessionAction[] = [
  'cancelQuery',
  'terminateSession',
];

const text = (value: unknown): string => String(value ?? '').trim();

/** Collapse runs of whitespace (newlines, tabs, multiple spaces) to one space. */
const collapseWhitespace = (value: string): string => value.replace(/\s+/g, ' ').trim();

const record = (value: unknown): Record<string, unknown> => (
  value && typeof value === 'object' ? value as Record<string, unknown> : {}
);

const booleanValue = (value: unknown): boolean => value === true;

const numberValue = (value: unknown): number | undefined => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
};

export const normalizeSessionCapability = (value: unknown): SessionCapability => {
  const source = record(value);
  return {
    supported: booleanValue(source.supported),
    canCancelQuery: booleanValue(source.canCancelQuery),
    canTerminateSession: booleanValue(source.canTerminateSession),
    cancelTarget: text(source.cancelTarget) || undefined,
    terminateTarget: text(source.terminateTarget) || undefined,
    terminateRequiresInstanceAndSerial: booleanValue(source.terminateRequiresInstanceAndSerial),
    requiresSerial: booleanValue(source.requiresSerial),
    reasonCode: text(source.reasonCode) || undefined,
  };
};

export const normalizeDatabaseSession = (value: unknown, index: number): DatabaseSession => {
  const source = record(value);
  const key = text(source.key) || `session-row-${index}`;
  return {
    key,
    databaseOrTenant: text(source.databaseOrTenant) || undefined,
    sessionId: text(source.sessionId) || undefined,
    queryId: text(source.queryId) || undefined,
    instanceId: text(source.instanceId) || undefined,
    serialNumber: text(source.serialNumber) || undefined,
    statement: text(source.statement) || undefined,
    state: text(source.state) || undefined,
    detailState: text(source.detailState) || undefined,
    durationMs: numberValue(source.durationMs),
    user: text(source.user) || undefined,
    clientHost: text(source.clientHost) || undefined,
  };
};

/** Normalize the database catalog returned by DBListSessionDatabases. */
export const normalizeSessionDatabaseNames = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const names: string[] = [];
  value.forEach((entry) => {
    const name = text(entry);
    if (name && !seen.has(name)) {
      seen.add(name);
      names.push(name);
    }
  });
  return names;
};

const deduplicateSessionKeys = (sessions: DatabaseSession[]): DatabaseSession[] => {
  if (sessions.length <= 1) return sessions;
  const seen = new Set<string>();
  const nextSeq = new Map<string, number>();
  return sessions.map((session, index) => {
    const base = text(session.key) || `session-row-${index}`;
    let candidate = base;
    if (seen.has(candidate)) {
      let seq = Math.max(2, nextSeq.get(base) ?? 2);
      while (seen.has(`${base}#${seq}`)) {
        seq += 1;
      }
      candidate = `${base}#${seq}`;
      nextSeq.set(base, seq + 1);
    } else {
      nextSeq.set(base, 2);
    }
    seen.add(candidate);
    return candidate === session.key ? session : { ...session, key: candidate };
  });
};

export const normalizeSessionPayload = (value: unknown): SessionListPayload => {
  const source = record(value);
  const rawSessions = Array.isArray(source.sessions) ? source.sessions : [];
  return {
    engine: text(source.engine),
    capability: normalizeSessionCapability(source.capability),
    sessions: deduplicateSessionKeys(rawSessions.map(normalizeDatabaseSession)),
    scopedDatabase: text(source.scopedDatabase),
  };
};

export const readSessionPayload = (result: SessionQueryResult): SessionListPayload => (
  normalizeSessionPayload(result.data)
);

export const isRedisConnection = (connection: SavedConnection): boolean => {
  const values = [connection.config?.type, connection.config?.driver]
    .map((value) => text(value).toLowerCase().replace(/[_\s-]+/g, ''));
  return values.some((value) => value === 'redis' || value === 'rediss' || value.startsWith('redis'));
};

export const sessionConnections = (connections: SavedConnection[]): SavedConnection[] => (
  connections.filter((connection) => !isRedisConnection(connection))
);

const targetForAction = (
  capability: SessionCapability,
  action: SessionAction,
): string => action === 'cancelQuery'
  ? text(capability.cancelTarget)
  : text(capability.terminateTarget);

/**
 * Resolve the exact server identifier declared by the adapter. Deliberately
 * there is no `queryId || sessionId` fallback here.
 */
export const resolveSessionActionTarget = (
  capability: SessionCapability,
  action: SessionAction,
  session: DatabaseSession,
): string => {
  const target = targetForAction(capability, action);
  if (target === 'sessionId') return text(session.sessionId);
  if (target === 'queryId') return text(session.queryId);
  return '';
};

export const canRunSessionAction = (
  capability: SessionCapability,
  action: SessionAction,
  session: DatabaseSession,
): boolean => {
  if (isServerInternalSession(session)) return false;
  const enabled = action === 'cancelQuery'
    ? capability.supported && capability.canCancelQuery
    : capability.supported && capability.canTerminateSession;
  if (!enabled || !resolveSessionActionTarget(capability, action, session)) return false;
  if (action === 'terminateSession' && capability.terminateRequiresInstanceAndSerial) {
    return Boolean(text(session.instanceId) && text(session.serialNumber));
  }
  if (capability.requiresSerial) return Boolean(text(session.serialNumber));
  return true;
};

export const availableSessionActions = (
  capability: SessionCapability,
  session: DatabaseSession,
): SessionAction[] => SESSION_ACTIONS.filter((action) => canRunSessionAction(capability, action, session));

const sessionActionTargetIdentity = (
  capability: SessionCapability,
  action: SessionAction,
  session: DatabaseSession,
): string => {
  const target = resolveSessionActionTarget(capability, action, session);
  if (!target) return '';
  if (action === 'terminateSession' && capability.terminateRequiresInstanceAndSerial) {
    return `${text(session.instanceId)}\u0000${target}\u0000${text(session.serialNumber)}`;
  }
  if (capability.requiresSerial) {
    return `${target}\u0000${text(session.serialNumber)}`;
  }
  return target;
};

export const terminableSessions = (
  capability: SessionCapability,
  sessions: DatabaseSession[],
): DatabaseSession[] => {
  const seenTargets = new Set<string>();
  return sessions.filter((session) => {
    if (!canRunSessionAction(capability, 'terminateSession', session)) return false;
    const identity = sessionActionTargetIdentity(capability, 'terminateSession', session);
    if (identity && seenTargets.has(identity)) return false;
    if (identity) seenTargets.add(identity);
    return true;
  });
};

export const normalizeSessionBatchActionResult = (
  value: unknown,
  requestedTotal: number,
): SessionBatchActionResult => {
  const source = record(value);
  const rawResults = Array.isArray(source.results) ? source.results : [];
  const results = rawResults.map((entry, fallbackIndex): SessionBatchActionItemResult => {
    const item = record(entry);
    return {
      index: numberValue(item.index) ?? fallbackIndex,
      success: booleanValue(item.success),
      message: text(item.message) || undefined,
    };
  });
  return {
    total: Math.max(0, numberValue(source.total) ?? requestedTotal),
    succeeded: Math.max(0, numberValue(source.succeeded) ?? 0),
    failed: Math.max(0, numberValue(source.failed) ?? 0),
    results,
  };
};

export const buildSessionActionRequest = (
  capability: SessionCapability,
  action: SessionAction,
  session: DatabaseSession,
): SessionActionRequest | null => {
  const target = resolveSessionActionTarget(capability, action, session);
  if (!target || !canRunSessionAction(capability, action, session)) return null;
  return {
    action,
    sessionId: session.sessionId,
    queryId: session.queryId,
    instanceId: session.instanceId,
    serialNumber: session.serialNumber,
  };
};

export const hasSessionStatement = (
  session: Pick<DatabaseSession, 'statement'>,
): boolean => text(session.statement) !== '';

export const filterSessions = (
  sessions: DatabaseSession[],
  filter: string,
  /** Localized state text, so the filter matches what the table shows. */
  stateLabel?: (state: string | undefined) => string,
): DatabaseSession[] => {
  const query = collapseWhitespace(text(filter).toLowerCase());
  if (!query) return sessions;
  return sessions.filter((session) => [
    stateLabel?.(session.state),
    session.key,
    session.databaseOrTenant,
    session.sessionId,
    session.queryId,
    session.instanceId,
    session.serialNumber,
    session.statement,
    session.state,
    session.detailState,
    session.user,
    session.clientHost,
  ].some((value) => {
    const raw = text(value).toLowerCase();
    // SQL 里换行/多空格/Tab 很常见：语句是 "UPDATE\n  orders\nSET ..." 时，
    // 用户输入规范化的 "update orders" 用原始 includes 就匹配不到。
    // 所以同时按「空白折叠后」的文本匹配。
    return raw.includes(query) || collapseWhitespace(raw).includes(query);
  }));
};

export const truncateSessionStatement = (statement: string | undefined, maxLength = 180): string => {
  const value = text(statement);
  if (value.length <= maxLength) return value;
  return `${value.slice(0, Math.max(0, maxLength - 1))}…`;
};

const LONG_DURATION_UNITS: ReadonlyArray<{ key: string; seconds: number }> = [
  { key: 'session_workbench.duration.days', seconds: 86_400 },
  { key: 'session_workbench.duration.hours', seconds: 3_600 },
  { key: 'session_workbench.duration.minutes', seconds: 60 },
  { key: 'session_workbench.duration.seconds', seconds: 1 },
];

/**
 * Durations of a minute or more read as the two most significant non-zero
 * units ("1 d 6 h", "12 min 30 s") instead of one long decimal such as
 * "1830.8 min".
 */
const formatLongSessionDuration = (
  durationMs: number,
  translate: SessionTranslate,
): string => {
  let remaining = Math.round(durationMs / 1_000);
  const parts: string[] = [];
  for (const unit of LONG_DURATION_UNITS) {
    const value = Math.floor(remaining / unit.seconds);
    remaining -= value * unit.seconds;
    if (value > 0) parts.push(translate(unit.key, { value }));
    if (parts.length === 2) break;
    // Only the unit directly below the leading one is worth showing.
    if (parts.length === 1 && value === 0) break;
  }
  return parts.join(' ');
};

export const formatSessionDuration = (
  durationMs: number | undefined,
  translate: SessionTranslate,
): string => {
  if (durationMs === undefined || !Number.isFinite(durationMs) || durationMs < 0) {
    return translate('session_workbench.value.empty');
  }
  if (durationMs >= 60_000) return formatLongSessionDuration(durationMs, translate);
  if (durationMs >= 1_000) {
    return translate('session_workbench.duration.seconds', {
      value: (durationMs / 1_000).toFixed(1),
    });
  }
  return translate('session_workbench.duration.milliseconds', {
    value: Math.round(durationMs),
  });
};

export const displaySessionValue = (
  value: string | undefined,
  translate: SessionTranslate,
): string => text(value) || translate('session_workbench.value.empty');

export const actionLabelKey = (action: SessionAction): string => action === 'cancelQuery'
  ? 'session_workbench.action.cancel_query'
  : 'session_workbench.action.terminate_session';

export const actionHelperKey = (action: SessionAction): string => action === 'cancelQuery'
  ? 'session_workbench.action.cancel_helper'
  : 'session_workbench.action.terminate_helper';

export const actionConfirmTitleKey = (action: SessionAction): string => action === 'cancelQuery'
  ? 'session_workbench.confirm.cancel_title'
  : 'session_workbench.confirm.terminate_title';

export const actionSubmitKey = (action: SessionAction): string => action === 'cancelQuery'
  ? 'session_workbench.confirm.submit_cancel'
  : 'session_workbench.confirm.submit_terminate';

export const sessionActionDisplayId = (
  capability: SessionCapability,
  action: SessionAction,
  session: DatabaseSession,
): string => {
  const target = resolveSessionActionTarget(capability, action, session);
  if (capability.requiresSerial && !(action === 'terminateSession' && capability.terminateRequiresInstanceAndSerial)) {
    const serialNumber = text(session.serialNumber);
    return target && serialNumber ? `${target},${serialNumber}` : '';
  }
  if (action !== 'terminateSession' || !capability.terminateRequiresInstanceAndSerial) {
    return target;
  }
  const instanceId = text(session.instanceId);
  const serialNumber = text(session.serialNumber);
  return target && instanceId && serialNumber
    ? `${target},${serialNumber},@${instanceId}`
    : '';
};
