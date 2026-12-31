import { DBGetColumns } from '../../../../wailsjs/go/app/App';
import { buildRpcConnectionConfig } from '../../../utils/connectionRpcConfig';
import { getColumnDefinitionName, getColumnDefinitionType } from '../../../utils/columnDefinition';
import { formatEditorSelectionWithComma } from '../../../utils/sqlCommaJoin';
import { isPgLikeDialect, resolveSqlDialect } from '../../../utils/sqlDialect';
import type { ColumnDefinition } from '../../../types';
import {
  sharedConnections,
  sharedCurrentConnectionId,
  sharedCurrentDb,
  sharedCurrentSchema,
} from '../queryEditorCompletionState';
import { buildQueryEditorMetadataIdentityKey } from '../queryEditorCompletionTables';
import { normalizeQueryEditorTableTargetName } from '../queryEditorHoverDdl';
import {
  buildQueryEditorMetadataCacheScope,
  queryEditorColumnsCache,
} from '../queryEditorMetadataCaches';
import { maskQueryEditorSqlLiteralsAndComments } from '../queryEditorSqlScan';
import { analyzeQueryEditorTableReferences } from '../queryEditorTableReferences';
import type { QueryEditorTableReference } from '../queryEditorReferenceIdentity';
import { buildSqlLspCatalogSnapshot } from '../sqlLsp/sqlLspCatalogBuilder';
import type { SqlLspCatalogTable } from '../sqlLsp/sqlLspTypes';
import { findSqlBracketPairAtCaret } from './queryEditorBracketSelection';

export interface InferredInColumnRef {
  qualifier?: string;
  column: string;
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

const BACKWARD_IN_SCAN_WINDOW_CHARS = 8192;
const LAZY_COLUMN_FETCH_TIMEOUT_MS = 1200;

const SQL_CLAUSE_KEYWORDS = new Set([
  'select', 'from', 'where', 'and', 'or', 'not', 'in', 'is', 'null', 'as',
  'join', 'left', 'right', 'inner', 'outer', 'full', 'cross', 'on', 'using',
  'group', 'order', 'by', 'having', 'limit', 'offset', 'union', 'except', 'intersect',
  'case', 'when', 'then', 'else', 'end', 'exists', 'between', 'like', 'values', 'set',
]);

const normalizeKey = (value: unknown): string => String(value || '').trim().toLowerCase();

const stripIdentQuotes = (raw: string): string => {
  const trimmed = raw.trim();
  if (trimmed.length >= 2) {
    if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
      return trimmed.slice(1, -1).replace(/""/g, '"').trim();
    }
    if (trimmed.startsWith('`') && trimmed.endsWith('`')) {
      return trimmed.slice(1, -1).replace(/``/g, '`').trim();
    }
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      return trimmed.slice(1, -1).replace(/\]\]/g, ']').trim();
    }
  }
  return trimmed;
};

const isIdentBodyChar = (ch: string): boolean => /[A-Za-z0-9_$#\u0080-\uffff]/.test(ch);

const readBackwardIdentToken = (
  rawSql: string,
  maskedSql: string,
  endIdx: number,
): { value: string; startIdx: number } | null => {
  let pos = endIdx;
  while (pos >= 0 && /\s/.test(maskedSql[pos])) {
    pos -= 1;
  }
  if (pos < 0) return null;

  const ch = rawSql[pos];
  if (ch === '"' || ch === '`' || ch === ']') {
    const openChar = ch === ']' ? '[' : ch;
    let i = pos - 1;
    while (i >= 0) {
      if (rawSql[i] === openChar) {
        if (openChar !== '[' && i > 0 && rawSql[i - 1] === openChar) {
          i -= 2;
          continue;
        }
        return {
          value: stripIdentQuotes(rawSql.slice(i, pos + 1)),
          startIdx: i,
        };
      }
      i -= 1;
    }
    return null;
  }

  if (!isIdentBodyChar(maskedSql[pos])) return null;
  let start = pos;
  while (start > 0 && isIdentBodyChar(maskedSql[start - 1])) {
    start -= 1;
  }
  return {
    value: rawSql.slice(start, pos + 1),
    startIdx: start,
  };
};

export const extractEnclosingSqlStatement = (
  fullSql: string,
  offset: number,
  dialect = '',
): string => {
  const source = String(fullSql || '');
  if (!source) return '';
  const safeOffset = Math.max(0, Math.min(offset, source.length));
  const masked = maskQueryEditorSqlLiteralsAndComments(source, dialect);

  let stmtStart = 0;
  for (let i = safeOffset - 1; i >= 0; i -= 1) {
    if (masked[i] === ';') {
      stmtStart = i + 1;
      break;
    }
  }
  let stmtEnd = source.length;
  for (let i = safeOffset; i < source.length; i += 1) {
    if (masked[i] === ';') {
      stmtEnd = i;
      break;
    }
  }
  return source.slice(stmtStart, stmtEnd);
};

export const inferEnclosingInColumnRef = (
  fullSql: string,
  selectionStartOffset: number,
  dialect = '',
): InferredInColumnRef | null => {
  const source = String(fullSql || '');
  if (!source || selectionStartOffset <= 0) return null;

  const prefixEnd = Math.min(selectionStartOffset, source.length);
  const windowStart = Math.max(0, prefixEnd - BACKWARD_IN_SCAN_WINDOW_CHARS);
  const rawWindow = source.slice(windowStart, prefixEnd);
  const maskedWindow = maskQueryEditorSqlLiteralsAndComments(rawWindow, dialect);

  // Locate the nearest enclosing unmatched `(` before the selection start.
  let openParenIdx = -1;
  let parenDepth = 0;
  for (let i = maskedWindow.length - 1; i >= 0; i -= 1) {
    const ch = maskedWindow[i];
    if (ch === ';') return null;
    if (ch === ')') {
      parenDepth += 1;
      continue;
    }
    if (ch === '(') {
      if (parenDepth === 0) {
        openParenIdx = i;
        break;
      }
      parenDepth -= 1;
    }
  }
  if (openParenIdx < 0) return null;

  const inToken = readBackwardIdentToken(rawWindow, maskedWindow, openParenIdx - 1);
  if (!inToken || normalizeKey(inToken.value) !== 'in') return null;

  let cursor = inToken.startIdx - 1;
  let columnToken = readBackwardIdentToken(rawWindow, maskedWindow, cursor);
  if (columnToken && normalizeKey(columnToken.value) === 'not') {
    cursor = columnToken.startIdx - 1;
    columnToken = readBackwardIdentToken(rawWindow, maskedWindow, cursor);
  }
  if (!columnToken || !columnToken.value) return null;
  if (SQL_CLAUSE_KEYWORDS.has(normalizeKey(columnToken.value))) return null;

  // Check for an optional qualifier (`alias.col` or `table.col`).
  let dotPos = columnToken.startIdx - 1;
  while (dotPos >= 0 && /\s/.test(maskedWindow[dotPos])) {
    dotPos -= 1;
  }
  if (dotPos >= 0 && maskedWindow[dotPos] === '.') {
    const qualifierToken = readBackwardIdentToken(rawWindow, maskedWindow, dotPos - 1);
    if (qualifierToken?.value) {
      return { qualifier: qualifierToken.value, column: columnToken.value };
    }
  }
  return { column: columnToken.value };
};

const matchesCatalogTableForRef = (
  table: SqlLspCatalogTable,
  ref: QueryEditorTableReference,
): boolean => {
  const refParts = (ref.parts || []).filter(Boolean);
  const bareName = refParts[refParts.length - 1] || ref.tableIdent;
  if (!bareName || normalizeKey(table.name) !== normalizeKey(bareName)) {
    return false;
  }
  if (refParts.length >= 2) {
    const ownerOrDb = normalizeKey(refParts[refParts.length - 2]);
    const tableSchema = normalizeKey(table.schema);
    const tableDb = normalizeKey(table.database);
    if (tableSchema && tableSchema === ownerOrDb) return true;
    if (tableDb && tableDb === ownerOrDb) return true;
    return !tableSchema && !tableDb;
  }
  return true;
};

const findColumnTypeInCatalogTable = (
  table: SqlLspCatalogTable,
  columnName: string,
  dialect: string,
): string | undefined => {
  if (!Array.isArray(table.columns) || table.columns.length === 0) return undefined;
  const exact = table.columns.find((col) => col.name === columnName);
  if (exact?.type) return exact.type;
  if (isPgLikeDialect(dialect)) {
    const lowerExact = table.columns.find((col) => col.name === columnName.toLowerCase());
    if (lowerExact?.type) return lowerExact.type;
  }
  const targetKey = normalizeKey(columnName);
  const matched = table.columns.find((col) => normalizeKey(col.name) === targetKey);
  return matched?.type || undefined;
};

const resolveCandidateReferences = (
  references: QueryEditorTableReference[],
  columnRef: InferredInColumnRef,
): QueryEditorTableReference[] => {
  if (!columnRef.qualifier) return references;
  const qualKey = normalizeKey(columnRef.qualifier);
  const aliasMatches = references.filter((ref) => normalizeKey(ref.alias) === qualKey);
  if (aliasMatches.length > 0) return aliasMatches;
  return references.filter((ref) => {
    const parts = ref.parts || [];
    const bare = parts[parts.length - 1] || ref.tableIdent;
    return normalizeKey(bare) === qualKey;
  });
};

const SCHEMA_QUALIFIED_ALIAS_DIALECTS = new Set([
  'postgres', 'kingbase', 'highgo', 'vastbase', 'opengauss', 'gaussdb',
  'sqlserver', 'sqlite', 'duckdb', 'iris', 'trino',
]);

const buildUnloadedTableTarget = (
  ref: QueryEditorTableReference,
  currentDb: string,
  currentSchema: string,
  dialect: string,
): UnloadedInColumnTableTarget | undefined => {
  if (!String(sharedCurrentConnectionId || '').trim()) return undefined;
  const parts = (ref.parts || []).filter(Boolean);
  const bareName = parts[parts.length - 1] || ref.tableIdent;
  if (!bareName) return undefined;

  const normalizedDialect = String(resolveSqlDialect(dialect) || dialect || '').trim().toLowerCase();
  const explicitOwner = parts.length >= 2 ? parts[parts.length - 2] : '';
  if (SCHEMA_QUALIFIED_ALIAS_DIALECTS.has(normalizedDialect)) {
    const schemaPrefix = explicitOwner || currentSchema;
    const lookupTableName = schemaPrefix ? `${schemaPrefix}.${bareName}` : bareName;
    return {
      dbName: currentDb,
      tableIdent: ref.tableIdent || bareName,
      lookupTableName,
    };
  }

  return {
    dbName: explicitOwner || currentDb,
    tableIdent: ref.tableIdent || bareName,
    lookupTableName: bareName,
  };
};

export const resolveQueryEditorInColumnTypeSync = (
  fullSql: string,
  selectionStartOffset: number,
  dialect: string,
): QueryEditorInColumnResolution => {
  const columnRef = inferEnclosingInColumnRef(fullSql, selectionStartOffset, dialect);
  if (!columnRef) {
    return { columnRef: null };
  }

  const statementSql = extractEnclosingSqlStatement(fullSql, selectionStartOffset, dialect);
  const references = analyzeQueryEditorTableReferences(statementSql, dialect).references;
  if (references.length === 0) {
    return { columnRef };
  }

  const candidates = resolveCandidateReferences(references, columnRef);
  if (candidates.length === 0) {
    return { columnRef };
  }

  const snapshot = buildSqlLspCatalogSnapshot(statementSql, dialect);
  const snapshotTables = snapshot.tables || [];
  let unloadedRef: QueryEditorTableReference | undefined;

  for (const ref of candidates) {
    const matchingTables = snapshotTables.filter((table) => matchesCatalogTableForRef(table, ref));
    let anyLoaded = false;
    for (const table of matchingTables) {
      if (table.columnsLoaded || (table.columns && table.columns.length > 0)) {
        anyLoaded = true;
        const foundType = findColumnTypeInCatalogTable(table, columnRef.column, dialect);
        if (foundType) {
          return { columnType: foundType, columnRef };
        }
      }
    }
    if (!anyLoaded && !unloadedRef) {
      unloadedRef = ref;
    }
  }

  return {
    columnRef,
    unloadedTableTarget: unloadedRef
      ? buildUnloadedTableTarget(
        unloadedRef,
        String(sharedCurrentDb || '').trim(),
        String(sharedCurrentSchema || '').trim(),
        dialect,
      )
      : undefined,
  };
};

const fetchAndCacheLazyTableColumns = async (
  target: UnloadedInColumnTableTarget,
  dialect: string,
): Promise<ColumnDefinition[]> => {
  const connId = String(sharedCurrentConnectionId || '').trim();
  const conn = sharedConnections.find((item) => item?.id === connId);
  if (!connId || !conn?.config) return [];

  const config = {
    ...conn.config,
    port: Number(conn.config.port),
    password: conn.config.password || '',
    database: conn.config.database || '',
    useSSH: conn.config.useSSH || false,
    ssh: conn.config.ssh || { host: '', port: 22, user: '', password: '', keyPath: '' },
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
    const cacheKey = [
      connId,
      buildQueryEditorMetadataIdentityKey(dialect, target.dbName),
      normalizeQueryEditorTableTargetName(target.lookupTableName, dialect),
    ].join('|');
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

  const syncResolution = resolveQueryEditorInColumnTypeSync(fullSql, target.startOffset, dialect);

  if (syncResolution.columnType !== undefined || !syncResolution.unloadedTableTarget || !syncResolution.columnRef) {
    return applyFormattedSelectionEdit(editor, target.range, target.text, syncResolution.columnType, dialect);
  }

  const initialVersionId = model.getVersionId?.();
  const initialConnId = String(sharedCurrentConnectionId || '').trim();
  const { unloadedTableTarget, columnRef } = syncResolution;
  return fetchAndCacheLazyTableColumns(unloadedTableTarget, dialect).then((columns) => {
    const latestModel = editor.getModel?.();
    if (!latestModel || latestModel !== model) {
      return false;
    }
    if (initialVersionId !== undefined && latestModel.getVersionId?.() !== initialVersionId) {
      return false;
    }
    if (String(sharedCurrentConnectionId || '').trim() !== initialConnId) {
      return false;
    }
    const resolvedType = findColumnTypeInDefinitions(columns, columnRef.column, dialect);
    return applyFormattedSelectionEdit(editor, target.range, target.text, resolvedType, dialect);
  });
};
