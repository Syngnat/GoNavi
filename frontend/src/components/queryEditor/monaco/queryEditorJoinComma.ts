import { DBGetColumns } from '../../../../wailsjs/go/app/App';
import { buildRpcConnectionConfig } from '../../../utils/connectionRpcConfig';
import { getColumnDefinitionName, getColumnDefinitionType } from '../../../utils/columnDefinition';
import { formatEditorSelectionWithComma } from '../../../utils/sqlCommaJoin';
import { isPgLikeDialect, resolveSqlDialect } from '../../../utils/sqlDialect';
import type { ColumnDefinition, ConnectionConfig } from '../../../types';
import {
  sharedConnections,
  sharedCurrentConnectionId,
  sharedCurrentDb,
  sharedCurrentSchema,
} from '../queryEditorCompletionState';
import { buildQueryEditorMetadataIdentityKey } from '../queryEditorCompletionTables';
import { normalizeQueryEditorTableTargetName } from '../queryEditorHoverDdl';
import { resolveOracleLikeDefaultSchemaName } from '../queryEditorIdentifierPaths';
import {
  buildQueryEditorMetadataCacheScope,
  queryEditorColumnsCache,
} from '../queryEditorMetadataCaches';
import { analyzeQueryEditorTableReferences } from '../queryEditorTableReferences';
import type { QueryEditorTableReference } from '../queryEditorReferenceIdentity';
import { maskQueryEditorSqlLiteralsAndComments } from '../queryEditorSqlScan';
import { buildSqlLspCatalogSnapshot } from '../sqlLsp/sqlLspCatalogBuilder';
import type { SqlLspCatalogTable } from '../sqlLsp/sqlLspTypes';
import { findSqlBracketPairAtCaret } from './queryEditorBracketSelection';
import {
  collectStatementCteNames,
  extractEnclosingSqlStatement,
  inferEnclosingInColumnRef,
  resolveCandidateTableReferences,
  type InferredInColumnRef,
} from './queryEditorJoinCommaInference';

export { extractEnclosingSqlStatement, inferEnclosingInColumnRef, type InferredInColumnRef };

export interface QueryEditorJoinCommaContext {
  connectionId?: string;
  dbName?: string;
  schemaName?: string;
  connectionConfig?: Partial<ConnectionConfig> | null;
  getConnectionId?: () => string;
  getDbName?: () => string;
  getSchemaName?: () => string;
}

export interface UnloadedInColumnTableTarget {
  dbName: string;
  tableIdent: string;
  lookupTableName: string;
}

export interface QueryEditorInColumnResolution {
  columnType?: string;
  columnRef: InferredInColumnRef | null;
  unloadedTableTarget?: UnloadedInColumnTableTarget;
  unloadedTableTargets?: UnloadedInColumnTableTarget[];
}

interface MonacoSelectionLike {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
  isEmpty?: () => boolean;
}

interface MonacoModelLike {
  getValue: () => string;
  getValueInRange: (range: MonacoSelectionLike) => string;
  getOffsetAt: (pos: { lineNumber: number; column: number }) => number;
  getPositionAt?: (offset: number) => { lineNumber: number; column: number };
  getVersionId?: () => number;
}

export interface MonacoJoinCommaEditorLike {
  getModel?: () => MonacoModelLike | null;
  getPosition?: () => { lineNumber: number; column: number } | null;
  getSelection?: () => MonacoSelectionLike | null;
  pushUndoStop?: () => void;
  executeEdits?: (
    source: string,
    edits: Array<{ range: MonacoSelectionLike; text: string; forceMoveMarkers?: boolean }>,
  ) => boolean | void;
}

const LAZY_COLUMN_FETCH_TIMEOUT_MS = 5000;
const MAX_LAZY_CANDIDATE_TABLES = 8;

const SCHEMA_QUALIFIED_ALIAS_DIALECTS = new Set([
  'postgres', 'kingbase', 'highgo', 'vastbase', 'opengauss', 'gaussdb',
  'sqlserver', 'sqlite', 'duckdb', 'iris', 'trino',
]);

const normalizeKey = (value: unknown): string => String(value || '').trim().toLowerCase();

const resolveEffectiveContext = (
  dialect: string,
  context?: QueryEditorJoinCommaContext,
): {
  connectionId: string;
  dbName: string;
  schemaName: string;
  connectionConfig: Partial<ConnectionConfig> | null;
} => {
  const connectionId = String(context?.getConnectionId?.() || context?.connectionId || sharedCurrentConnectionId || '').trim();
  const sharedConn = sharedConnections.find((item) => item?.id === connectionId);
  const connectionConfig = (context?.connectionConfig || sharedConn?.config || null) as Partial<ConnectionConfig> | null;
  const normalizedDialect = String(resolveSqlDialect(dialect) || dialect || '').trim().toLowerCase();
  const explicitDb = String(context?.getDbName?.() || context?.dbName || sharedCurrentDb || '').trim();
  const fallbackConfigDb = String(connectionConfig?.database || '').trim();
  const oracleFallback = (normalizedDialect === 'oracle' || normalizedDialect === 'dameng') && connectionConfig
    ? String(resolveOracleLikeDefaultSchemaName(connectionConfig) || '').trim()
    : '';
  const dbName = explicitDb || fallbackConfigDb || oracleFallback;
  const schemaName = String(context?.getSchemaName?.() || context?.schemaName || sharedCurrentSchema || '').trim();
  return { connectionId, dbName, schemaName, connectionConfig };
};

const escapeRegexLiteral = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const isSqlServerDoubleDotTableRef = (
  maskedStatementSql: string,
  parts: string[],
  dialect: string,
): boolean => {
  const normalizedDialect = String(resolveSqlDialect(dialect) || dialect || '').trim().toLowerCase();
  if (normalizedDialect !== 'sqlserver' || parts.length !== 2) return false;
  const dbPart = escapeRegexLiteral(parts[0]);
  const tablePart = escapeRegexLiteral(parts[1]);
  const pattern = new RegExp(
    `(?:^|[^\\w$\\]])(?:\\[${dbPart}\\]|"${dbPart}"|${dbPart})\\s*\\.\\s*\\.\\s*(?:\\[${tablePart}\\]|"${tablePart}"|${tablePart})(?=$|[^\\w$\\[])`,
    'i',
  );
  return pattern.test(maskedStatementSql);
};

const matchesCatalogTableForRef = (
  table: SqlLspCatalogTable,
  ref: QueryEditorTableReference,
  effectiveDb: string,
  isDoubleDotDbRef = false,
): boolean => {
  const refParts = (ref.parts || []).filter(Boolean);
  const bareName = refParts[refParts.length - 1] || ref.tableIdent;
  if (!bareName || normalizeKey(table.name) !== normalizeKey(bareName)) {
    return false;
  }
  const tableSchema = normalizeKey(table.schema);
  const tableDb = normalizeKey(table.database);

  if (refParts.length >= 3) {
    const explicitDb = normalizeKey(refParts[refParts.length - 3]);
    const explicitSchema = normalizeKey(refParts[refParts.length - 2]);
    if (tableDb && tableDb !== explicitDb) return false;
    if (tableSchema && tableSchema !== explicitSchema) return false;
    return true;
  }
  if (refParts.length === 2) {
    const ownerOrDb = normalizeKey(refParts[0]);
    if (isDoubleDotDbRef) {
      return !tableDb || tableDb === ownerOrDb;
    }
    if (tableSchema && tableSchema === ownerOrDb) return true;
    if (tableDb && tableDb === ownerOrDb) return true;
    return !tableSchema && !tableDb;
  }

  // Unqualified table reference: never let a cached table from another database
  // shadow the currently active database.
  const activeDbKey = normalizeKey(effectiveDb);
  if (activeDbKey && tableDb && tableDb !== activeDbKey) {
    return false;
  }
  return true;
};

const rankCatalogTableMatch = (
  table: SqlLspCatalogTable,
  effectiveDb: string,
  effectiveSchema: string,
): number => {
  const dbKey = normalizeKey(effectiveDb);
  const schemaKey = normalizeKey(effectiveSchema);
  let score = 0;
  if (dbKey && normalizeKey(table.database) === dbKey) score += 4;
  if (schemaKey && normalizeKey(table.schema) === schemaKey) score += 2;
  if (table.columnsLoaded || (table.columns && table.columns.length > 0)) score += 1;
  return score;
};

const findColumnInCatalogTable = (
  table: SqlLspCatalogTable,
  columnName: string,
  dialect: string,
): { found: boolean; type?: string } => {
  if (!Array.isArray(table.columns) || table.columns.length === 0) {
    return { found: false };
  }
  const exact = table.columns.find((col) => col.name === columnName);
  if (exact) return { found: true, type: exact.type || undefined };
  if (isPgLikeDialect(dialect)) {
    const lowerExact = table.columns.find((col) => col.name === columnName.toLowerCase());
    if (lowerExact) return { found: true, type: lowerExact.type || undefined };
  }
  const targetKey = normalizeKey(columnName);
  const matched = table.columns.find((col) => normalizeKey(col.name) === targetKey);
  if (matched) return { found: true, type: matched.type || undefined };
  return { found: false };
};

const buildUnloadedTableTarget = (
  ref: QueryEditorTableReference,
  matchingTables: SqlLspCatalogTable[],
  effectiveContext: ReturnType<typeof resolveEffectiveContext>,
  dialect: string,
  isDoubleDotDbRef = false,
): UnloadedInColumnTableTarget | undefined => {
  if (!effectiveContext.connectionId) return undefined;
  const parts = (ref.parts || []).filter(Boolean);
  const bareName = parts[parts.length - 1] || ref.tableIdent;
  if (!bareName) return undefined;

  const normalizedDialect = String(resolveSqlDialect(dialect) || dialect || '').trim().toLowerCase();
  const preferredTable = matchingTables[0];
  const fallbackDb = effectiveContext.dbName || String(preferredTable?.database || '').trim();

  if (parts.length >= 3) {
    const explicitDb = parts[parts.length - 3];
    const explicitSchema = parts[parts.length - 2];
    return {
      dbName: explicitDb || fallbackDb,
      tableIdent: ref.tableIdent || bareName,
      lookupTableName: explicitSchema ? `${explicitSchema}.${bareName}` : bareName,
    };
  }

  const explicitOwner = parts.length === 2 ? parts[0] : '';
  if (isDoubleDotDbRef && explicitOwner) {
    const inferredSchema = String(preferredTable?.schema || '').trim();
    return {
      dbName: explicitOwner,
      tableIdent: ref.tableIdent || bareName,
      lookupTableName: inferredSchema ? `${inferredSchema}.${bareName}` : bareName,
    };
  }
  if (SCHEMA_QUALIFIED_ALIAS_DIALECTS.has(normalizedDialect)) {
    const inferredSchema = explicitOwner
      || effectiveContext.schemaName
      || String(preferredTable?.schema || '').trim();
    const lookupTableName = inferredSchema ? `${inferredSchema}.${bareName}` : bareName;
    return {
      dbName: fallbackDb,
      tableIdent: ref.tableIdent || bareName,
      lookupTableName,
    };
  }

  return {
    dbName: explicitOwner || fallbackDb,
    tableIdent: ref.tableIdent || bareName,
    lookupTableName: bareName,
  };
};

const buildLazyColumnsCacheKey = (
  connId: string,
  dbName: string,
  lookupTableName: string,
  dialect: string,
): string => [
  connId,
  buildQueryEditorMetadataIdentityKey(dialect, dbName),
  normalizeQueryEditorTableTargetName(lookupTableName, dialect),
].join('|');

const lookupCachedTableColumns = (
  target: UnloadedInColumnTableTarget,
  connId: string,
  dialect: string,
): ColumnDefinition[] | null => {
  if (!connId) return null;
  const cacheKey = buildLazyColumnsCacheKey(connId, target.dbName, target.lookupTableName, dialect);
  const cached = queryEditorColumnsCache.get(cacheKey);
  return Array.isArray(cached) && cached.length > 0 ? cached : null;
};

export const resolveQueryEditorInColumnTypeSync = (
  fullSql: string,
  selectionStartOffset: number,
  dialect: string,
  context?: QueryEditorJoinCommaContext,
): QueryEditorInColumnResolution => {
  const columnRef = inferEnclosingInColumnRef(fullSql, selectionStartOffset, dialect);
  if (!columnRef) {
    return { columnRef: null };
  }
  if (columnRef.forcedColumnType) {
    return { columnType: columnRef.forcedColumnType, columnRef };
  }

  const effectiveContext = resolveEffectiveContext(dialect, context);
  const statementSql = extractEnclosingSqlStatement(fullSql, selectionStartOffset, dialect);
  const references = analyzeQueryEditorTableReferences(statementSql, dialect).references;
  if (references.length === 0) {
    return { columnRef };
  }

  const cteNames = collectStatementCteNames(statementSql, dialect);
  const candidates = resolveCandidateTableReferences(references, columnRef, cteNames);
  if (candidates.length === 0) {
    return { columnRef };
  }

  const isSharedCatalogForSameConnection = !effectiveContext.connectionId
    || !sharedCurrentConnectionId
    || sharedCurrentConnectionId === effectiveContext.connectionId;
  const snapshotTables = isSharedCatalogForSameConnection
    ? (buildSqlLspCatalogSnapshot(statementSql, dialect).tables || [])
    : [];
  const maskedStatementSql = maskQueryEditorSqlLiteralsAndComments(statementSql, dialect);
  const unloadedTargets: UnloadedInColumnTableTarget[] = [];
  const seenTargetKeys = new Set<string>();

  for (const ref of candidates) {
    const refParts = (ref.parts || []).filter(Boolean);
    const doubleDotDbRef = isSqlServerDoubleDotTableRef(maskedStatementSql, refParts, dialect);
    const matchingTables = snapshotTables
      .filter((table) => matchesCatalogTableForRef(table, ref, effectiveContext.dbName, doubleDotDbRef))
      .sort((left, right) => (
        rankCatalogTableMatch(right, effectiveContext.dbName, effectiveContext.schemaName)
        - rankCatalogTableMatch(left, effectiveContext.dbName, effectiveContext.schemaName)
      ));

    let anyLoadedWithTypeCoverage = false;
    for (const table of matchingTables) {
      if (table.columnsLoaded || (table.columns && table.columns.length > 0)) {
        const lookup = findColumnInCatalogTable(table, columnRef.column, dialect);
        if (lookup.type) {
          return { columnType: lookup.type, columnRef };
        }
        // Only treat the table as loaded when it either has typed columns or
        // does not contain an untyped stub entry for the requested column.
        const hasAnyTypedColumn = (table.columns || []).some((col) => Boolean(col.type));
        if (hasAnyTypedColumn && !lookup.found) {
          anyLoadedWithTypeCoverage = true;
        }
      }
    }
    if (!anyLoadedWithTypeCoverage) {
      const target = buildUnloadedTableTarget(ref, matchingTables, effectiveContext, dialect, doubleDotDbRef);
      if (target) {
        const cachedColumns = lookupCachedTableColumns(target, effectiveContext.connectionId, dialect);
        if (cachedColumns) {
          const cachedType = findColumnTypeInDefinitions(cachedColumns, columnRef.column, dialect);
          if (cachedType) {
            return { columnType: cachedType, columnRef };
          }
          if (cachedColumns.some((col) => Boolean(getColumnDefinitionType(col)))) {
            continue;
          }
        }
        if (unloadedTargets.length < MAX_LAZY_CANDIDATE_TABLES) {
          const targetKey = `${normalizeKey(target.dbName)}\u0000${normalizeKey(target.lookupTableName)}`;
          if (!seenTargetKeys.has(targetKey)) {
            seenTargetKeys.add(targetKey);
            unloadedTargets.push(target);
          }
        }
      }
    }
  }

  return {
    columnRef,
    unloadedTableTarget: unloadedTargets[0],
    unloadedTableTargets: unloadedTargets.length > 0 ? unloadedTargets : undefined,
  };
};

const fetchAndCacheLazyTableColumns = async (
  target: UnloadedInColumnTableTarget,
  dialect: string,
  effectiveContext: ReturnType<typeof resolveEffectiveContext>,
): Promise<ColumnDefinition[]> => {
  const connId = effectiveContext.connectionId;
  const connConfig = effectiveContext.connectionConfig;
  if (!connId || !connConfig) return [];

  const config = {
    ...connConfig,
    port: Number(connConfig.port),
    password: connConfig.password || '',
    database: connConfig.database || '',
    useSSH: connConfig.useSSH || false,
    ssh: connConfig.ssh || { host: '', port: 22, user: '', password: '', keyPath: '' },
  };

  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const timeoutPromise = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), LAZY_COLUMN_FETCH_TIMEOUT_MS);
    });
    const rpcConfig = buildRpcConnectionConfig(config) as Parameters<typeof DBGetColumns>[0];
    const res = await Promise.race([
      DBGetColumns(rpcConfig, target.dbName, target.lookupTableName),
      timeoutPromise,
    ]);
    if (!res || !res.success || !Array.isArray(res.data)) {
      return [];
    }
    const columns = res.data as ColumnDefinition[];
    const cacheKey = buildLazyColumnsCacheKey(connId, target.dbName, target.lookupTableName, dialect);
    queryEditorColumnsCache.set(
      cacheKey,
      buildQueryEditorMetadataCacheScope(connId, buildQueryEditorMetadataIdentityKey(dialect, target.dbName)),
      columns,
    );
    return columns;
  } catch {
    return [];
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
};

const findColumnTypeInDefinitions = (
  columns: ColumnDefinition[],
  columnName: string,
  dialect: string,
): string | undefined => {
  const exact = columns.find((col) => getColumnDefinitionName(col) === columnName);
  if (exact) return getColumnDefinitionType(exact) || undefined;
  if (isPgLikeDialect(dialect)) {
    const lower = columns.find((col) => getColumnDefinitionName(col) === columnName.toLowerCase());
    if (lower) return getColumnDefinitionType(lower) || undefined;
  }
  const targetKey = normalizeKey(columnName);
  const matched = columns.find((col) => normalizeKey(getColumnDefinitionName(col)) === targetKey);
  return matched ? (getColumnDefinitionType(matched) || undefined) : undefined;
};

const applyFormattedSelectionEdit = (
  editor: MonacoJoinCommaEditorLike,
  selection: MonacoSelectionLike,
  selectedText: string,
  columnType: string | undefined,
  dialect: string,
): boolean => {
  const formatted = formatEditorSelectionWithComma(selectedText, {
    columnType,
    dbType: dialect,
  });
  if (!formatted || formatted === selectedText) {
    return false;
  }
  editor.pushUndoStop?.();
  editor.executeEdits?.('gonavi-join-comma', [{
    range: selection,
    text: formatted,
    forceMoveMarkers: true,
  }]);
  editor.pushUndoStop?.();
  return true;
};

const resolveJoinCommaTargetRange = (
  editor: MonacoJoinCommaEditorLike,
  model: MonacoModelLike,
  fullSql: string,
  dialect: string,
): { range: MonacoSelectionLike; startOffset: number; text: string } | null => {
  const selection = editor.getSelection?.();
  const hasSelection = Boolean(
    selection
    && (typeof selection.isEmpty === 'function'
      ? !selection.isEmpty()
      : selection.startLineNumber !== selection.endLineNumber
        || selection.startColumn !== selection.endColumn),
  );
  if (hasSelection && selection) {
    const selectedText = model.getValueInRange(selection);
    if (!selectedText || !selectedText.trim()) return null;
    return {
      range: selection,
      startOffset: model.getOffsetAt({
        lineNumber: selection.startLineNumber,
        column: selection.startColumn,
      }),
      text: selectedText,
    };
  }

  // No explicit selection: fall back to the active enclosing bracket inner content.
  if (typeof model.getPositionAt !== 'function') return null;
  const caretPos = editor.getPosition?.() ?? (selection
    ? { lineNumber: selection.startLineNumber, column: selection.startColumn }
    : null);
  if (!caretPos || caretPos.lineNumber < 1) return null;

  const caretOffset = model.getOffsetAt(caretPos);
  const pair = findSqlBracketPairAtCaret(fullSql, caretOffset, { dialect });
  if (!pair || pair.innerEndOffset <= pair.innerStartOffset) return null;

  let trimmedStart = pair.innerStartOffset;
  let trimmedEnd = pair.innerEndOffset;
  while (trimmedStart < trimmedEnd && /\s/.test(fullSql[trimmedStart])) {
    trimmedStart += 1;
  }
  while (trimmedEnd > trimmedStart && /\s/.test(fullSql[trimmedEnd - 1])) {
    trimmedEnd -= 1;
  }
  if (trimmedEnd <= trimmedStart) return null;

  const startPos = model.getPositionAt(trimmedStart);
  const endPos = model.getPositionAt(trimmedEnd);
  return {
    range: {
      startLineNumber: startPos.lineNumber,
      startColumn: startPos.column,
      endLineNumber: endPos.lineNumber,
      endColumn: endPos.column,
    },
    startOffset: trimmedStart,
    text: fullSql.slice(trimmedStart, trimmedEnd),
  };
};

export const runQueryEditorJoinWithCommaAction = (
  editor: MonacoJoinCommaEditorLike | null | undefined,
  dialect: string,
  context?: QueryEditorJoinCommaContext,
): boolean | Promise<boolean> => {
  const model = editor?.getModel?.();
  if (!editor || !model) {
    return false;
  }

  const fullSql = model.getValue();
  const target = resolveJoinCommaTargetRange(editor, model, fullSql, dialect);
  if (!target) {
    return false;
  }

  const effectiveContext = resolveEffectiveContext(dialect, context);
  const syncResolution = resolveQueryEditorInColumnTypeSync(fullSql, target.startOffset, dialect, context);
  const lazyTargets = syncResolution.unloadedTableTargets?.length
    ? syncResolution.unloadedTableTargets
    : syncResolution.unloadedTableTarget
      ? [syncResolution.unloadedTableTarget]
      : [];

  if (syncResolution.columnType !== undefined || lazyTargets.length === 0 || !syncResolution.columnRef) {
    return applyFormattedSelectionEdit(editor, target.range, target.text, syncResolution.columnType, dialect);
  }

  const initialVersionId = model.getVersionId?.();
  const initialSharedConnId = String(sharedCurrentConnectionId || '').trim();
  const initialLiveConnId = context?.getConnectionId ? String(context.getConnectionId() || '').trim() : null;
  const initialLiveDbName = context?.getDbName ? String(context.getDbName() || '').trim() : null;
  const initialLiveSchemaName = context?.getSchemaName ? String(context.getSchemaName() || '').trim() : null;
  const { columnRef } = syncResolution;
  return Promise.all(
    lazyTargets.map((lazyTarget) => fetchAndCacheLazyTableColumns(lazyTarget, dialect, effectiveContext)),
  ).then((columnLists) => {
    const latestModel = editor.getModel?.();
    if (!latestModel || latestModel !== model) {
      return false;
    }
    if (initialVersionId !== undefined && latestModel.getVersionId?.() !== initialVersionId) {
      return false;
    }
    if (initialLiveConnId !== null && String(context?.getConnectionId?.() || '').trim() !== initialLiveConnId) {
      return false;
    }
    if (initialLiveDbName !== null && String(context?.getDbName?.() || '').trim() !== initialLiveDbName) {
      return false;
    }
    if (initialLiveSchemaName !== null && String(context?.getSchemaName?.() || '').trim() !== initialLiveSchemaName) {
      return false;
    }
    if (initialLiveConnId === null && !context?.connectionId && String(sharedCurrentConnectionId || '').trim() !== initialSharedConnId) {
      return false;
    }
    let resolvedType: string | undefined;
    for (const columns of columnLists) {
      resolvedType = findColumnTypeInDefinitions(columns, columnRef.column, dialect);
      if (resolvedType) break;
    }
    return applyFormattedSelectionEdit(editor, target.range, target.text, resolvedType, dialect);
  });
};
