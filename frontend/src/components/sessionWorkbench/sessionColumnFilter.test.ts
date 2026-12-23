import { describe, expect, it } from 'vitest';
import {
  compareSessionColumnValues,
  countSessionColumnValues,
  describeSessionColumnFilter,
  filterSessionsByColumnConditions,
  parseSessionDurationFilterMs,
  upsertSessionColumnFilter,
  type SessionColumnFilterCondition,
} from './sessionColumnFilter';
import type { DatabaseSession } from './sessionWorkbenchModel';

const translate = (key: string, params?: Record<string, unknown>): string => {
  const dict: Record<string, string> = {
    'session_workbench.state.query': '执行中',
    'session_workbench.state.sleep': '空闲',
    'session_workbench.state.daemon': '后台线程',
    'session_workbench.duration.days': `${params?.value} 天`,
    'session_workbench.duration.hours': `${params?.value} 小时`,
    'session_workbench.duration.minutes': `${params?.value} 分钟`,
    'session_workbench.duration.seconds': `${params?.value} 秒`,
    'session_workbench.duration.milliseconds': `${params?.value} 毫秒`,
    'session_workbench.value.empty': '—',
    'data_grid.filter.op.is_not_null': '不是 NULL',
    'data_grid.filter.op.not_contains': '不包含',
    'data_grid.filter.value_counts.nullish': '（NULL）',
    'data_grid.filter.value_counts.empty': '（空字符串）',
    'data_grid.filter.value_counts.mode_include': '包含所选',
    'data_grid.filter.value_counts.mode_exclude': '排除所选',
    'session_workbench.filter.chip.selected_include': `包含 ${params?.count} 项`,
    'session_workbench.filter.chip.selected_exclude': `排除 ${params?.count} 项`,
  };
  return dict[key] ?? key;
};

const sampleSessions: DatabaseSession[] = [
  {
    key: 's1',
    databaseOrTenant: '__recycle_bin__',
    sessionId: '353136376',
    statement: 'show full processlist',
    state: 'Query',
    detailState: 'starting',
    durationMs: 0,
    user: 'muyuands',
    clientHost: '172.29.214.15:51743',
  },
  {
    key: 's2',
    databaseOrTenant: undefined,
    sessionId: '5136407',
    statement: 'SHOW GLOBAL VARIABLES',
    state: 'Query',
    detailState: 'Sending data',
    durationMs: 500,
    user: 'root',
    clientHost: 'localhost',
  },
  {
    key: 's3',
    databaseOrTenant: 'shop',
    sessionId: '99',
    statement: 'UPDATE\n  orders\nSET status = 1',
    state: 'Query',
    detailState: 'Waiting for table metadata lock',
    durationMs: 12_500,
    user: 'app',
    clientHost: '10.0.1.8:44210',
  },
  {
    key: 's4',
    databaseOrTenant: 'shop',
    sessionId: '100',
    statement: undefined,
    state: 'Sleep',
    durationMs: 65_000,
    user: 'app',
    clientHost: '10.0.1.9:44211',
  },
  {
    key: 's5',
    databaseOrTenant: undefined,
    sessionId: '5',
    statement: undefined,
    state: 'Daemon',
    durationMs: undefined,
    user: 'event_scheduler',
    clientHost: 'localhost',
  },
];

describe('sessionColumnFilter', () => {
  it('filters out NULL statements via IS_NOT_NULL and excludes self processlist rows via NOT_IN valueSelection', () => {
    const nonNull = filterSessionsByColumnConditions(
      sampleSessions,
      [{ column: 'statement', op: 'IS_NOT_NULL', value: '' }],
      translate,
    );
    expect(nonNull.map((row) => row.key)).toEqual(['s1', 's2', 's3']);

    const excludedNullAndShow = filterSessionsByColumnConditions(
      sampleSessions,
      [{
        column: 'statement',
        op: 'NOT_IN',
        value: '',
        valueSelection: {
          values: ['show full processlist'],
          includeNull: true,
        },
      }],
      translate,
    );
    expect(excludedNullAndShow.map((row) => row.key)).toEqual(['s2', 's3']);
  });

  it('computes value counts including NULL counts sorted descending by frequency', () => {
    const statementCounts = countSessionColumnValues(sampleSessions, 'statement', translate);
    expect(statementCounts[0]).toEqual({
      key: 'nullish',
      display: '',
      kind: 'nullish',
      count: 2,
    });
    expect(statementCounts.map((item) => item.count)).toEqual([2, 1, 1, 1]);

    const stateCounts = countSessionColumnValues(sampleSessions, 'state', translate);
    expect(stateCounts[0]).toEqual({
      key: 'string:执行中 (Query)',
      display: '执行中 (Query)',
      kind: 'value',
      count: 3,
    });
  });

  it('matches both localized and raw engine state names for positive and negative operators', () => {
    const byLocalized = filterSessionsByColumnConditions(
      sampleSessions,
      [{ column: 'state', op: 'CONTAINS', value: '执行中' }],
      translate,
    );
    expect(byLocalized.map((row) => row.key)).toEqual(['s1', 's2', 's3']);

    const excludeSleepRaw = filterSessionsByColumnConditions(
      sampleSessions,
      [{ column: 'state', op: 'NOT_CONTAINS', value: 'sleep' }],
      translate,
    );
    expect(excludeSleepRaw.map((row) => row.key)).toEqual(['s1', 's2', 's3', 's5']);
  });

  it('parses human duration inputs and filters durationMs numerically', () => {
    expect(parseSessionDurationFilterMs('5')).toBe(5_000);
    expect(parseSessionDurationFilterMs('5s')).toBe(5_000);
    expect(parseSessionDurationFilterMs('500ms')).toBe(500);
    expect(parseSessionDurationFilterMs('2m')).toBe(120_000);
    expect(parseSessionDurationFilterMs('1.5h')).toBe(5_400_000);
    expect(parseSessionDurationFilterMs('bad')).toBeNull();

    const slowQueries = filterSessionsByColumnConditions(
      sampleSessions,
      [{ column: 'durationMs', op: '>=', value: '10s' }],
      translate,
    );
    expect(slowQueries.map((row) => row.key)).toEqual(['s3', 's4']);

    const subSecond = filterSessionsByColumnConditions(
      sampleSessions,
      [{ column: 'durationMs', op: 'BETWEEN', value: '0ms', value2: '1s' }],
      translate,
    );
    expect(subSecond.map((row) => row.key)).toEqual(['s1', 's2']);
  });

  it('matches multiline SQL statements with collapsed whitespace', () => {
    const matched = filterSessionsByColumnConditions(
      sampleSessions,
      [{ column: 'statement', op: 'CONTAINS', value: 'update orders set' }],
      translate,
    );
    expect(matched.map((row) => row.key)).toEqual(['s3']);
  });

  it('sorts numeric IDs and raw durations accurately', () => {
    const byId = [...sampleSessions].sort((left, right) => (
      compareSessionColumnValues(left, right, 'sessionId', translate)
    ));
    expect(byId.map((row) => row.sessionId)).toEqual(['5', '99', '100', '5136407', '353136376']);

    const byDurationDesc = [...sampleSessions].sort((left, right) => (
      compareSessionColumnValues(right, left, 'durationMs', translate)
    ));
    expect(byDurationDesc.map((row) => row.key)).toEqual(['s4', 's3', 's2', 's1', 's5']);
  });

  it('upserts, drops empty drafts, and formats active filter chip descriptions', () => {
    let conditions: SessionColumnFilterCondition[] = [];
    conditions = upsertSessionColumnFilter(conditions, 'statement', {
      op: 'IS_NOT_NULL',
      value: '',
    });
    expect(conditions).toHaveLength(1);
    expect(describeSessionColumnFilter(conditions[0], 'SQL', translate)).toBe('SQL: 不是 NULL');

    conditions = upsertSessionColumnFilter(conditions, 'statement', {
      op: 'NOT_IN',
      value: '',
      valueSelection: { values: ['show full processlist'], includeNull: true },
    });
    expect(conditions).toHaveLength(1);
    expect(describeSessionColumnFilter(conditions[0], 'SQL', translate)).toBe('SQL: 排除 2 项');

    // Empty CONTAINS draft clears the column condition cleanly.
    conditions = upsertSessionColumnFilter(conditions, 'statement', {
      op: 'CONTAINS',
      value: '   ',
    });
    expect(conditions).toEqual([]);
  });
});
