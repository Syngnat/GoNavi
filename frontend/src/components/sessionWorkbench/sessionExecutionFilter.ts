export interface SessionExecutionCandidate {
  state?: string;
  detailState?: string;
  user?: string;
  statement?: string;
  queryId?: string;
  databaseOrTenant?: string;
  durationMs?: number;
}

export type SessionStateTone = 'idle' | 'active' | 'busy' | 'danger' | 'neutral';
export type SessionAnomalyKind = 'lock_wait' | 'uncommitted_tx' | 'slow_sql' | null;

export const SLOW_SESSION_THRESHOLD_MS = 5_000;

const text = (value: unknown): string => String(value ?? '').trim();

const stateIncludes = (value: string, tokens: readonly string[]): boolean => (
  tokens.some((token) => value === token || value.includes(token))
);

/** Map engine-specific session status text onto a stable color tone. */
export const sessionStateTone = (state: string | undefined): SessionStateTone => {
  const value = text(state).toLowerCase();
  if (!value) return 'neutral';
  if (stateIncludes(value, ['killed', 'killing', 'sniped', 'aborted', 'abort', 'error', 'failed'])) {
    return 'danger';
  }
  if (
    value.includes('idle in transaction')
    || stateIncludes(value, ['lock', 'locked', 'blocked', 'blocking', 'suspended'])
  ) {
    return 'busy';
  }
  if (stateIncludes(value, ['sleep', 'sleeping', 'idle', 'inactive', 'dormant', 'cached'])) {
    return 'idle';
  }
  if (stateIncludes(value, ['active', 'running', 'query', 'execute', 'executing'])) {
    return 'active';
  }
  return 'neutral';
};

const NON_EXECUTING_STATES: ReadonlySet<string> = new Set([
  'connect',
  'preconnect',
  'daemon',
  'background',
  'binlog dump',
  'binlog dump gtid',
  'binlog_dump',
  'binlog_dump_gtid',
  'statistics',
  'ping',
  'debug',
  'delayed insert',
  'init db',
  'field list',
  'refresh',
  'create db',
  'drop db',
  'close stmt',
  'reset stmt',
]);

const IN_FLIGHT_SESSION_STATES = [
  'runnable', 'pending', 'rollback', 'queued', 'planning',
  'starting', 'finishing', 'wait', 'fastpath function call',
] as const;

/**
 * Whether the engine state string represents active/in-flight request work
 * rather than idle, handshake/replication connect, background, or terminated
 * lifecycle states.
 */
export const isSessionExecuting = (state: string | undefined): boolean => {
  const value = text(state).toLowerCase();
  if (!value) return false;
  if (value.includes('idle in transaction')) return false;
  if (NON_EXECUTING_STATES.has(value)) return false;
  const tone = sessionStateTone(value);
  if (tone === 'idle' || tone === 'danger') return false;
  return tone === 'active'
    || tone === 'busy'
    || stateIncludes(value, IN_FLIGHT_SESSION_STATES);
};

const INTERNAL_SESSION_STATES: ReadonlySet<string> = new Set([
  'daemon',
  'background',
]);

const INTERNAL_SESSION_USERS: ReadonlySet<string> = new Set([
  'system user',
  'event_scheduler',
]);

/**
 * Server-internal daemon/replication/background threads (e.g. MySQL/PolarDB
 * event_scheduler and system user replication workers, SQL Server background
 * tasks). Deliberately does not match bare "system" (Oracle DBA account).
 */
export const isServerInternalSession = (
  session: SessionExecutionCandidate,
): boolean => {
  const state = text(session.state).toLowerCase();
  const user = text(session.user).toLowerCase();
  return INTERNAL_SESSION_STATES.has(state) || INTERNAL_SESSION_USERS.has(user);
};

const MASKED_STATEMENT_PLACEHOLDERS: ReadonlySet<string> = new Set([
  '<insufficient privilege>',
  '<command string not enabled>',
]);

const REPLICATION_STREAM_COMMAND = /^start_replication\b/i;

/**
 * Whether the session carries concrete execution context (a non-masked SQL
 * statement, an engine query identifier, or a permission-masked statement
 * scoped to a concrete database/tenant).
 */
export const hasExecutingSessionPayload = (
  session: SessionExecutionCandidate,
): boolean => {
  const statement = text(session.statement);
  if (REPLICATION_STREAM_COMMAND.test(statement)) return false;
  const masked = statement !== '' && MASKED_STATEMENT_PLACEHOLDERS.has(statement.toLowerCase());
  if (statement !== '' && !masked) return true;
  if (text(session.queryId) !== '') return true;
  return masked && text(session.databaseOrTenant) !== '';
};

/**
 * Full "running-only" session predicate: excludes server-internal threads,
 * unauthenticated handshake sessions, non-executing states, and sessions with
 * neither an executing SQL statement nor an active query identifier.
 */
export const isExecutingSession = (session: SessionExecutionCandidate): boolean => {
  if (isServerInternalSession(session)) return false;
  if (text(session.user).toLowerCase() === 'unauthenticated user') return false;
  // 空 state 不能直接排除：部分引擎的 listQuery 不报 state 列，
  // 但 statement 非空（如正在跑 UPDATE）说明会话确实在执行。
  if (text(session.state) !== '' && !isSessionExecuting(session.state)) return false;
  return hasExecutingSessionPayload(session);
};

const LOCK_WAIT_STATE_TOKENS = [
  'lock',
  'locked',
  'blocked',
  'blocking',
  'suspended',
  'waiting_for_resources',
  'waiting on',
] as const;

const LOCK_WAIT_DETAIL_TOKENS = [
  'lock',
  'blocked',
  'deadlock',
  'waiting for table flush',
] as const;

/**
 * Classifies sessions that require DBA triage: stalled uncommitted
 * transactions (idle in transaction), lock-wait/blocked threads, and slow
 * executing SQL (>= 5s). Server-internal daemons are always excluded.
 */
export const getSessionAnomalyKind = (
  session: SessionExecutionCandidate,
  slowThresholdMs: number = SLOW_SESSION_THRESHOLD_MS,
): SessionAnomalyKind => {
  if (isServerInternalSession(session)) return null;
  if (text(session.user).toLowerCase() === 'unauthenticated user') return null;

  const stateLower = text(session.state).toLowerCase();
  const detailLower = text(session.detailState).toLowerCase();
  if (stateLower.includes('idle in transaction')) {
    return 'uncommitted_tx';
  }
  if (
    stateIncludes(stateLower, LOCK_WAIT_STATE_TOKENS)
    || stateIncludes(detailLower, LOCK_WAIT_DETAIL_TOKENS)
  ) {
    return 'lock_wait';
  }
  const threshold = Number.isFinite(slowThresholdMs) && slowThresholdMs > 0
    ? slowThresholdMs
    : SLOW_SESSION_THRESHOLD_MS;
  if (
    isExecutingSession(session)
    && session.durationMs !== undefined
    && Number.isFinite(session.durationMs)
    && session.durationMs >= threshold
  ) {
    return 'slow_sql';
  }
  return null;
};

export const isAbnormalSession = (
  session: SessionExecutionCandidate,
  slowThresholdMs: number = SLOW_SESSION_THRESHOLD_MS,
): boolean => getSessionAnomalyKind(session, slowThresholdMs) !== null;
