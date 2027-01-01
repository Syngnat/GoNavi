import { describe, expect, it } from 'vitest';

import { collectQueryEditorRunResultSets } from './queryEditorRunResultSets';

const affected = (statementIndex: number, affectedRows = 0) => ({
  rows: [{ affectedRows }],
  columns: ['affectedRows'],
  statementIndex,
});

const rowsResult = (statementIndex: number) => ({
  rows: [{ stmt: 'SELECT 1', org_cnt: 1 }],
  columns: ['stmt', 'org_cnt'],
  statementIndex,
});

const collect = (data: any[], statements: string[], dbType = 'mysql') => collectQueryEditorRunResultSets({
  res: { data },
  queryOptions: {} as any,
  normalizedDbType: dbType,
  sourceStatements: statements,
  hasConcreteQueryResultSetData: () => true,
  executablePlans: statements.map((sql) => ({ originalSql: sql, executedSql: sql })) as any,
  isAffectedRowsResultSetData: (result?: any) => (
    Array.isArray(result?.columns)
    && result.columns.length === 1
    && result.columns[0] === 'affectedRows'
  ),
  anyLimitApplied: false,
  driver: '',
  currentConnectionId: 'conn-1',
  executionDbName: 'demo',
  executionConnectionParams: undefined,
  paramBindings: undefined,
  quotedPlaceholders: false,
  forceReadOnlyResult: true,
});

describe('collectQueryEditorRunResultSets', () => {
  it('hides the empty affected-rows tab produced by a session command', () => {
    const { nextResultSets } = collect(
      [affected(1), rowsResult(2)],
      ['SET SESSION group_concat_max_len = 16777216', 'SELECT 1'],
    );

    expect(nextResultSets).toHaveLength(1);
    expect(nextResultSets[0].sourceStatementIndex).toBe(2);
  });

  it('keeps affected rows for real DML statements', () => {
    const { nextResultSets } = collect(
      [affected(1, 3), rowsResult(2)],
      ['UPDATE t SET c = 1', 'SELECT 1'],
    );

    expect(nextResultSets).toHaveLength(2);
    expect(nextResultSets[0].columns).toEqual(['affectedRows']);
  });

  it('keeps affected rows for DDL so the structure change stays visible', () => {
    const { nextResultSets } = collect(
      [affected(1), rowsResult(2)],
      ['CREATE TABLE t (id int)', 'SELECT 1'],
    );

    expect(nextResultSets).toHaveLength(2);
  });

  it('returns no tabs for a standalone session command', () => {
    const { nextResultSets } = collect(
      [affected(1)],
      ['SET SESSION group_concat_max_len = 16777216'],
    );

    expect(nextResultSets).toHaveLength(0);
  });

  it('shows only the concrete SELECT grid for a SQL Server temp-table batch with leading/trailing affectedRows', () => {
    const batchSql = [
      'WITH tempDictionary AS (SELECT 1 AS ID)',
      'SELECT ID INTO #tempProductAbroad FROM tempDictionary',
      "SELECT '蓝冰' AS DeliveryCondition FROM #tempProductAbroad",
      'TRUNCATE TABLE #tempProductAbroad',
      'DROP TABLE #tempProductAbroad',
    ].join('\n');
    const { nextResultSets } = collectQueryEditorRunResultSets({
      res: {
        data: [
          affected(1, 360258),
          {
            rows: [{ DeliveryCondition: '蓝冰' }],
            columns: ['DeliveryCondition'],
            statementIndex: 1,
          },
          affected(1, 1),
        ],
      },
      queryOptions: {} as any,
      normalizedDbType: 'sqlserver',
      sourceStatements: [batchSql],
      hasConcreteQueryResultSetData: (result: any, messages: string[]) => (
        Boolean(result)
        && !(Array.isArray(result.columns) && result.columns.length === 1 && result.columns[0] === 'affectedRows')
        && (messages.length > 0 || (Array.isArray(result.columns) && result.columns.length > 0))
      ),
      executablePlans: [{ originalSql: batchSql, executedSql: batchSql }] as any,
      isAffectedRowsResultSetData: (result?: any) => (
        Array.isArray(result?.columns)
        && result.columns.length === 1
        && result.columns[0] === 'affectedRows'
      ),
      anyLimitApplied: false,
      driver: '',
      currentConnectionId: 'conn-1',
      executionDbName: 'LeYanERP',
      executionConnectionParams: undefined,
      paramBindings: undefined,
      quotedPlaceholders: false,
      forceReadOnlyResult: true,
    });

    expect(nextResultSets).toHaveLength(1);
    expect(nextResultSets[0].columns).toEqual(['DeliveryCondition']);
    expect(nextResultSets[0].rows).toHaveLength(1);
    expect(nextResultSets[0].rows[0].DeliveryCondition).toBe('蓝冰');
  });
});
