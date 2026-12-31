import type { ConnectionConfig } from '../../../types';
import type { DataGridColumnValueCount } from '../../../utils/dataGridClientFilter';
import {
  buildEffectiveFilterConditions,
  normalizeQuickWhereCondition,
  validateQuickWhereCondition,
} from '../../../utils/dataGridWhereFilter';
import {
  getDataSourceCapabilities,
  resolveDataSourceType,
} from '../../../utils/dataSourceCapabilities';
import {
  buildWhereSQL,
  escapeSqlStringLiteral,
  quoteIdentPart,
  quoteQualifiedIdent,
  quoteRawIdentPart,
  type FilterCondition,
} from '../../../utils/sql';
import { resolveSqlDialect } from '../../../utils/sqlDialectCore';
import { isStringLikeGridFilterColumnType } from '../core/dataGridGridFilters';

export const DEFAULT_DATABASE_VALUE_COUNTS_LIMIT = 200;

export const COLUMN_VALUE_COUNT_VALUE_ALIAS = 'gonavi_val';
export const COLUMN_VALUE_COUNT_COUNT_ALIAS = 'gonavi_cnt';
export const COLUMN_DISTINCT_COUNT_ALIAS = 'gonavi_distinct_cnt';
export const COLUMN_HAS_NULL_ALIAS = 'gonavi_has_null';

// Dialects whose GROUP BY / aggregate query dialect cannot safely run standard SQL value-count queries.
const EXCLUDED_SQL_VALUE_COUNT_TYPES = new Set([
  'sphinx',
  'iotdb',
]);

const LIKE_ESCAPE_DIALECTS = new Set([
  'sqlite',
  'duckdb',
  'mysql',
  'mariadb',
  'oceanbase',
  'postgres',
  'kingbase',
  'highgo',
  'vastbase',
  'opengauss',
  'gaussdb',
  'oracle',
  'dameng',
  'sqlserver',
  'trino',
]);

const PG_FAMILY_TYPES = new Set([
  'postgres',
  'kingbase',
  'highgo',
  'vastbase',
  'opengauss',
  'gaussdb',
  'gbase8c',
  'timescaledb',
  'cockroachdb',
  'kwdb',
]);

const MYSQL_FAMILY_TYPES = new Set([
  'mysql',
  'mariadb',
  'tidb',
  'goldendb',
  'oceanbase',
  'diros',
  'doris',
  'starrocks',
  'gbase8a',
]);

type ConnectionLike = Pick<
  ConnectionConfig,
  'type' | 'driver' | 'oceanBaseProtocol' | 'readOnly' | 'pluginWritable' | 'protection' | 'database'
> | null | undefined;

export interface BuildColumnValueCountsSqlParams {
  dbType: string;
  tableName: string;
  columnName: string;
  columnType?: string;
  otherConditions?: FilterCondition[];
  quickWhereCondition?: string;
  searchKeyword?: string;
  limit?: number;
}

export interface ParsedColumnValueCountsResult {
  items: DataGridColumnValueCount[];
  truncated: boolean;
  limit: number;
}

export const supportsDatabaseColumnValueCounts = (
  dbType: string,
  connConfig?: ConnectionLike,
): boolean => {
  const effectiveConfig: ConnectionLike = connConfig ?? (dbType ? { type: dbType } : null);
  const resolvedType = (resolveDataSourceType(effectiveConfig) || String(dbType || '').trim().toLowerCase());
  if (!resolvedType || resolvedType === 'custom' || resolvedType === 'unknown') {
    return false;
  }
  if (EXCLUDED_SQL_VALUE_COUNT_TYPES.has(resolvedType)) {
    return false;
  }
  return getDataSourceCapabilities(effectiveConfig).supportsSqlQueryExport;
};

export const collectCrossFilterConditions = (
  appliedFilterConditions: FilterCondition[] | undefined,
  currentColumnName: string,
  quickWhereCondition?: string,
): { conditions: FilterCondition[]; crossFiltered: boolean } => {
  const normalizedCol = String(currentColumnName || '');
  const otherColumnConditions = (appliedFilterConditions || []).filter((cond) => (
    cond?.enabled !== false && String(cond?.column || '') !== normalizedCol
  ));
  const normalizedQuickWhere = normalizeQuickWhereCondition(quickWhereCondition);
  const validQuickWhere = normalizedQuickWhere && validateQuickWhereCondition(normalizedQuickWhere).ok
    ? normalizedQuickWhere
    : '';
  const effective = buildEffectiveFilterConditions(otherColumnConditions, validQuickWhere);
  return {
    conditions: effective,
    crossFiltered: effective.length > 0,
  };
};

const buildCaseInsensitiveLikePattern = (dbType: string, keyword: string): string => {
  const lowered = keyword.toLowerCase();
  const dialect = resolveSqlDialect(dbType);
  const needsEscape = LIKE_ESCAPE_DIALECTS.has(dialect)
    && (/[%_\\!]/.test(lowered) || (dialect === 'sqlserver' && lowered.includes('[')));
  if (!needsEscape) {
    return `'%${escapeSqlStringLiteral(dbType, lowered)}%'`;
  }
  const special = dialect === 'sqlserver' ? /[!%_\[]/g : /[!%_]/g;
  const literal = lowered.replace(special, '!$&');
  return `'%${escapeSqlStringLiteral(dbType, literal)}%' ESCAPE '!'`;
};

const buildTextCastExpression = (
  dbType: string,
  quotedCol: string,
  columnType?: string,
): string => {
  const dialect = resolveSqlDialect(dbType);
  const isStringLike = isStringLikeGridFilterColumnType(columnType);

  if (PG_FAMILY_TYPES.has(dialect)) {
    return `LOWER(CAST(${quotedCol} AS TEXT))`;
  }
  if (dialect === 'clickhouse') {
    return `lower(toString(${quotedCol}))`;
  }
  if (dialect === 'oracle' || dialect === 'yashandb') {
    return isStringLike ? `LOWER(${quotedCol})` : `LOWER(TO_CHAR(${quotedCol}))`;
  }
  if (dialect === 'sqlserver' || dialect === 'mssql') {
    return isStringLike ? `LOWER(${quotedCol})` : `LOWER(CAST(${quotedCol} AS NVARCHAR(4000)))`;
  }
  if (MYSQL_FAMILY_TYPES.has(dialect)) {
    return isStringLike ? `LOWER(${quotedCol})` : `LOWER(CAST(${quotedCol} AS CHAR))`;
  }
  if (dialect === 'sqlite') {
    return `LOWER(CAST(${quotedCol} AS TEXT))`;
  }
  if (dialect === 'hive') {
    return `LOWER(CAST(${quotedCol} AS STRING))`;
  }
  if (dialect === 'gbase8s') {
    return isStringLike ? `LOWER(${quotedCol})` : `LOWER(CAST(${quotedCol} AS LVARCHAR(4000)))`;
  }
  if (dialect === 'dameng' || dialect === 'firebird' || dialect === 'iris' || dialect === 'cache') {
    return isStringLike ? `LOWER(${quotedCol})` : `LOWER(CAST(${quotedCol} AS VARCHAR(4000)))`;
  }
  if (dialect === 'duckdb' || dialect === 'trino' || dialect === 'presto' || dialect === 'greptimedb' || dialect === 'questdb' || dialect === 'tdengine') {
    return isStringLike ? `LOWER(${quotedCol})` : `LOWER(CAST(${quotedCol} AS VARCHAR))`;
  }
  return isStringLike ? `LOWER(${quotedCol})` : `LOWER(CAST(${quotedCol} AS VARCHAR(4000)))`;
};

const isNullKeywordMatch = (keyword: string): boolean => {
  const normalized = keyword.trim().toLowerCase();
  return normalized === 'null' || normalized === '(null)' || normalized === '（null）';
};

const buildCombinedWhereClause = ({
  dbType,
  columnName,
  columnType,
  otherConditions,
  quickWhereCondition,
  searchKeyword,
}: Pick<
  BuildColumnValueCountsSqlParams,
  'dbType' | 'columnName' | 'columnType' | 'otherConditions' | 'quickWhereCondition' | 'searchKeyword'
>): string => {
  const { conditions } = collectCrossFilterConditions(otherConditions, columnName, quickWhereCondition);
  const baseWhereSQL = buildWhereSQL(dbType, conditions);
  const trimmedKeyword = String(searchKeyword || '').trim();

  if (!trimmedKeyword) {
    return baseWhereSQL ? ` ${baseWhereSQL}` : '';
  }

  const dialect = resolveSqlDialect(dbType);
  const quotedCol = quoteRawIdentPart(dialect, columnName);
  const textExpr = buildTextCastExpression(dialect, quotedCol, columnType);
  const likePattern = buildCaseInsensitiveLikePattern(dialect, trimmedKeyword);
  const likeExpr = `${textExpr} LIKE ${likePattern}`;
  const searchExpr = isNullKeywordMatch(trimmedKeyword)
    ? `(${likeExpr} OR ${quotedCol} IS NULL)`
    : likeExpr;

  if (!baseWhereSQL) {
    return ` WHERE ${searchExpr}`;
  }
  const baseConditionBody = baseWhereSQL.replace(/^WHERE\s+/i, '').trim();
  return ` WHERE (${baseConditionBody}) AND (${searchExpr})`;
};

const applyTopLimitSQL = (
  dbType: string,
  baseSelectSQL: string,
  orderBySQL: string,
  limit: number,
): string => {
  const dialect = resolveSqlDialect(dbType);
  if (dialect === 'oracle' || dialect === 'yashandb') {
    return `SELECT * FROM (${baseSelectSQL}${orderBySQL}) WHERE ROWNUM <= ${limit}`;
  }
  if (dialect === 'sqlserver' || dialect === 'mssql' || dialect === 'iris' || dialect === 'cache') {
    return `${baseSelectSQL.replace(/^SELECT\b/i, `SELECT TOP ${limit}`)}${orderBySQL}`;
  }
  if (dialect === 'firebird') {
    return `${baseSelectSQL}${orderBySQL} ROWS 1 TO ${limit}`;
  }
  if (dialect === 'gbase8s') {
    return `${baseSelectSQL.replace(/^SELECT\b/i, `SELECT FIRST ${limit}`)}${orderBySQL}`;
  }
  return `${baseSelectSQL}${orderBySQL} LIMIT ${limit}`;
};

export const buildColumnValueCountsSQL = ({
  dbType,
  tableName,
  columnName,
  columnType,
  otherConditions,
  quickWhereCondition,
  searchKeyword,
  limit = DEFAULT_DATABASE_VALUE_COUNTS_LIMIT,
}: BuildColumnValueCountsSqlParams): string => {
  const dialect = resolveSqlDialect(dbType);
  const safeLimit = Math.max(1, Math.floor(Number(limit) || DEFAULT_DATABASE_VALUE_COUNTS_LIMIT));
  const fetchLimit = safeLimit + 1;
  const quotedTable = quoteQualifiedIdent(dialect, tableName);
  const quotedCol = quoteRawIdentPart(dialect, columnName);
  const valAlias = quoteIdentPart(dialect, COLUMN_VALUE_COUNT_VALUE_ALIAS);
  const cntAlias = quoteIdentPart(dialect, COLUMN_VALUE_COUNT_COUNT_ALIAS);
  const whereClause = buildCombinedWhereClause({
    dbType: dialect,
    columnName,
    columnType,
    otherConditions,
    quickWhereCondition,
    searchKeyword,
  });
  const baseSelectSQL = `SELECT ${quotedCol} AS ${valAlias}, COUNT(*) AS ${cntAlias} FROM ${quotedTable}${whereClause} GROUP BY ${quotedCol}`;
  const orderBySQL = ` ORDER BY COUNT(*) DESC, ${quotedCol} ASC`;
  return applyTopLimitSQL(dialect, baseSelectSQL, orderBySQL, fetchLimit);
};

export const buildColumnDistinctCountSQL = ({
  dbType,
  tableName,
  columnName,
  columnType,
  otherConditions,
  quickWhereCondition,
  searchKeyword,
}: Omit<BuildColumnValueCountsSqlParams, 'limit'>): string => {
  const dialect = resolveSqlDialect(dbType);
  const quotedTable = quoteQualifiedIdent(dialect, tableName);
  const quotedCol = quoteRawIdentPart(dialect, columnName);
  const distinctAlias = quoteIdentPart(dialect, COLUMN_DISTINCT_COUNT_ALIAS);
  const hasNullAlias = quoteIdentPart(dialect, COLUMN_HAS_NULL_ALIAS);
  const whereClause = buildCombinedWhereClause({
    dbType: dialect,
    columnName,
    columnType,
    otherConditions,
    quickWhereCondition,
    searchKeyword,
  });
  return `SELECT COUNT(DISTINCT ${quotedCol}) AS ${distinctAlias}, MAX(CASE WHEN ${quotedCol} IS NULL THEN 1 ELSE 0 END) AS ${hasNullAlias} FROM ${quotedTable}${whereClause}`;
};

const readRowFieldCaseInsensitive = (
  row: Record<string, unknown>,
  targetKey: string,
  fallbackIndex: number,
): unknown => {
  if (Object.prototype.hasOwnProperty.call(row, targetKey)) {
    return row[targetKey];
  }
  const targetLower = targetKey.toLowerCase();
  const keys = Object.keys(row);
  const matchedKey = keys.find((key) => key.toLowerCase() === targetLower);
  if (matchedKey !== undefined) {
    return row[matchedKey];
  }
  const fallbackKey = keys[fallbackIndex];
  return fallbackKey !== undefined ? row[fallbackKey] : undefined;
};

const serializeDbValueDisplay = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? String(value) : value.toISOString();
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
};

const toNonNegativeInt = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'bigint') {
    return value >= 0n ? Number(value) : null;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.trunc(parsed);
};

export const parseColumnValueCountsRows = (
  rows: unknown,
  limit = DEFAULT_DATABASE_VALUE_COUNTS_LIMIT,
): ParsedColumnValueCountsResult => {
  const safeLimit = Math.max(1, Math.floor(Number(limit) || DEFAULT_DATABASE_VALUE_COUNTS_LIMIT));
  const rawList = Array.isArray(rows) ? rows : [];
  const truncated = rawList.length > safeLimit;
  const visibleRows = truncated ? rawList.slice(0, safeLimit) : rawList;

  const merged = new Map<string, DataGridColumnValueCount>();
  visibleRows.forEach((rawRow) => {
    if (!rawRow || typeof rawRow !== 'object') return;
    const record = rawRow as Record<string, unknown>;
    const rawVal = readRowFieldCaseInsensitive(record, COLUMN_VALUE_COUNT_VALUE_ALIAS, 0);
    const rawCnt = readRowFieldCaseInsensitive(record, COLUMN_VALUE_COUNT_COUNT_ALIAS, 1);
    const count = toNonNegativeInt(rawCnt) ?? 0;

    let entry: DataGridColumnValueCount;
    if (rawVal === null || rawVal === undefined) {
      entry = { key: 'nullish', display: '', kind: 'nullish', count };
    } else if (rawVal === '') {
      entry = { key: 'empty', display: '', kind: 'empty', count };
    } else {
      const display = serializeDbValueDisplay(rawVal);
      entry = { key: `value:${display}`, display, kind: 'value', count };
    }

    const existing = merged.get(entry.key);
    if (existing) {
      existing.count += entry.count;
    } else {
      merged.set(entry.key, entry);
    }
  });

  return {
    items: Array.from(merged.values()),
    truncated,
    limit: safeLimit,
  };
};

export const parseDistinctCountRow = (rows: unknown): number | null => {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const firstRow = rows[0];
  if (!firstRow || typeof firstRow !== 'object') return null;
  const record = firstRow as Record<string, unknown>;
  const rawDistinct = readRowFieldCaseInsensitive(record, COLUMN_DISTINCT_COUNT_ALIAS, 0);
  const rawHasNull = readRowFieldCaseInsensitive(record, COLUMN_HAS_NULL_ALIAS, 1);
  const nonNullCount = toNonNegativeInt(rawDistinct);
  if (nonNullCount === null) return null;
  const hasNullCount = toNonNegativeInt(rawHasNull) ?? 0;
  return nonNullCount + (hasNullCount > 0 ? 1 : 0);
};
