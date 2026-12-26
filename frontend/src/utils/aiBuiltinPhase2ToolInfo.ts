import type { AIBuiltinToolInfo } from './aiBuiltinToolInfo.types';

type Phase2ToolInfoTranslator = (key: string) => string;

interface Phase2ToolInfoCopy {
  name: string;
  icon: string;
  desc: string;
  detail: string;
  params: string;
  toolDescription: string;
  parameters: Record<string, { type: string; description: string }>;
  required?: string[];
}

const DATABASE_TOOL_INFO_KEY_PREFIX = 'ai_chat.builtin_tools.database';

const translatePhase2ToolInfo = (
  t: Phase2ToolInfoTranslator | undefined,
  key: string,
  fallback: string,
): string => {
  if (!t) return fallback;
  const translated = t(key);
  return translated && translated !== key ? translated : fallback;
};

const PHASE2_TOOL_INFO_COPY: Phase2ToolInfoCopy[] = [
  {
    name: 'search_objects',
    icon: '🔎',
    desc: 'Search database objects by keyword or regex',
    detail: 'Locate tables, views, functions, procedures, triggers, or sequences in large databases without pulling the full object list.',
    params: 'connectionId, query, dbName?, regex?, limit?',
    toolDescription: 'Search database objects by keyword or regex across tables, views, functions, procedures, triggers, and sequences.',
    parameters: {
      connectionId: { type: 'string', description: 'Connection ID' },
      dbName: { type: 'string', description: 'Optional database or schema name' },
      query: { type: 'string', description: 'Keyword or regex pattern' },
      regex: { type: 'boolean', description: 'Treat query as regular expression' },
      limit: { type: 'number', description: 'Maximum returned items (default 50, max 200)' },
    },
    required: ['connectionId', 'query'],
  },
  {
    name: 'search_columns',
    icon: '🧬',
    desc: 'Search columns across tables by name, type, or comment',
    detail: 'Find which tables contain a field, data type, or business comment keyword with optional tablePattern filtering.',
    params: 'connectionId, query, dbName?, tablePattern?, regex?',
    toolDescription: 'Search column definitions across tables by column name, data type, or comment keyword/regex.',
    parameters: {
      connectionId: { type: 'string', description: 'Connection ID' },
      dbName: { type: 'string', description: 'Optional database or schema name' },
      query: { type: 'string', description: 'Column keyword or regex pattern' },
      tablePattern: { type: 'string', description: 'Optional table name filter' },
      regex: { type: 'boolean', description: 'Treat query as regular expression' },
    },
    required: ['connectionId', 'query'],
  },
  {
    name: 'get_er_graph',
    icon: '🕸️',
    desc: 'Inspect ER table nodes and foreign-key relationships',
    detail: 'Returns table primary keys, column counts, explicit foreign keys, and optional *_id inferred edges.',
    params: 'connectionId, dbName?, schemaName?, includeInferred?',
    toolDescription: 'Build an ER relationship graph of table nodes and foreign-key (plus optional *_id inferred) edges.',
    parameters: {
      connectionId: { type: 'string', description: 'Connection ID' },
      dbName: { type: 'string', description: 'Optional database or schema name' },
      schemaName: { type: 'string', description: 'Optional schema filter' },
      includeInferred: { type: 'boolean', description: 'Include *_id naming-inferred edges' },
    },
    required: ['connectionId'],
  },
  {
    name: 'find_join_path',
    icon: '🧭',
    desc: 'Compute shortest JOIN path between two tables',
    detail: 'Finds multi-hop foreign-key or *_id join steps between fromTable and toTable and renders a ready-to-use JOIN SQL fragment.',
    params: 'connectionId, fromTable, toTable, dbName?, maxHops?',
    toolDescription: 'Compute the shortest JOIN path between two tables and output a ready-to-use JOIN SQL clause.',
    parameters: {
      connectionId: { type: 'string', description: 'Connection ID' },
      dbName: { type: 'string', description: 'Optional database or schema name' },
      fromTable: { type: 'string', description: 'Starting table name' },
      toTable: { type: 'string', description: 'Target table name' },
      maxHops: { type: 'number', description: 'Maximum join hops (default 4, max 8)' },
    },
    required: ['connectionId', 'fromTable', 'toTable'],
  },
  {
    name: 'diff_schema',
    icon: '⚖️',
    desc: 'Compare schema differences across two connections or databases',
    detail: 'Read-only comparison of tables, columns, and indexes with safe review migration DDL (destructive DROP statements commented out).',
    params: 'sourceConnectionId, targetConnectionId, sourceDbName?, targetDbName?',
    toolDescription: 'Compare tables, columns, and indexes between source and target connections/databases and generate review DDL.',
    parameters: {
      sourceConnectionId: { type: 'string', description: 'Source connection ID' },
      sourceDbName: { type: 'string', description: 'Optional source database name' },
      targetConnectionId: { type: 'string', description: 'Target connection ID' },
      targetDbName: { type: 'string', description: 'Optional target database name' },
    },
    required: ['sourceConnectionId', 'targetConnectionId'],
  },
  {
    name: 'explain_sql',
    icon: '🔬',
    desc: 'Analyze SQL execution plan and scan/sort risks',
    detail: 'Runs dialect-aware EXPLAIN on a single read-only SELECT/WITH query and flags full table scans, filesorts, and temporary tables.',
    params: 'connectionId, sql, dbName?, analyze?',
    toolDescription: 'Execute dialect-appropriate EXPLAIN for a single read-only SELECT/WITH statement and summarize plan risks.',
    parameters: {
      connectionId: { type: 'string', description: 'Connection ID' },
      dbName: { type: 'string', description: 'Optional database or schema name' },
      sql: { type: 'string', description: 'Single read-only SELECT/WITH statement' },
      analyze: { type: 'boolean', description: 'Run EXPLAIN ANALYZE where supported (blocked in read-only mode)' },
    },
    required: ['connectionId', 'sql'],
  },
  {
    name: 'profile_table',
    icon: '📊',
    desc: 'Profile table row count, null/distinct stats, and masked samples',
    detail: 'Aggregates table metadata, index count, total rows, per-column null/distinct ratios, and masked sample rows.',
    params: 'connectionId, tableName, dbName?, sampleRows?',
    toolDescription: 'Profile a table with row count, column null/distinct ratios, index count, and masked sample rows.',
    parameters: {
      connectionId: { type: 'string', description: 'Connection ID' },
      dbName: { type: 'string', description: 'Optional database or schema name' },
      tableName: { type: 'string', description: 'Target table name' },
      sampleRows: { type: 'number', description: 'Masked sample rows to return (default 5, 0 to skip)' },
    },
    required: ['connectionId', 'tableName'],
  },
  {
    name: 'inspect_sessions',
    icon: '🩺',
    desc: 'Inspect live database sessions, slow queries, and lock blockers',
    detail: 'Lists active database sessions, slow queries above threshold, lock-wait chains, and root blocker session IDs.',
    params: 'connectionId, dbName?, includeIdle?, minDurationMs?',
    toolDescription: 'Inspect active database sessions, slow queries, lock waits, and root blocker session IDs.',
    parameters: {
      connectionId: { type: 'string', description: 'Connection ID' },
      dbName: { type: 'string', description: 'Optional database name' },
      includeIdle: { type: 'boolean', description: 'Include idle/sleeping sessions' },
      minDurationMs: { type: 'number', description: 'Slow query threshold in milliseconds (default 1000)' },
    },
    required: ['connectionId'],
  },
  {
    name: 'export_query_to_file',
    icon: '📤',
    desc: 'Export read-only query results to CSV/JSONL/XLSX with masking',
    detail: 'Streams up to 50,000 masked rows from a read-only query into GoNavi managed export directory with spreadsheet formula protection.',
    params: 'connectionId, sql, format?, fileName?, maxRows?',
    toolDescription: 'Export a single read-only SQL query result (with masking applied) to CSV, JSONL, or XLSX inside the managed export folder.',
    parameters: {
      connectionId: { type: 'string', description: 'Connection ID' },
      dbName: { type: 'string', description: 'Optional database or schema name' },
      sql: { type: 'string', description: 'Single read-only SELECT/WITH statement' },
      format: { type: 'string', description: 'Output format: csv, jsonl, or xlsx' },
      fileName: { type: 'string', description: 'Optional file name inside managed export directory' },
      maxRows: { type: 'number', description: 'Maximum rows to export (default 5000, max 50000)' },
    },
    required: ['connectionId', 'sql'],
  },
];

const buildPhase2ToolInfo = (
  copy: Phase2ToolInfoCopy,
  t?: Phase2ToolInfoTranslator,
): AIBuiltinToolInfo => {
  const keyPrefix = `${DATABASE_TOOL_INFO_KEY_PREFIX}.${copy.name}`;
  const translatedProperties = Object.fromEntries(
    Object.entries(copy.parameters).map(([paramName, schema]) => [
      paramName,
      {
        type: schema.type,
        description: translatePhase2ToolInfo(
          t,
          `${keyPrefix}.parameters.${paramName}.description`,
          schema.description,
        ),
      },
    ]),
  );
  return {
    name: copy.name,
    icon: copy.icon,
    desc: translatePhase2ToolInfo(t, `${keyPrefix}.desc`, copy.desc),
    detail: translatePhase2ToolInfo(t, `${keyPrefix}.detail`, copy.detail),
    params: translatePhase2ToolInfo(t, `${keyPrefix}.params`, copy.params),
    tool: {
      type: 'function',
      function: {
        name: copy.name,
        description: translatePhase2ToolInfo(t, `${keyPrefix}.tool_description`, copy.toolDescription),
        parameters: {
          type: 'object',
          properties: translatedProperties,
          ...(copy.required ? { required: copy.required } : {}),
        },
      },
    },
  };
};

export const localizeBuiltinPhase2ToolInfo = (
  t?: Phase2ToolInfoTranslator,
): AIBuiltinToolInfo[] =>
  PHASE2_TOOL_INFO_COPY.map((copy) => buildPhase2ToolInfo(copy, t));

export const BUILTIN_AI_PHASE2_TOOL_INFO: AIBuiltinToolInfo[] =
  localizeBuiltinPhase2ToolInfo();
