import {
  sharedAllColumnsData,
  sharedConnections,
  sharedCurrentConnectionId,
  sharedCurrentDb,
  sharedCurrentSchema,
  sharedMaterializedViewsData,
  sharedSynonymsData,
  sharedTablesData,
  sharedViewsData,
  sharedVisibleDbs,
} from '../queryEditorCompletionState';
import { collectQueryEditorTableReferences } from '../queryEditorTableReferences';
import { queryEditorColumnsCache } from '../queryEditorMetadataCaches';
import { buildQueryEditorMetadataIdentityKey } from '../queryEditorCompletionTables';
import { normalizeQueryEditorTableTargetName } from '../queryEditorHoverDdl';
import {
  getColumnDefinitionComment,
  getColumnDefinitionName,
  getColumnDefinitionType,
} from '../../../utils/columnDefinition';
import type { SqlLspCatalogColumn, SqlLspCatalogSnapshot, SqlLspCatalogTable } from './sqlLspTypes';

const MAX_CATALOG_TABLES_IN_SNAPSHOT = 2000;
const MAX_EAGER_COLUMN_TABLES = 80;

export interface ActiveSqlLspDialectContext {
  dialect: string;
  driver: string;
  oceanBaseProtocol: string;
}

export const resolveActiveSqlLspDialectContext = (): ActiveSqlLspDialectContext => {
  const conn = sharedConnections.find((item) => item?.id === sharedCurrentConnectionId);
  const cfg = conn?.config || {};
  return {
    dialect: String(cfg.type || '').trim(),
    driver: String(cfg.driver || '').trim(),
    oceanBaseProtocol: String(cfg.oceanBaseProtocol || '').trim(),
  };
};

const stripOuterIdentQuotes = (value: string): string => {
  const trimmed = String(value || '').trim();
  if (trimmed.length >= 2) {
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      return trimmed.slice(1, -1).replace(/\]\]/g, ']').trim();
    }
    if (trimmed.startsWith('`') && trimmed.endsWith('`')) {
      return trimmed.slice(1, -1).replace(/``/g, '`').trim();
    }
    if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
      return trimmed.slice(1, -1).replace(/""/g, '"').trim();
    }
  }
  return trimmed;
};

const splitSchemaAndName = (rawName: string): { schema: string; name: string } => {
  const trimmed = String(rawName || '').trim();
  // Respect bracket/quoted identifiers such as `[dbo].[Sales.Order]`.
  let quoteChar = '';
  let dot = -1;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (quoteChar) {
      if ((quoteChar === '[' && ch === ']') || ch === quoteChar) {
        quoteChar = '';
      }
      continue;
    }
    if (ch === '[' || ch === '`' || ch === '"') {
      quoteChar = ch;
      continue;
    }
    if (ch === '.') {
      dot = i;
      break;
    }
  }
  if (dot <= 0) {
    return { schema: '', name: stripOuterIdentQuotes(trimmed) };
  }
  return {
    schema: stripOuterIdentQuotes(trimmed.slice(0, dot)),
    name: stripOuterIdentQuotes(trimmed.slice(dot + 1)),
  };
};

const normalizeKey = (value: unknown): string => String(value || '').trim().toLowerCase();

const collectSqlMentionedIdentifiers = (sql: string): Set<string> => {
  const mentioned = new Set<string>();
  if (!sql) return mentioned;
  const regex = /\[([^\]]+)\]|`([^`]+)`|"([^"]+)"|([A-Za-z_#\u0080-\uffff][A-Za-z0-9_$#\u0080-\uffff]*)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(sql)) !== null) {
    const raw = match[1] || match[2] || match[3] || match[4] || '';
    const key = normalizeKey(raw);
    if (key) mentioned.add(key);
  }
  return mentioned;
};

interface ReferencedTableHint {
  dbName: string;
  tableIdent: string;
  bareName: string;
}

const collectReferencedTableHints = (sql: string, dialect: string, currentDb: string): ReferencedTableHint[] => {
  if (!sql) return [];
  try {
    const refs = collectQueryEditorTableReferences(sql, dialect);
    const hints: ReferencedTableHint[] = [];
    for (const ref of refs) {
      const parts = ref.parts || [];
      const bareName = String(parts[parts.length - 1] || ref.tableIdent || '').trim();
      if (!bareName) continue;
      const explicitDb = parts.length >= 2 ? String(parts[0] || '').trim() : '';
      hints.push({
        dbName: explicitDb || currentDb,
        tableIdent: ref.tableIdent || bareName,
        bareName,
      });
    }
    return hints;
  } catch {
    return [];
  }
};

interface CatalogColumnLookup {
  colsByFullKey: Map<string, SqlLspCatalogColumn[]>;
  colsByDbTable: Map<string, SqlLspCatalogColumn[]>;
  colsByBareTable: Map<string, SqlLspCatalogColumn[]>;
}

const buildCatalogColumnLookup = (
  dialect: string,
  connId: string,
  currentDatabase: string,
  currentSchema: string,
  currentDbKey: string,
  refHints: ReferencedTableHint[],
): CatalogColumnLookup => {
  // Index preloaded columns by `db\0schema\0table`, `db\0table`, and bare `table`
  // so same-name tables across schemas (e.g. Postgres `public.orders` vs `billing.orders`) never collide.
  const colsByFullKey = new Map<string, SqlLspCatalogColumn[]>();
  const colsByDbTable = new Map<string, SqlLspCatalogColumn[]>();
  const colsByBareTable = new Map<string, SqlLspCatalogColumn[]>();
  const pushToMap = (map: Map<string, SqlLspCatalogColumn[]>, key: string, col: SqlLspCatalogColumn) => {
    const existing = map.get(key);
    if (existing) existing.push(col);
    else map.set(key, [col]);
  };
  const addColumn = (dbName: string, rawTableName: string, col: SqlLspCatalogColumn) => {
    const { schema, name } = splitSchemaAndName(rawTableName);
    const tblKey = normalizeKey(name);
    if (!tblKey) return;
    const dbKey = normalizeKey(dbName);
    const schKey = normalizeKey(schema);
    if (schKey) pushToMap(colsByFullKey, `${dbKey}\u0000${schKey}\u0000${tblKey}`, col);
    pushToMap(colsByDbTable, `${dbKey}\u0000${tblKey}`, col);
    if (!dbKey || dbKey === currentDbKey) pushToMap(colsByBareTable, tblKey, col);
  };

  for (const col of sharedAllColumnsData) {
    if (!col?.name || !col?.tableName) continue;
    addColumn(col.dbName || '', col.tableName, {
      name: col.name,
      type: col.type || '',
      comment: col.comment || '',
    });
  }

  // Probe bounded lazy column cache for tables referenced in the active SQL (large DB mode).
  if (connId && refHints.length > 0) {
    for (const hint of refHints) {
      const tblKey = normalizeKey(hint.bareName);
      const dbCandidates = Array.from(new Set([hint.dbName, currentDatabase, ''].filter((v) => v !== undefined)));
      const schemaQualifiedBare = currentSchema && !hint.tableIdent.includes('.')
        ? `${currentSchema}.${hint.bareName}`
        : '';
      const tableCandidates = Array.from(new Set([hint.tableIdent, schemaQualifiedBare, hint.bareName].filter(Boolean)));
      let found = colsByDbTable.has(`${normalizeKey(hint.dbName)}\u0000${tblKey}`) || colsByBareTable.has(tblKey);
      if (found) continue;
      for (const candidateDb of dbCandidates) {
        if (found) break;
        for (const candidateTbl of tableCandidates) {
          const cacheKey = [
            connId,
            buildQueryEditorMetadataIdentityKey(dialect, candidateDb),
            normalizeQueryEditorTableTargetName(candidateTbl, dialect),
          ].join('|');
          const cached = queryEditorColumnsCache.get(cacheKey);
          if (!Array.isArray(cached) || cached.length === 0) continue;
          for (const col of cached) {
            const colName = getColumnDefinitionName(col);
            if (!colName) continue;
            addColumn(candidateDb || currentDatabase, candidateTbl, {
              name: colName,
              type: getColumnDefinitionType(col),
              comment: getColumnDefinitionComment(col),
            });
          }
          found = true;
          break;
        }
      }
    }
  }
  return { colsByFullKey, colsByDbTable, colsByBareTable };
};

const collectCatalogObjectCandidates = (currentDatabase: string): SqlLspCatalogTable[] => {
  const candidates: SqlLspCatalogTable[] = [];
  for (const tbl of sharedTablesData) {
    if (!tbl?.tableName) continue;
    const { schema, name } = splitSchemaAndName(tbl.tableName);
    candidates.push({
      database: tbl.dbName || currentDatabase,
      schema,
      name,
      kind: 'table',
      comment: tbl.comment || '',
    });
  }
  for (const view of sharedViewsData) {
    if (!view?.viewName) continue;
    const { schema, name } = splitSchemaAndName(view.viewName);
    candidates.push({
      database: view.dbName || currentDatabase,
      schema: view.schemaName || schema,
      name,
      kind: 'view',
    });
  }
  for (const mv of sharedMaterializedViewsData) {
    if (!mv?.viewName) continue;
    const { schema, name } = splitSchemaAndName(mv.viewName);
    candidates.push({
      database: mv.dbName || currentDatabase,
      schema: mv.schemaName || schema,
      name,
      kind: 'materialized_view',
    });
  }
  for (const syn of sharedSynonymsData) {
    if (!syn?.synonymName) continue;
    // Skip Oracle internal JVM class synonyms (`/1000323d_...`) from semantic catalog noise.
    if (syn.synonymName.startsWith('/')) continue;
    candidates.push({
      database: syn.ownerName || currentDatabase,
      schema: syn.ownerName || '',
      name: syn.synonymName,
      kind: 'synonym',
    });
  }
  return candidates;
};

/**
 * Builds a compact, bounded metadata snapshot from GoNavi's in-memory metadata caches
 * so Go's embedded SQL Language Service validates tables and columns with zero extra DB calls.
 */
export const buildSqlLspCatalogSnapshot = (sql: string, dialect: string): SqlLspCatalogSnapshot => {
  const currentDatabase = String(sharedCurrentDb || '').trim();
  const currentSchema = String(sharedCurrentSchema || '').trim();
  const currentDbKey = normalizeKey(currentDatabase);
  const connId = String(sharedCurrentConnectionId || '').trim();
  const refHints = collectReferencedTableHints(sql, dialect, currentDatabase);
  const mentionedNames = collectSqlMentionedIdentifiers(sql);
  refHints.forEach((h) => {
    const key = normalizeKey(h.bareName);
    if (key) mentionedNames.add(key);
  });

  const { colsByFullKey, colsByDbTable, colsByBareTable } = buildCatalogColumnLookup(
    dialect, connId, currentDatabase, currentSchema, currentDbKey, refHints,
  );
  const tables: SqlLspCatalogTable[] = [];
  const seen = new Set<string>();
  const includeAllColumns = sharedTablesData.length <= MAX_EAGER_COLUMN_TABLES;

  const pushEntry = (entry: SqlLspCatalogTable, bypassCap = false) => {
    if (!bypassCap && tables.length >= MAX_CATALOG_TABLES_IN_SNAPSHOT) return;
    const key = `${normalizeKey(entry.database)}\u0000${normalizeKey(entry.schema)}\u0000${normalizeKey(entry.name)}`;
    if (!entry.name || seen.has(key)) return;
    seen.add(key);
    const tblKey = normalizeKey(entry.name);
    if (!entry.columnsLoaded && (includeAllColumns || mentionedNames.has(tblKey))) {
      const entryDbKey = normalizeKey(entry.database);
      const entrySchKey = normalizeKey(entry.schema);
      const foundCols = (entrySchKey ? colsByFullKey.get(`${entryDbKey}\u0000${entrySchKey}\u0000${tblKey}`) : undefined)
        || colsByDbTable.get(`${entryDbKey}\u0000${tblKey}`)
        || (entryDbKey === currentDbKey ? colsByBareTable.get(tblKey) : undefined);
      if (foundCols && foundCols.length > 0) {
        entry.columns = foundCols;
        entry.columnsLoaded = true;
      }
    }
    tables.push(entry);
  };

  // Pass 1 (unbounded by snapshot cap): always include every catalog object whose name
  // appears in the active SQL so large databases (>2000 tables) never trigger false
  // `unknown_table` diagnostics for alphabetically late tables (e.g. `SalesOrderDetail`).
  const catalogCandidates = collectCatalogObjectCandidates(currentDatabase);
  for (const candidate of catalogCandidates) {
    if (mentionedNames.has(normalizeKey(candidate.name))) {
      pushEntry(candidate, true);
    }
  }
  for (const candidate of catalogCandidates) {
    if (tables.length >= MAX_CATALOG_TABLES_IN_SNAPSHOT) break;
    if (!currentDbKey || normalizeKey(candidate.database) === currentDbKey) {
      pushEntry(candidate);
    }
  }
  for (const candidate of catalogCandidates) {
    if (tables.length >= MAX_CATALOG_TABLES_IN_SNAPSHOT) break;
    pushEntry(candidate);
  }

  for (const hint of refHints) {
    const tblKey = normalizeKey(hint.bareName);
    const cols = colsByDbTable.get(`${normalizeKey(hint.dbName)}\u0000${tblKey}`) || colsByBareTable.get(tblKey);
    if (cols && cols.length > 0) {
      pushEntry({
        database: hint.dbName || currentDatabase,
        schema: currentSchema,
        name: hint.bareName,
        kind: 'table',
        columns: cols,
        columnsLoaded: true,
      }, true);
    }
  }

  const hasCurrentDbTables = currentDbKey
    ? sharedTablesData.some((tbl) => normalizeKey(tbl.dbName) === currentDbKey)
    : sharedTablesData.length > 0;

  return {
    currentDatabase,
    currentSchema,
    visibleDbs: sharedVisibleDbs.slice(0, 256),
    tablesLoaded: hasCurrentDbTables,
    tables,
  };
};
