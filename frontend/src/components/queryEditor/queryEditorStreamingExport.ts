import type { ConnectionConfig } from '../../types';
import { buildRpcConnectionConfig, type RpcConnectionConfig } from '../../utils/connectionRpcConfig';
import { findConnectionMutatingStatements } from '../../utils/connectionReadOnly';
import { isHiveConnectionType } from '../../utils/hiveConnection';
import { convertMongoShellToJsonCommand } from '../../utils/mongodb';
import { isSelectStatement } from '../../utils/queryAutoLimit';
import { resolveSqlDialect } from '../../utils/sqlDialect';
import {
  findSqlStatementRanges,
  resolveExecutableSql,
  stripLeadingSqlTrivia,
} from '../../utils/sqlStatementSelection';
import {
  type DataExportFileOptions,
  resolveDataExportColumns,
  resolveDataExportFileOptions,
} from '../dataExportOptions';
import type { QueryParameterAnalysisInfo } from './params/queryEditorParamsModel';
import {
  getNormalizedOffsetAtPosition,
  normalizeEditorPosition,
  normalizeExecutedSqlKey,
} from './queryEditorEditorState';
import {
  applyQueryEditorSchemaSearchPath,
  supportsQueryEditorSchemaSelection,
} from './queryEditorSchemaContext';

export interface StreamingExportColumnMeta {
  comment?: string;
  type?: string;
}

export interface QueryEditorStreamingExportRequest {
  requestId: string;
  sql: string;
  connectionId: string;
  dbName: string;
  schemaName?: string;
  connectionParamsOverride?: string;
  defaultName?: string;
  availableColumns?: string[];
  tableName?: string;
  columnMetaMap?: Record<string, StreamingExportColumnMeta>;
}

export type ResolveStreamingExportSqlResult =
  | { ok: true; sql: string; dialect: string }
  | { ok: false; messageKey: string };

type StreamingExportConnectionLike = Partial<ConnectionConfig> | null | undefined;

const MONGO_STREAM_EXPORT_COMMANDS = new Set([
  'find',
  'aggregate',
  'count',
  'distinct',
]);

const MONGO_META_KEYS = new Set([
  '$db',
  '$readpreference',
  'api',
  'apideprecationerrors',
  'apistrict',
  'comment',
  'let',
  'lsid',
  'maxtimems',
  'ordered',
  'readconcern',
  'writeconcern',
]);

export const resolveStreamingExportDialect = (config: StreamingExportConnectionLike): string => (
  String(
    resolveSqlDialect(
      String(config?.type || ''),
      String(config?.driver || ''),
      { oceanBaseProtocol: config?.oceanBaseProtocol },
    ) || '',
  ).trim().toLowerCase()
);

const mongoAggregateHasWriteStage = (command: Record<string, unknown>): boolean => {
  const pipelineEntry = Object.entries(command).find(([key]) => key.trim().toLowerCase() === 'pipeline');
  if (!Array.isArray(pipelineEntry?.[1])) return false;
  return (pipelineEntry[1] as unknown[]).some((stage) => (
    Boolean(stage)
    && typeof stage === 'object'
    && !Array.isArray(stage)
    && Object.keys(stage as Record<string, unknown>).some((key) => {
      const normalized = key.trim().toLowerCase();
      return normalized === '$out' || normalized === '$merge';
    })
  ));
};

export const normalizeMongoStreamingExportQuery = (sql: string): string | null => {
  const trimmed = String(sql || '').trim();
  if (!trimmed) return null;

  let commandText = '';
  if (trimmed.startsWith('{')) {
    commandText = trimmed;
  } else {
    const converted = convertMongoShellToJsonCommand(trimmed);
    if (converted.recognized && converted.command) {
      commandText = converted.command;
    }
  }
  if (!commandText) return null;

  try {
    const parsed = JSON.parse(commandText) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    const effectiveKeys = Object.keys(parsed)
      .map((key) => key.trim())
      .filter((key) => key !== '' && !MONGO_META_KEYS.has(key.toLowerCase()));
    const commandKey = (effectiveKeys[0] || '').toLowerCase();
    if (!MONGO_STREAM_EXPORT_COMMANDS.has(commandKey)) {
      return null;
    }
    if (commandKey === 'aggregate' && mongoAggregateHasWriteStage(parsed)) {
      return null;
    }
    return commandText;
  } catch {
    return null;
  }
};

export const resolveStreamingExportResultSql = (sql: string, dialect = ''): string => {
  const trimmed = String(sql || '').trim();
  if (!trimmed) return '';
  const normalizedDialect = String(dialect || '').trim().toLowerCase();
  if (normalizedDialect === 'mongodb') {
    const normalizedMongo = normalizeMongoStreamingExportQuery(trimmed);
    if (normalizedMongo) return normalizedMongo;
    return isSelectStatement(trimmed, normalizedDialect) ? trimmed : '';
  }
  return isSelectStatement(trimmed, normalizedDialect) ? trimmed : '';
};

export const isQueryResultSqlStreamExportable = (sql: string, dialect = ''): boolean => (
  resolveStreamingExportResultSql(sql, dialect) !== ''
);

export const hasStreamingExportQueryParameters = (
  statementSql: string,
  analysis: QueryParameterAnalysisInfo | null | undefined,
): boolean => {
  if (!analysis || !analysis.supported || !Array.isArray(analysis.parameterNames) || analysis.parameterNames.length === 0) {
    return false;
  }
  if (Array.isArray(analysis.statements) && analysis.statements.length > 0) {
    const targetKey = normalizeExecutedSqlKey(statementSql);
    const matched = analysis.statements.filter(
      (item) => normalizeExecutedSqlKey(item.text) === targetKey,
    );
    if (matched.length > 0) {
      return matched.some((item) => Array.isArray(item.parameters) && item.parameters.length > 0);
    }
    return false;
  }
  return true;
};

export const resolveQueryEditorStreamingExportSql = ({
  fullText,
  selectedText = '',
  cursorPosition,
  connectionConfig,
  parameterAnalysis,
}: {
  fullText: string;
  selectedText?: string;
  cursorPosition?: unknown;
  connectionConfig: StreamingExportConnectionLike;
  parameterAnalysis?: QueryParameterAnalysisInfo | null;
}): ResolveStreamingExportSqlResult => {
  const dialect = resolveStreamingExportDialect(connectionConfig);
  const normalizedText = String(fullText || '').replace(/\r\n/g, '\n');
  const normalizedPos = normalizeEditorPosition(cursorPosition);
  const cursorOffset = normalizedPos
    ? getNormalizedOffsetAtPosition(normalizedText, normalizedPos)
    : 0;

  const selection = resolveExecutableSql(
    normalizedText,
    cursorOffset,
    String(selectedText || ''),
    dialect,
  );
  const candidateSql = String(selection?.sql || '').trim();
  if (!candidateSql) {
    return { ok: false, messageKey: 'query_editor.message.no_executable_sql' };
  }

  const statements = findSqlStatementRanges(candidateSql, dialect)
    .map((range) => stripLeadingSqlTrivia(range.text, dialect))
    .filter((item) => item.length > 0);
  if (statements.length === 0) {
    return { ok: false, messageKey: 'query_editor.message.no_executable_sql' };
  }
  if (statements.length > 1) {
    return { ok: false, messageKey: 'query_editor.export.message.select_required' };
  }

  const singleSql = statements[0];
  let exportSql = singleSql;
  if (dialect === 'mongodb') {
    const normalizedMongo = normalizeMongoStreamingExportQuery(singleSql);
    if (normalizedMongo) {
      exportSql = normalizedMongo;
    } else if (!isSelectStatement(singleSql, dialect)) {
      return { ok: false, messageKey: 'query_editor.export.message.select_required' };
    }
  } else if (!isSelectStatement(singleSql, dialect)) {
    return { ok: false, messageKey: 'query_editor.export.message.select_required' };
  }

  if (
    connectionConfig
    && findConnectionMutatingStatements(
      {
        ...connectionConfig,
        type: String(connectionConfig.type || ''),
      },
      exportSql,
    ).length > 0
  ) {
    return { ok: false, messageKey: 'query_editor.message.connection_readonly_blocked' };
  }

  if (hasStreamingExportQueryParameters(singleSql, parameterAnalysis)) {
    return { ok: false, messageKey: 'query_editor.export.message.params_unresolved' };
  }

  return { ok: true, sql: exportSql, dialect };
};

const resolveStreamingExportColumnComments = (
  requestedColumns: string[] | undefined,
  availableColumns: string[] | undefined,
  columnMetaMap: Record<string, StreamingExportColumnMeta> | undefined,
): Record<string, string> | undefined => {
  if (!columnMetaMap) return undefined;
  const targetColumns = resolveDataExportColumns(requestedColumns, availableColumns)
    || requestedColumns
    || Object.keys(columnMetaMap);
  if (targetColumns.length === 0) return undefined;

  const lowerMetaMap: Record<string, StreamingExportColumnMeta> = {};
  for (const [key, meta] of Object.entries(columnMetaMap)) {
    const normalizedKey = key.toLowerCase();
    if (!(normalizedKey in lowerMetaMap)) {
      lowerMetaMap[normalizedKey] = meta;
    }
  }

  const columnComments: Record<string, string> = {};
  for (const column of targetColumns) {
    const meta = columnMetaMap[column] || lowerMetaMap[column.toLowerCase()];
    const comment = String(meta?.comment || '').trim();
    if (comment) columnComments[column] = comment;
  }
  return Object.keys(columnComments).length > 0 ? columnComments : undefined;
};

const resolveStreamingExportColumnTypes = (
  requestedColumns: string[] | undefined,
  availableColumns: string[] | undefined,
  columnMetaMap: Record<string, StreamingExportColumnMeta> | undefined,
): Record<string, string> | undefined => {
  if (!columnMetaMap) return undefined;
  const targetColumns = resolveDataExportColumns(requestedColumns, availableColumns)
    || requestedColumns
    || Object.keys(columnMetaMap);
  if (targetColumns.length === 0) return undefined;

  const lowerMetaMap: Record<string, StreamingExportColumnMeta> = {};
  for (const [key, meta] of Object.entries(columnMetaMap)) {
    const normalizedKey = key.toLowerCase();
    if (!(normalizedKey in lowerMetaMap)) {
      lowerMetaMap[normalizedKey] = meta;
    }
  }

  const columnTypes: Record<string, string> = {};
  for (const column of targetColumns) {
    const meta = columnMetaMap[column] || lowerMetaMap[column.toLowerCase()];
    const typeName = String(meta?.type || '').trim();
    if (typeName) columnTypes[column] = typeName;
  }
  return Object.keys(columnTypes).length > 0 ? columnTypes : undefined;
};

export const buildQueryEditorStreamingExportFileOptions = (
  input: DataExportFileOptions,
  dialect: string,
  targetTable = '',
  availableColumns?: string[],
  columnMetaMap?: Record<string, StreamingExportColumnMeta>,
): DataExportFileOptions => {
  const options = resolveDataExportFileOptions(input);
  const normalizedDialect = String(dialect || '').trim().toLowerCase();
  const hiveLossless = !String(options.format).startsWith('plugin:') && isHiveConnectionType(normalizedDialect)
    ? { losslessHive: true }
    : {};
  const {
    columnHeaderMode: requestedHeaderMode,
    includeColumnTypeInHeader: requestedIncludeType,
    ...baseOptions
  } = options;

  if (options.format === 'sql') {
    const normalizedTable = String(targetTable || '').trim();
    return {
      ...baseOptions,
      ...hiveLossless,
      insertSQLDialect: normalizedDialect,
      insertSQLTargetTable: normalizedTable,
      insertSQLAllowEmptyTargetTable: !normalizedTable,
    };
  }

  const supportsTabularHeaders = ['xlsx', 'csv', 'md', 'html'].includes(options.format);
  const includeColumnTypeInHeader = supportsTabularHeaders && requestedIncludeType === true;
  const columnTypes = options.format === 'xlsx' || includeColumnTypeInHeader
    ? resolveStreamingExportColumnTypes(options.columns, availableColumns, columnMetaMap)
    : undefined;

  if (!supportsTabularHeaders) {
    return {
      ...baseOptions,
      ...hiveLossless,
    };
  }

  const typeHeaderPatch = includeColumnTypeInHeader ? { includeColumnTypeInHeader: true } : {};

  if (options.useColumnComments) {
    const columnComments = resolveStreamingExportColumnComments(
      options.columns,
      availableColumns,
      columnMetaMap,
    );
    const headerModePatch = requestedHeaderMode === 'comment_name'
      ? { columnHeaderMode: 'comment_name' as const }
      : {};
    return {
      ...baseOptions,
      ...hiveLossless,
      ...typeHeaderPatch,
      ...headerModePatch,
      ...(columnTypes ? { columnTypes } : {}),
      ...(columnComments ? { columnComments } : {}),
    };
  }

  return {
    ...baseOptions,
    ...hiveLossless,
    ...typeHeaderPatch,
    ...(columnTypes ? { columnTypes } : {}),
  };
};

export const buildQueryEditorStreamingExportConnectionConfig = (
  config: ConnectionConfig,
  dbName: string,
  schemaName?: string,
  connectionParamsOverride?: string,
): RpcConnectionConfig => {
  const normalizedDb = String(dbName || config.database || '');
  let prepared: ConnectionConfig = {
    ...config,
    port: Number(config.port),
    password: config.password || '',
    database: normalizedDb,
    useSSH: config.useSSH || false,
    ssh: config.ssh || { host: '', port: 22, user: '', password: '', keyPath: '' },
  };

  if (connectionParamsOverride !== undefined) {
    prepared = {
      ...prepared,
      connectionParams: connectionParamsOverride,
    };
  } else if (schemaName && supportsQueryEditorSchemaSelection(resolveStreamingExportDialect(config))) {
    prepared = applyQueryEditorSchemaSearchPath(prepared, schemaName);
  }

  return buildRpcConnectionConfig(prepared);
};
