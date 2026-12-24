import type { ConnectionConfig } from '../../types';
import { isPostgresSchemaDialect } from '../../utils/connectionDriverType';
import { resolveSqlDialect } from '../../utils/sqlDialect';

export const QUERY_EDITOR_CURRENT_SCHEMA_SQL = 'SELECT current_schema() AS schema_name';

const normalizeSchemaName = (value: unknown): string => String(value ?? '').trim();

export const supportsQueryEditorSchemaSelection = (dbType: string): boolean => (
  isPostgresSchemaDialect(dbType)
);

export const shouldIncludeQueryEditorSchemaObject = (
  selectedSchema: string,
  objectSchema: string,
): boolean => {
  const selected = normalizeSchemaName(selectedSchema);
  const object = normalizeSchemaName(objectSchema);
  return !selected || !object || selected === object;
};

export const extractQueryEditorCurrentSchema = (rows: unknown): string => {
  if (!Array.isArray(rows) || rows.length === 0 || !rows[0] || typeof rows[0] !== 'object') return '';
  const row = rows[0] as Record<string, unknown>;
  return normalizeSchemaName(row.schema_name ?? row.current_schema ?? Object.values(row)[0]);
};

export const resolveLoadedQueryEditorSchema = ({
  requestSeq,
  currentRequestSeq,
  latestSelectedSchema,
  explicitSchema,
  rememberedSchema,
  currentSchema,
  schemaNames,
}: {
  requestSeq: number;
  currentRequestSeq: number;
  latestSelectedSchema: string;
  /** Schema carried by the tab/context and therefore authoritative during a load. */
  explicitSchema?: string;
  rememberedSchema: string;
  currentSchema: string;
  schemaNames: string[];
}): { selectedSchema: string; schemaNames: string[] } | null => {
  if (requestSeq !== currentRequestSeq) return null;

  const normalizedSchemaNames = Array.from(new Set(
    schemaNames.map(normalizeSchemaName).filter(Boolean),
  ));
  const latest = normalizeSchemaName(latestSelectedSchema);
  const explicit = normalizeSchemaName(explicitSchema);
  const remembered = normalizeSchemaName(rememberedSchema);
  const databaseDefault = normalizeSchemaName(currentSchema);
  const selectedSchema = latest
    || explicit
    || (normalizedSchemaNames.includes(remembered) ? remembered : '')
    || databaseDefault
    || (normalizedSchemaNames.includes('public') ? 'public' : '')
    || normalizedSchemaNames[0]
    || remembered;

  if (selectedSchema && !normalizedSchemaNames.includes(selectedSchema)) {
    normalizedSchemaNames.unshift(selectedSchema);
  }
  return { selectedSchema, schemaNames: normalizedSchemaNames };
};

export const quotePostgresSearchPathIdentifier = (schemaName: string): string => {
  const normalized = normalizeSchemaName(schemaName);
  return normalized ? `"${normalized.replace(/"/g, '""')}"` : '';
};

const isKingbaseSchemaSearchPathTarget = (
  config: Partial<Pick<ConnectionConfig, 'type' | 'driver' | 'oceanBaseProtocol'>>,
): boolean => (
  resolveSqlDialect(
    String(config.type || ''),
    String(config.driver || ''),
    { oceanBaseProtocol: config.oceanBaseProtocol },
  ) === 'kingbase'
);

export const applyQueryEditorSchemaSearchPath = <
  T extends Pick<ConnectionConfig, 'connectionParams'> & Partial<Pick<ConnectionConfig, 'type' | 'driver' | 'oceanBaseProtocol'>>,
>(
  config: T,
  schemaName: string,
): T => {
  const normalizedSchemaName = normalizeSchemaName(schemaName);
  const selectedSearchPath = quotePostgresSearchPathIdentifier(normalizedSchemaName);
  if (!selectedSearchPath) return config;

  const isKingbase = isKingbaseSchemaSearchPathTarget(config);
  const normalizedLower = normalizedSchemaName.toLowerCase();
  let searchPath = normalizedSchemaName === 'public'
    ? selectedSearchPath
    : `${selectedSearchPath},"public"`;

  // KingbaseES implicitly prepends sys_catalog ahead of search_path whenever
  // sys_catalog is omitted, causing unqualified business tables such as
  // sys_user to resolve to sys_catalog.sys_user instead of the selected schema.
  if (isKingbase) {
    if (normalizedLower === 'sys_catalog') {
      searchPath = selectedSearchPath;
    } else if (normalizedLower === 'public') {
      searchPath = `${selectedSearchPath},"sys_catalog"`;
    } else {
      searchPath = `${selectedSearchPath},"public","sys_catalog"`;
    }
  }

  const params = new URLSearchParams(String(config.connectionParams || ''));
  params.set('search_path', searchPath);
  return {
    ...config,
    connectionParams: params.toString(),
  };
};
