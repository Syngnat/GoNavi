import { describe, expect, it } from 'vitest';
import {
  availableSessionActions,
  buildSessionActionRequest,
  filterSessions,
  formatSessionDuration,
  getSessionAnomalyKind,
  hasExecutingSessionPayload,
  isAbnormalSession,
  isExecutingSession,
  isSessionExecuting,
  isRedisConnection,
  isServerInternalSession,
  normalizeSessionBatchActionResult,
  normalizeSessionCapability,
  normalizeSessionPayload,
  resolveSessionActionTarget,
  sessionStateTone,
  sessionConnections,
  sessionActionDisplayId,
  terminableSessions,
  truncateSessionStatement,
  type DatabaseSession,
  type SessionCapability,
} from './sessionWorkbenchModel';

const translate = (key: string, params?: Record<string, unknown>): string => (
  `${key}:${JSON.stringify(params || {})}`
);

const dualCapability: SessionCapability = {
  supported: true,
  canCancelQuery: true,
  canTerminateSession: true,
  cancelTarget: 'queryId',
  terminateTarget: 'sessionId',
};

const session: DatabaseSession = {
  key: 'mysql:42:query-42',
  databaseOrTenant: 'analytics',
  sessionId: '42',
  queryId: 'query-42',
  statement: 'SELECT * FROM orders',
  state: 'running',
  user: 'analyst',
};

describe('sessionWorkbenchModel', () => {
  it('normalizes the Wails payload without inventing identifiers', () => {
    const payload = normalizeSessionPayload({
      engine: 'postgres',
      capability: {
        supported: true,
        canCancelQuery: true,
        canTerminateSession: true,
        cancelTarget: 'sessionId',
        terminateTarget: 'sessionId',
      },
      sessions: [{
        key: 'postgres:42',
        sessionId: 42,
        queryId: null,
        durationMs: '1500',
        statement: ' SELECT 1 ',
      }],
    });

    expect(payload.sessions[0]).toMatchObject({
      key: 'postgres:42',
      sessionId: '42',
      statement: 'SELECT 1',
      durationMs: 1500,
    });
    expect(payload.sessions[0].queryId).toBeUndefined();
  });

  it('uses the adapter-declared target and never falls back across ID types', () => {
    expect(resolveSessionActionTarget(dualCapability, 'cancelQuery', session)).toBe('query-42');
    expect(resolveSessionActionTarget(dualCapability, 'terminateSession', session)).toBe('42');
    expect(resolveSessionActionTarget(
      { ...dualCapability, cancelTarget: 'queryId' },
      'cancelQuery',
      { ...session, queryId: undefined },
    )).toBe('');
  });

  it('builds both action requests with their original IDs intact', () => {
    expect(buildSessionActionRequest(dualCapability, 'cancelQuery', session)).toEqual({
      action: 'cancelQuery',
      sessionId: '42',
      queryId: 'query-42',
      instanceId: undefined,
      serialNumber: undefined,
    });
    expect(sessionActionDisplayId(dualCapability, 'terminateSession', session)).toBe('42');
  });

  it('hides actions whose required composite Oracle identifiers are incomplete', () => {
    const oracleCapability: SessionCapability = {
      supported: true,
      canCancelQuery: false,
      canTerminateSession: true,
      terminateTarget: 'sessionId',
      terminateRequiresInstanceAndSerial: true,
    };
    expect(availableSessionActions(oracleCapability, {
      ...session,
      queryId: undefined,
      instanceId: '1',
      serialNumber: undefined,
    })).toEqual([]);
    expect(availableSessionActions(oracleCapability, {
      ...session,
      queryId: undefined,
      instanceId: '1',
      serialNumber: '7',
    })).toEqual(['terminateSession']);
    expect(sessionActionDisplayId(oracleCapability, 'terminateSession', {
      ...session,
      instanceId: '1',
      serialNumber: '7',
    })).toBe('42,7,@1');
  });

  it('addresses single-instance serial engines as sid,serial for both actions', () => {
    const yashanCapability: SessionCapability = {
      supported: true,
      canCancelQuery: true,
      canTerminateSession: true,
      cancelTarget: 'sessionId',
      terminateTarget: 'sessionId',
      requiresSerial: true,
    };
    expect(availableSessionActions(yashanCapability, { ...session, queryId: undefined, serialNumber: undefined })).toEqual([]);
    const target = { ...session, queryId: undefined, serialNumber: '61' };
    expect(availableSessionActions(yashanCapability, target)).toEqual(['cancelQuery', 'terminateSession']);
    expect(sessionActionDisplayId(yashanCapability, 'cancelQuery', target)).toBe('42,61');
    expect(buildSessionActionRequest(yashanCapability, 'terminateSession', target))
      .toMatchObject({ action: 'terminateSession', sessionId: '42', serialNumber: '61' });
    expect(normalizeSessionCapability({ supported: true, requiresSerial: true }).requiresSerial).toBe(true);
  });

  it('offers no action on server-internal system sessions', () => {
    // MySQL rejects KILL on the event scheduler and system user threads.
    const scheduler = {
      key: 'mysql:5',
      sessionId: '5',
      user: 'event_scheduler',
      state: 'Daemon',
    };
    const polardbReplica = {
      key: 'polardb:3260114',
      sessionId: '3260114',
      user: 'system user',
      state: 'Connect',
    };
    const systemUserQuery = {
      key: 'mysql:945',
      sessionId: '945',
      user: 'system user',
      state: 'Query',
      statement: 'UPDATE repl_meta SET ts = 1',
      databaseOrTenant: 'shop',
    };
    const sqlServerBackground = {
      key: 'sqlserver:12',
      sessionId: '12',
      user: 'sa',
      state: 'background',
    };
    const oracleSystemAccount = {
      key: 'oracle:77',
      sessionId: '77',
      instanceId: '1',
      serialNumber: '19',
      user: 'SYSTEM',
      state: 'ACTIVE',
      statement: 'SELECT 1 FROM DUAL',
    };
    const mysqlCapability: SessionCapability = {
      ...dualCapability,
      cancelTarget: 'sessionId',
    };
    expect(isServerInternalSession(scheduler)).toBe(true);
    expect(isServerInternalSession({ ...scheduler, state: 'Sleep' })).toBe(true);
    expect(isServerInternalSession(polardbReplica)).toBe(true);
    expect(isServerInternalSession(systemUserQuery)).toBe(true);
    expect(isServerInternalSession(sqlServerBackground)).toBe(true);
    expect(isServerInternalSession(oracleSystemAccount)).toBe(false);
    expect(isServerInternalSession({ user: 'analyst', state: 'Sleep' })).toBe(false);
    expect(availableSessionActions(mysqlCapability, scheduler)).toEqual([]);
    expect(availableSessionActions(mysqlCapability, polardbReplica)).toEqual([]);
    expect(availableSessionActions(mysqlCapability, systemUserQuery)).toEqual([]);
    expect(buildSessionActionRequest(mysqlCapability, 'terminateSession', scheduler)).toBeNull();
    expect(availableSessionActions(mysqlCapability, { key: 'mysql:6', sessionId: '6', user: 'analyst', state: 'Sleep' }))
      .toEqual(['cancelQuery', 'terminateSession']);
  });

  it('selects only the filtered rows that can be terminated in bulk', () => {
    const mysqlCapability: SessionCapability = {
      ...dualCapability,
      cancelTarget: 'sessionId',
    };
    const rows: DatabaseSession[] = [
      session,
      { key: 'daemon', sessionId: '7', state: 'Daemon' },
      { key: 'system-user', sessionId: '8', user: 'system user', state: 'Connect' },
      { key: 'background', sessionId: '9', user: 'sa', state: 'background' },
      { key: 'missing-target', state: 'running' },
    ];
    expect(terminableSessions(mysqlCapability, rows).map((row) => row.key)).toEqual([session.key]);
  });

  it('normalizes partial batch action results', () => {
    expect(normalizeSessionBatchActionResult({
      total: 3,
      succeeded: 1,
      failed: 2,
      results: [
        { index: 0, success: true },
        { index: 1, success: false, message: 'gone' },
      ],
    }, 3)).toEqual({
      total: 3,
      succeeded: 1,
      failed: 2,
      results: [
        { index: 0, success: true, message: undefined },
        { index: 1, success: false, message: 'gone' },
      ],
    });
  });

  it('colors session states by lifecycle instead of one flat tag', () => {
    expect(sessionStateTone('Sleep')).toBe('idle');
    expect(sessionStateTone('idle')).toBe('idle');
    expect(sessionStateTone('idle in transaction')).toBe('busy');
    expect(sessionStateTone('Query')).toBe('active');
    expect(sessionStateTone('ACTIVE')).toBe('active');
    expect(sessionStateTone('Killed')).toBe('danger');
    expect(sessionStateTone('Daemon')).toBe('neutral');
    expect(sessionStateTone('Connect')).toBe('neutral');
    expect(sessionStateTone('preconnect')).toBe('neutral');
    expect(sessionStateTone(undefined)).toBe('neutral');
  });

  it('includes in-flight engine states in the running-only view', () => {
    for (const state of [
      'Query', 'active', 'running', 'runnable', 'suspended',
      'pending', 'rollback', 'queued', 'planning', 'WAITING',
      'waiting_for_resources', 'waiting on interconnect',
    ]) {
      expect(isSessionExecuting(state), state).toBe(true);
    }
    for (const state of [
      'Sleep', 'idle', 'idle in transaction', 'idle in transaction (aborted)',
      'Killed', 'Daemon', 'Connect', 'preconnect', 'background',
      'Binlog Dump', 'Binlog Dump GTID',
    ]) {
      expect(isSessionExecuting(state), state).toBe(false);
    }
  });

  it('requires real execution payload alongside executing state in isExecutingSession', () => {
    const payloadCases: ReadonlyArray<{
      label: string;
      session: Pick<DatabaseSession, 'statement' | 'queryId' | 'databaseOrTenant'>;
      want: boolean;
    }> = [
      { label: 'sql statement without db', session: { statement: 'SELECT 1' }, want: true },
      { label: 'queryId without statement', session: { queryId: 'sql-123' }, want: true },
      {
        label: 'insufficient privilege with database',
        session: { statement: '<insufficient privilege>', databaseOrTenant: 'shop' },
        want: true,
      },
      {
        label: 'insufficient privilege without database',
        session: { statement: '<insufficient privilege>' },
        want: false,
      },
      {
        label: 'command string not enabled without database',
        session: { statement: '<command string not enabled>' },
        want: false,
      },
      {
        label: 'PostgreSQL physical replication command',
        session: { statement: 'START_REPLICATION 0/3000000 TIMELINE 1', databaseOrTenant: 'postgres' },
        want: false,
      },
      { label: 'database only without statement or queryId', session: { databaseOrTenant: 'shop' }, want: false },
      { label: 'empty payload', session: {}, want: false },
    ];
    for (const entry of payloadCases) {
      expect(hasExecutingSessionPayload(entry.session), entry.label).toBe(entry.want);
    }

    const sessionCases: ReadonlyArray<{
      label: string;
      candidate: DatabaseSession;
      want: boolean;
    }> = [
      {
        label: 'PolarDB Connect system user replica',
        candidate: { key: '1', sessionId: '3260114', state: 'Connect', user: 'system user' },
        want: false,
      },
      {
        label: 'system user running replication SQL',
        candidate: {
          key: '2',
          sessionId: '945',
          state: 'Query',
          user: 'system user',
          statement: 'UPDATE mysql.slave_relay_log_info SET Number_of_lines = 1',
          databaseOrTenant: 'mysql',
        },
        want: false,
      },
      {
        label: 'SQL Server background thread',
        candidate: { key: '3', sessionId: '15', state: 'background', statement: 'LOG WRITER', user: 'sa' },
        want: false,
      },
      {
        label: 'unauthenticated handshake user',
        candidate: { key: '4', sessionId: '16', state: 'Query', user: 'unauthenticated user', statement: 'SELECT 1' },
        want: false,
      },
      {
        label: 'active state without statement or queryId',
        candidate: { key: '5', sessionId: '17', state: 'active', user: 'omm', databaseOrTenant: 'postgres' },
        want: false,
      },
      {
        label: 'PostgreSQL walsender starting state with START_REPLICATION',
        candidate: {
          key: '5b',
          sessionId: '21',
          state: 'starting',
          user: 'replicator',
          statement: 'START_REPLICATION 0/3000000 TIMELINE 1',
        },
        want: false,
      },
      {
        label: 'PostgreSQL walsender active state with START_REPLICATION',
        candidate: {
          key: '5c',
          sessionId: '22',
          state: 'active',
          user: 'replicator',
          statement: 'START_REPLICATION 0/3000000 TIMELINE 1',
        },
        want: false,
      },
      {
        label: 'Oracle DBA SYSTEM user with SQL',
        candidate: {
          key: '6',
          sessionId: '18',
          state: 'ACTIVE',
          user: 'SYSTEM',
          statement: 'SELECT COUNT(*) FROM big_table',
          databaseOrTenant: 'SYSTEM',
        },
        want: true,
      },
      {
        label: 'cross-database SQL without default database',
        candidate: { key: '7', sessionId: '19', state: 'Query', user: 'analyst', statement: 'SELECT * FROM shop.orders' },
        want: true,
      },
      {
        label: 'Oracle active session with sql_id only',
        candidate: { key: '8', sessionId: '20', state: 'ACTIVE', user: 'app', queryId: 'abc123', databaseOrTenant: 'app' },
        want: true,
      },
      {
        // 部分引擎的 listQuery 不报 state 列：state 为空但 statement 非空
        // （如正在跑 UPDATE）时，会话仍应算执行中，不能被「只看执行中」吞掉。
        label: 'empty state with running UPDATE statement',
        candidate: { key: '9', sessionId: '21', state: '', user: 'app', statement: 'UPDATE orders SET x=1' },
        want: true,
      },
    ];
    for (const entry of sessionCases) {
      expect(isExecutingSession(entry.candidate), entry.label).toBe(entry.want);
    }
  });

  it('classifies slow SQL, uncommitted transactions, and lock waits as abnormal sessions with configurable threshold', () => {
    const slow = { key: '1', state: 'Query', statement: 'SELECT SLEEP(8)', durationMs: 8_000, user: 'app' };
    const uncommitted = { key: '2', state: 'idle in transaction', statement: 'BEGIN', durationMs: 1_000, user: 'app' };
    const lockWait = { key: '3', state: 'Query', detailState: 'Waiting for table metadata lock', statement: 'ALTER TABLE t ADD c INT', durationMs: 300, user: 'dba' };
    const daemon = { key: '4', state: 'Daemon', durationMs: 500_000, user: 'event_scheduler' };

    expect(getSessionAnomalyKind(slow, 5_000)).toBe('slow_sql');
    expect(isAbnormalSession(slow, 10_000)).toBe(false);
    expect(getSessionAnomalyKind(uncommitted, 10_000)).toBe('uncommitted_tx');
    expect(getSessionAnomalyKind(lockWait, 10_000)).toBe('lock_wait');
    expect(isAbnormalSession(daemon, 1_000)).toBe(false);
  });

  it('filters Redis out of the shared session connection selector', () => {
    const mysql = { id: 'mysql', name: 'MySQL', config: { type: 'mysql' } } as any;
    const redis = { id: 'redis', name: 'Redis', config: { type: 'redis' } } as any;
    const customRedis = { id: 'custom', name: 'Redis custom', config: { type: 'custom', driver: 'rediss' } } as any;

    expect(isRedisConnection(redis)).toBe(true);
    expect(isRedisConnection(customRedis)).toBe(true);
    expect(sessionConnections([mysql, redis, customRedis])).toEqual([mysql]);
  });

  it('formats long durations as the two leading units instead of decimal minutes', () => {
    const unit = (key: string, params?: Record<string, unknown>): string => (
      `${params?.value}${key.split('.').pop()}`
    );
    const ms = (seconds: number): number => seconds * 1000;
    expect(formatSessionDuration(ms(4.2), unit)).toBe('4.2seconds');
    expect(formatSessionDuration(ms(90), unit)).toBe('1minutes 30seconds');
    expect(formatSessionDuration(ms(3600), unit)).toBe('1hours');
    expect(formatSessionDuration(ms(3665), unit)).toBe('1hours 1minutes');
    // 1830.8 min from the real event_scheduler row.
    expect(formatSessionDuration(1830.8 * 60_000, unit)).toBe('1days 6hours');
    expect(formatSessionDuration(ms(86_430), unit)).toBe('1days');
  });

  it('filters across the normalized list fields and formats summaries', () => {
    const other = {
      ...session,
      key: 'mysql:43',
      sessionId: '43',
      queryId: 'query-43',
      statement: 'SELECT 1',
      user: 'reader',
      clientHost: '172.29.214.15:51743',
      detailState: 'Sending data',
    };
    expect(filterSessions([session, other], 'ORDERS')).toEqual([session]);
    expect(filterSessions([session, other], '172.29.214.15')).toEqual([other]);
    expect(filterSessions([session, other], 'sending data')).toEqual([other]);
    expect(filterSessions([{ ...session, serialNumber: '99' }], '99')).toHaveLength(1);
    // SQL 语句常带换行/多空格/Tab："UPDATE\n  orders\nSET ..." 用规范化的
    // "update orders" 搜，原始 includes 匹配不到，必须按空白折叠后的文本匹配。
    expect(filterSessions([{ ...session, statement: 'UPDATE\n  orders\nSET x=1' }], 'update orders')).toHaveLength(1);
    expect(filterSessions([{ ...session, statement: 'UPDATE  orders   SET x=1' }], 'update orders set')).toHaveLength(1);
    expect(filterSessions([{ ...session, statement: 'update orders set x=1' }], 'UPDATE ORDERS')).toHaveLength(1);
    expect(truncateSessionStatement('abcdefgh', 5)).toBe('abcd…');
    expect(formatSessionDuration(1500, translate)).toContain('session_workbench.duration.seconds');
    expect(formatSessionDuration(undefined, translate)).toContain('session_workbench.value.empty');
  });

  it('disambiguates duplicate keys in normalizeSessionPayload so table reconciliation never leaks stale rows', () => {
    const payload = normalizeSessionPayload({
      engine: 'mysql',
      capability: {
        supported: true,
        canCancelQuery: true,
        canTerminateSession: true,
        cancelTarget: 'sessionId',
        terminateTarget: 'sessionId',
      },
      sessions: [
        { key: 'mysql::613786648::', sessionId: '613786648', state: 'Sleep' },
        { key: 'mysql::613786648::', sessionId: '613786648', state: 'Sleep' },
        { key: 'mysql::613786648::', sessionId: '613786648', state: 'Sleep' },
        { key: 'mysql::613786648::#2', sessionId: '613786648', state: 'Query', statement: 'SELECT 1' },
      ],
    });

    const keys = payload.sessions.map((item) => item.key);
    expect(new Set(keys).size).toBe(payload.sessions.length);
    expect(keys[0]).toBe('mysql::613786648::');
  });

  it('deduplicates multi-node rows sharing the same termination target in terminableSessions', () => {
    const mysqlCapability: SessionCapability = {
      supported: true,
      canCancelQuery: true,
      canTerminateSession: true,
      cancelTarget: 'sessionId',
      terminateTarget: 'sessionId',
    };
    const candidates: DatabaseSession[] = [
      { key: 'mysql::613786648::', sessionId: '613786648', state: 'Sleep', user: 'app' },
      { key: 'mysql::613786648::#2', sessionId: '613786648', state: 'Sleep', user: 'app' },
      { key: 'mysql::613798199::', sessionId: '613798199', state: 'Query', statement: 'UPDATE t SET a=1', user: 'app' },
    ];
    expect(terminableSessions(mysqlCapability, candidates).map((item) => item.sessionId)).toEqual([
      '613786648',
      '613798199',
    ]);

    const oracleCapability: SessionCapability = {
      supported: true,
      canCancelQuery: false,
      canTerminateSession: true,
      terminateTarget: 'sessionId',
      terminateRequiresInstanceAndSerial: true,
    };
    const oracleCandidates: DatabaseSession[] = [
      { key: 'oracle:1:42:7:', sessionId: '42', instanceId: '1', serialNumber: '7', state: 'ACTIVE', user: 'app' },
      { key: 'oracle:2:42:7:', sessionId: '42', instanceId: '2', serialNumber: '7', state: 'ACTIVE', user: 'app' },
      { key: 'oracle:1:42:7:#2', sessionId: '42', instanceId: '1', serialNumber: '7', state: 'ACTIVE', user: 'app' },
    ];
    expect(terminableSessions(oracleCapability, oracleCandidates).map((item) => `${item.instanceId}:${item.sessionId}`)).toEqual([
      '1:42',
      '2:42',
    ]);
  });
});
