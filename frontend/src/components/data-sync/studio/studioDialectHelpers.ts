import {
  normalizeCompareDialect,
  qualifyCompareTable,
  quoteCompareIdent,
} from '../compareRepairSqlQuote';
import type {
  DataSyncFieldMetadata,
  DataSyncObjectMetadata,
  DataSyncTableMapping,
} from '../model';

const normalizeDialect = (type?: string): string => normalizeCompareDialect(type || '');
const qualifyTable = qualifyCompareTable;
const quoteIdentifier = quoteCompareIdent;

// Engines where GetDatabases already enumerates schemas/owners directly.
const SINGLE_SCHEMA_NAMESPACE_ENGINES = new Set([
  'dameng',
  'dm',
  'dm8',
  'oracle',
]);

// Engines that have a true two-level catalog (database) + schema hierarchy.
const TWO_LEVEL_SCHEMA_ENGINES = new Set([
  'postgres',
  'postgresql',
  'pg',
  'kingbase',
  'highgo',
  'vastbase',
  'opengauss',
  'gaussdb',
  'sqlserver',
  'mssql',
]);

export const engineUsesSingleSchemaNamespace = (type?: string): boolean =>
  SINGLE_SCHEMA_NAMESPACE_ENGINES.has(normalizeDialect(type));

export const engineUsesTwoLevelSchema = (type?: string): boolean =>
  TWO_LEVEL_SCHEMA_ENGINES.has(normalizeDialect(type));

export const isDamengEngine = (type?: string): boolean => {
  const dialect = normalizeDialect(type);
  return dialect === 'dameng' || dialect === 'dm' || dialect === 'dm8';
};

export const isDamengPair = (sourceType?: string, targetType?: string): boolean =>
  isDamengEngine(sourceType) && isDamengEngine(targetType);

export const isSameEngineNativePair = (sourceType?: string, targetType?: string): boolean => {
  const src = normalizeDialect(sourceType);
  const tgt = normalizeDialect(targetType);
  if (!src || !tgt) return false;
  if (isDamengPair(src, tgt)) return true;
  return src === tgt;
};

export const formatEngineBadge = (type?: string): string => {
  const dialect = normalizeDialect(type);
  if (!dialect) return '';
  if (dialect === 'dameng' || dialect === 'dm' || dialect === 'dm8') return 'DM8';
  if (dialect === 'postgres' || dialect === 'postgresql' || dialect === 'pg') return 'PG';
  if (dialect === 'mysql') return 'MySQL';
  if (dialect === 'mariadb') return 'MariaDB';
  if (dialect === 'oracle') return 'Oracle';
  if (dialect === 'sqlserver' || dialect === 'mssql') return 'SQLServer';
  if (dialect === 'kingbase') return 'KingBase';
  if (dialect === 'sqlite') return 'SQLite';
  if (dialect === 'duckdb') return 'DuckDB';
  if (dialect === 'clickhouse') return 'ClickHouse';
  return type!.toUpperCase();
};

export const resolveStudioMonacoLanguage = (dialect?: string): string => {
  const normalized = normalizeDialect(dialect);
  if (
    normalized === 'postgres' ||
    normalized === 'postgresql' ||
    normalized === 'kingbase' ||
    normalized === 'highgo' ||
    normalized === 'vastbase' ||
    normalized === 'opengauss' ||
    normalized === 'gaussdb'
  ) {
    return 'pgsql';
  }
  if (normalized === 'mysql' || normalized === 'mariadb' || normalized === 'starrocks' || normalized === 'doris') {
    return 'mysql';
  }
  return 'sql';
};

export const effectiveEndpointNamespace = (endpoint: {
  type?: string;
  database?: string;
  schema?: string;
}): string => {
  if (engineUsesSingleSchemaNamespace(endpoint.type)) {
    return (endpoint.schema || endpoint.database || '').trim();
  }
  return (endpoint.schema || '').trim();
};

export const stripTableOwnerPrefix = (tableName: string): string => {
  const trimmed = String(tableName || '').trim();
  if (!trimmed) return '';
  const dotIndex = trimmed.lastIndexOf('.');
  if (dotIndex <= 0) return trimmed;
  return trimmed.slice(dotIndex + 1).replace(/^["`[]|["`\]]$/g, '').trim();
};

export const formatQualifiedStudioObject = (
  namespace: string,
  objectName: string,
): string => {
  const trimmedObject = String(objectName || '').trim();
  if (!trimmedObject) return '';
  const trimmedNamespace = String(namespace || '').trim();
  if (!trimmedNamespace || trimmedObject.includes('.')) return trimmedObject;
  return `${trimmedNamespace}.${trimmedObject}`;
};

export interface StudioTableDdlPreviewInput {
  mapping: DataSyncTableMapping;
  sourceType?: string;
  targetType?: string;
  targetSchema?: string;
  targetExists: boolean;
  sourceFields: DataSyncFieldMetadata[];
  targetFields: DataSyncFieldMetadata[];
  sourceObjectMeta?: DataSyncObjectMetadata;
  parentStableOverride?: string;
  autoAddColumns: boolean;
  createIndexes: boolean;
}

const formatColumnType = (field: DataSyncFieldMetadata, targetDialect: string): string => {
  const raw = String(field.type || '').trim();
  if (raw) return raw.toUpperCase();
  if (isDamengEngine(targetDialect) || targetDialect === 'oracle') return 'VARCHAR(255)';
  return 'TEXT';
};

// Generates native target-dialect DDL preview matching GoNavi's backend planner.
export const buildStudioTableDdlPreview = ({
  mapping,
  sourceType,
  targetType,
  targetSchema,
  targetExists,
  sourceFields,
  targetFields,
  sourceObjectMeta,
  parentStableOverride,
  autoAddColumns,
  createIndexes,
}: StudioTableDdlPreviewInput): string => {
  const dialect = normalizeDialect(targetType || sourceType || 'sql');
  const bareTarget = stripTableOwnerPrefix(mapping.targetObject || mapping.sourceObject);
  if (!bareTarget) return '';
  const qualified = qualifyTable(bareTarget, targetSchema || '', dialect);
  const lines: string[] = [];

  if (isDamengPair(sourceType, targetType)) {
    lines.push(`-- Dameng DM8 native pass-through: ${mapping.sourceObject} -> ${bareTarget}`);
  } else {
    lines.push(`-- Target (${formatEngineBadge(dialect) || 'SQL'}): ${mapping.sourceObject} -> ${bareTarget}`);
  }

  if (sourceFields.length === 0) {
    if (!targetExists && mapping.targetMode === 'create_or_reuse') {
      lines.push(`-- Loading column metadata for CREATE TABLE ${qualified} ...`);
    } else {
      lines.push(`-- Select this table or wait for column metadata to preview DDL for ${qualified}.`);
    }
    return lines.join('\n');
  }

  const fieldMapBySource = new Map(
    mapping.fields.map((f) => [f.sourceField.trim().toLowerCase(), f]),
  );
  const targetFieldSet = new Set(
    targetFields.map((f) => f.name.trim().toLowerCase()),
  );
  const activeColumns =
    mapping.fields.length > 0
      ? mapping.fields
          .map((fm) => {
            const srcMeta = sourceFields.find(
              (sf) => sf.name.trim().toLowerCase() === fm.sourceField.trim().toLowerCase(),
            );
            return {
              sourceName: fm.sourceField,
              targetName: fm.targetField || fm.sourceField,
              type: fm.targetType || fm.sourceType || srcMeta?.type || '',
              nullable: fm.nullable,
              key: Boolean(srcMeta?.key) || mapping.keyColumns.some(
                (k) => k.trim().toLowerCase() === fm.sourceField.trim().toLowerCase(),
              ),
              tag: Boolean(srcMeta?.tag),
            };
          })
          .filter((col) => col.targetName.trim())
      : sourceFields.map((sf) => {
          const custom = fieldMapBySource.get(sf.name.trim().toLowerCase());
          return {
            sourceName: sf.name,
            targetName: custom?.targetField || sf.name,
            type: custom?.targetType || sf.type,
            nullable: custom ? custom.nullable : sf.nullable,
            key:
              sf.key ||
              mapping.keyColumns.some(
                (k) => k.trim().toLowerCase() === sf.name.trim().toLowerCase(),
              ),
            tag: Boolean(sf.tag),
          };
        });

  if (!targetExists && mapping.targetMode === 'create_or_reuse') {
    if (dialect === 'tdengine') {
      const tdengineKind =
        sourceObjectMeta?.tableKind ||
        (activeColumns.some((col) => col.tag) ? 'stable' : 'normal');
      if (tdengineKind === 'child') {
        const parentName =
          parentStableOverride?.trim() ||
          sourceObjectMeta?.parentStable?.trim() ||
          '<super_table>';
        const qualifiedParent = qualifyTable(parentName, targetSchema || '', dialect);
        lines.push(`-- TDengine child table (USING ${parentName}; exact TAGS values are read from source SHOW CREATE TABLE on execution).`);
        lines.push(`CREATE TABLE IF NOT EXISTS ${qualified} USING ${qualifiedParent} TAGS (...);`);
        return lines.join('\n');
      }
      const dataCols = activeColumns.filter((col) => !col.tag);
      const tagCols = activeColumns.filter((col) => col.tag);
      const formatTdCol = (col: (typeof activeColumns)[number]) =>
        `  ${quoteIdentifier(col.targetName, dialect)} ${formatColumnType({ name: col.targetName, type: col.type, nullable: col.nullable, key: col.key, ordinal: 0 }, dialect)}`;
      if (tdengineKind === 'stable' && tagCols.length > 0) {
        lines.push('-- TDengine super table (schema only; data rows are synced through child tables).');
        lines.push(`CREATE STABLE IF NOT EXISTS ${qualified} (`);
        lines.push(dataCols.map(formatTdCol).join(',\n'));
        lines.push(') TAGS (');
        lines.push(tagCols.map(formatTdCol).join(',\n'));
        lines.push(');');
        return lines.join('\n');
      }
      lines.push(`CREATE TABLE IF NOT EXISTS ${qualified} (`);
      lines.push(dataCols.map(formatTdCol).join(',\n'));
      lines.push(');');
      return lines.join('\n');
    }
    const pkCols = activeColumns.filter((col) => col.key).map((col) => quoteIdentifier(col.targetName, dialect));
    const colLines = activeColumns.map((col) => {
      const colIdent = quoteIdentifier(col.targetName, dialect);
      const colType = formatColumnType(
        { name: col.targetName, type: col.type, nullable: col.nullable, key: col.key, ordinal: 0 },
        dialect,
      );
      const nullClause = col.nullable ? '' : ' NOT NULL';
      return `  ${colIdent} ${colType}${nullClause}`;
    });
    if (pkCols.length > 0) {
      colLines.push(`  PRIMARY KEY (${pkCols.join(', ')})`);
    }
    lines.push(`CREATE TABLE ${qualified} (`);
    lines.push(colLines.join(',\n'));
    lines.push(');');
    if (createIndexes && isDamengEngine(dialect)) {
      lines.push(`-- Secondary indexes on ${mapping.sourceObject} will be created with schema-qualified names.`);
    }
    return lines.join('\n');
  }

  if (targetExists && autoAddColumns && targetFields.length > 0) {
    const missingCols = activeColumns.filter(
      (col) => !targetFieldSet.has(col.targetName.trim().toLowerCase()),
    );
    if (missingCols.length > 0) {
      missingCols.forEach((col) => {
        const colIdent = quoteIdentifier(col.targetName, dialect);
        const colType = formatColumnType(
          { name: col.targetName, type: col.type, nullable: col.nullable, key: col.key, ordinal: 0 },
          dialect,
        );
        const nullClause = col.nullable ? '' : ' NOT NULL';
        if (isDamengEngine(dialect) || dialect === 'oracle') {
          lines.push(`ALTER TABLE ${qualified} ADD (${colIdent} ${colType}${nullClause});`);
        } else {
          lines.push(`ALTER TABLE ${qualified} ADD COLUMN ${colIdent} ${colType}${nullClause};`);
        }
      });
      return lines.join('\n');
    }
  }

  if (!targetExists && mapping.targetMode === 'existing_only') {
    lines.push(`-- Warning: target table ${qualified} does not exist and targetMode is existing_only.`);
    lines.push('-- Switch table policy to "Auto create" to generate CREATE TABLE DDL automatically.');
    return lines.join('\n');
  }

  lines.push(`-- Schema aligned for ${qualified} (${activeColumns.length} columns).`);
  lines.push('-- Data rows will be synchronized directly without destructive DDL.');
  return lines.join('\n');
};
