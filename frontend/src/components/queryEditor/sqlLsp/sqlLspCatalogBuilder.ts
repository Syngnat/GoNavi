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

const splitSchemaAndName = (rawName: string): { schema: string; name: string } => {
  const trimmed = String(rawName || '').trim();
  const dot = trimmed.indexOf('.');
  if (dot <= 0) {
    return { schema: '', name: trimmed };
  }
  return {
    schema: trimmed.slice(0, dot).trim(),
    name: trimmed.slice(dot + 1).trim(),
  };
};

const normalizeKey = (value: unknown): string => String(value || '').trim().toLowerCase();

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
  const referencedNames = new Set(refHints.map((h) => normalizeKey(h.bareName)).filter(Boolean));

  // Index preloaded columns by `db\0schema\0table`, `db\0table`, and bare `table`
  // so same-name tables across schemas (e.g. Postgres `public.orders` vs `billing.orders`) never collide.
  const colsByFullKey = new Map<string, SqlLspCatalogColumn[]>();
  const colsByDbTable = new Map<string, SqlLspCatalogColumn[]>();
  const colsByBareTable = new Map<string, SqlLspCatalogColumn[]>();
  const addColumn = (dbName: string, rawTableName: string, col: SqlLspCatalogColumn) => {
    const { schema, name } = splitSchemaAndName(rawTableName);
    const tblKey = normalizeKey(name);
    if (!tblKey) return;
    const dbKey = normalizeKey(dbName);
    const schKey = normalizeKey(schema);
    if (schKey) {
      const fullKey = `${dbKey}\u0000${schKey}\u0000${tblKey}`;
      const fullList = colsByFullKey.get(fullKey);
      if (fullList) {
        fullList.push(col);
      } else {
        colsByFullKey.set(fullKey, [col]);
      }
    }
    const composite = `${dbKey}\u0000${tblKey}`;
    const list = colsByDbTable.get(composite);
    if (list) {
      list.push(col);
    } else {
      colsByDbTable.set(composite, [col]);
    }
    if (!dbKey || dbKey === currentDbKey) {
      const bare = colsByBareTable.get(tblKey);
      if (bare) {
        bare.push(col);
      } else {
        colsByBareTable.set(tblKey, [col]);
      }
    }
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
      const tableCandidates = Array.from(new Set([hint.tableIdent, hint.bareName].filter(Boolean)));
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

  const tables: SqlLspCatalogTable[] = [];
  const seen = new Set<string>();
  const includeAllColumns = sharedTablesData.length <= MAX_EAGER_COLUMN_TABLES;

  const pushEntry = (entry: SqlLspCatalogTable) => {
    if (tables.length >= MAX_CATALOG_TABLES_IN_SNAPSHOT) return;
    const key = `${normalizeKey(entry.database)}\u0000${normalizeKey(entry.schema)}\u0000${normalizeKey(entry.name)}`;
    if (!entry.name || seen.has(key)) return;
    seen.add(key);
    const tblKey = normalizeKey(entry.name);
    if (!entry.columnsLoaded && (includeAllColumns || referencedNames.has(tblKey))) {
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

  for (const tbl of sharedTablesData) {
    if (!tbl?.tableName) continue;
    const { schema, name } = splitSchemaAndName(tbl.tableName);
    pushEntry({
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
    pushEntry({
      database: view.dbName || currentDatabase,
      schema: view.schemaName || schema,
      name,
      kind: 'view',
    });
  }

  for (const mv of sharedMaterializedViewsData) {
    if (!mv?.viewName) continue;
    const { schema, name } = splitSchemaAndName(mv.viewName);
    pushEntry({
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
    pushEntry({
      database: syn.ownerName || currentDatabase,
      schema: syn.ownerName || '',
      name: syn.synonymName,
      kind: 'synonym',
    });
  }

  // Ensure referenced tables whose columns were lazily loaded are included even if tables list wasn't preloaded.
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
      });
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
