import { t as translate } from '../../../i18n';
import { buildMetadataIdentityKey } from '../../../utils/metadataIdentity';
import {
  sharedTablesData,
  sharedVisibleDbs,
} from '../queryEditorCompletionState';
import {
  createEmptySqlCompletionResult,
  createSqlCompletionResult,
  isSqlCompletionRequestCancelled,
} from '../queryEditorLazyTablesCache';
import {
  buildCompletionDocumentation,
  resolveQueryEditorCompletionFilterText,
} from '../QueryEditorHelpers';
import { buildSqlLspCatalogSnapshot, resolveActiveSqlLspDialectContext } from './sqlLspCatalogBuilder';
import { sqlLspComplete } from './sqlLspRpc';
import type { SqlLspCompletionItem } from './sqlLspTypes';

const MAX_LAZY_COLUMN_FETCH_TABLES = 4;

export interface ResolveSqlLspQualifierCompletionInput {
  model: any;
  position: { lineNumber: number; column: number };
  activeDialect: string;
  currentDb: string;
  qualifier: string;
  rawPrefix: string;
  isTableSourceCompletion: boolean;
  monaco: any;
  range: any;
  token?: { isCancellationRequested?: boolean };
  quoteCompletionPart: (part: string) => string;
  applyCompletionFragmentCase: (value: string, typedPrefix: string) => string;
  getCompletionColumnsForAlias: (
    tableInfo: { dbName: string; tableName: string; explicitOwnerName?: string },
    currentDatabase: string,
  ) => Promise<any[]>;
}

const isKnownLocalDatabaseOrSchema = (qualifier: string, activeDialect: string): boolean => {
  const key = buildMetadataIdentityKey(activeDialect, qualifier);
  if (!key) return false;
  if (sharedVisibleDbs.some((db) => buildMetadataIdentityKey(activeDialect, db) === key)) {
    return true;
  }
  return sharedTablesData.some((tbl) => {
    const raw = String(tbl?.tableName || '');
    const dot = raw.indexOf('.');
    if (dot <= 0) return false;
    return buildMetadataIdentityKey(activeDialect, raw.slice(0, dot)) === key;
  });
};

const toMonacoSqlLspSuggestion = (
  item: SqlLspCompletionItem,
  monaco: any,
  range: any,
  rawPrefix: string,
  quoteCompletionPart: (part: string) => string,
  applyCompletionFragmentCase: (value: string, typedPrefix: string) => string,
): any => {
  const prefixLower = rawPrefix.toLowerCase();
  const baseInsert = item.insertText || item.label;
  if (item.kind === 'column') {
    const detail = item.detail || (item.tableName ? `${item.tableName}` : '');
    return {
      label: item.label,
      kind: monaco.languages.CompletionItemKind.Field,
      insertText: quoteCompletionPart(applyCompletionFragmentCase(baseInsert, rawPrefix)),
      detail,
      documentation: buildCompletionDocumentation(item.documentation),
      filterText: resolveQueryEditorCompletionFilterText(prefixLower, [item.label]) || item.label,
      range,
      sortText: item.sortText || `01${item.label}`,
    };
  }
  if (item.kind === 'cte') {
    return {
      label: item.label,
      kind: monaco.languages.CompletionItemKind.Module,
      insertText: quoteCompletionPart(baseInsert),
      detail: item.detail || translate('sql_lsp.completion.cte_detail'),
      filterText: resolveQueryEditorCompletionFilterText(prefixLower, [item.label]) || item.label,
      range,
      sortText: item.sortText || `00${item.label}`,
    };
  }
  if (item.kind === 'alias') {
    const target = item.detail || item.tableName || '';
    return {
      label: item.label,
      kind: monaco.languages.CompletionItemKind.Variable,
      insertText: baseInsert,
      detail: target
        ? translate('sql_lsp.completion.alias_detail', { target })
        : translate('sql_lsp.completion.cte_detail'),
      filterText: resolveQueryEditorCompletionFilterText(prefixLower, [item.label]) || item.label,
      range,
      sortText: item.sortText || `005${item.label}`,
    };
  }
  return {
    label: item.label,
    kind: monaco.languages.CompletionItemKind.Class,
    insertText: quoteCompletionPart(applyCompletionFragmentCase(baseInsert, rawPrefix)),
    detail: item.detail || '',
    documentation: buildCompletionDocumentation(item.documentation),
    filterText: resolveQueryEditorCompletionFilterText(prefixLower, [item.label]) || item.label,
    range,
    sortText: item.sortText || `02${item.label}`,
  };
};

/**
 * Resolves qualifier completion (`alias.`, `cte.`, `derived.`, `db.table.`) via Go's
 * embedded SQL Language Service. Returns `undefined` when Go RPC is unavailable or when
 * a database/schema qualifier should be enriched by the local lazy table/view/routine loader.
 */
export const resolveSqlLspQualifierCompletion = async ({
  model,
  position,
  activeDialect,
  currentDb,
  qualifier,
  rawPrefix,
  isTableSourceCompletion,
  monaco,
  range,
  token,
  quoteCompletionPart,
  applyCompletionFragmentCase,
  getCompletionColumnsForAlias,
}: ResolveSqlLspQualifierCompletionInput): Promise<{ suggestions: any[]; incomplete?: boolean } | undefined> => {
  const fullSql = String(model?.getValue?.() || '');
  if (!fullSql) return undefined;

  const { dialect, driver, oceanBaseProtocol } = resolveActiveSqlLspDialectContext();
  const effectiveDialect = dialect || activeDialect;
  let resp = await sqlLspComplete({
    sql: fullSql,
    line: position.lineNumber,
    column: position.column,
    dialect: effectiveDialect,
    driver,
    oceanBaseProtocol,
    catalog: buildSqlLspCatalogSnapshot(fullSql, effectiveDialect),
  });
  if (isSqlCompletionRequestCancelled(token)) {
    return createEmptySqlCompletionResult();
  }
  if (!resp) {
    return undefined;
  }

  // Lazy-load columns for tables referenced by the active scope's alias/CTE when needed.
  if (Array.isArray(resp.needsColumns) && resp.needsColumns.length > 0) {
    const needs = resp.needsColumns.slice(0, MAX_LAZY_COLUMN_FETCH_TABLES);
    for (const need of needs) {
      if (isSqlCompletionRequestCancelled(token)) {
        return createEmptySqlCompletionResult();
      }
      if (!need?.table) continue;
      await getCompletionColumnsForAlias(
        {
          dbName: need.database || currentDb,
          tableName: need.table,
          explicitOwnerName: need.schema || (need.database && need.database !== currentDb ? need.database : ''),
        },
        currentDb,
      );
    }
    if (isSqlCompletionRequestCancelled(token)) {
      return createEmptySqlCompletionResult();
    }
    const retried = await sqlLspComplete({
      sql: fullSql,
      line: position.lineNumber,
      column: position.column,
      dialect: effectiveDialect,
      driver,
      oceanBaseProtocol,
      catalog: buildSqlLspCatalogSnapshot(fullSql, effectiveDialect),
    });
    if (isSqlCompletionRequestCancelled(token)) {
      return createEmptySqlCompletionResult();
    }
    if (retried) {
      resp = retried;
    }
  }

  if (!resp.handled) {
    return undefined;
  }

  const items = Array.isArray(resp.items) ? resp.items : [];
  // Column results come from an active-scope alias, CTE, derived table, or 3-part db.table.
  if (items.length > 0 && items[0].kind === 'column') {
    const suggestions = items.map((item) => toMonacoSqlLspSuggestion(
      item, monaco, range, rawPrefix, quoteCompletionPart, applyCompletionFragmentCase,
    ));
    return createSqlCompletionResult(suggestions);
  }

  // Defer DB/schema qualifiers to local loaders so lazy cross-DB tables, views,
  // synonyms, routines, and auto-alias insertion remain full-featured.
  if (
    (items.length > 0 && items[0].kind === 'table')
    || (isTableSourceCompletion && isKnownLocalDatabaseOrSchema(qualifier, activeDialect))
    || (!items.length && isKnownLocalDatabaseOrSchema(qualifier, activeDialect) && !resp.needsColumns?.length)
  ) {
    return undefined;
  }

  // Strict qualifier isolation: unmatched `b.` returns empty instead of dumping global objects.
  if (resp.stopFallthrough) {
    return createEmptySqlCompletionResult();
  }
  return undefined;
};

export interface ResolveSqlLspScopeSuggestionsInput {
  model: any;
  position: { lineNumber: number; column: number };
  activeDialect: string;
  rawWordPrefix: string;
  monaco: any;
  range: any;
  token?: { isCancellationRequested?: boolean };
  quoteCompletionPart: (part: string) => string;
  applyCompletionFragmentCase: (value: string, typedPrefix: string) => string;
}

/**
 * Fetches active-statement CTE names, table aliases, and CTE/derived-table virtual columns
 * from Go's embedded SQL Language Service to augment unqualified completion lists.
 */
export const resolveSqlLspScopeSuggestions = async ({
  model,
  position,
  activeDialect,
  rawWordPrefix,
  monaco,
  range,
  token,
  quoteCompletionPart,
  applyCompletionFragmentCase,
}: ResolveSqlLspScopeSuggestionsInput): Promise<any[]> => {
  const fullSql = String(model?.getValue?.() || '');
  if (!fullSql) return [];
  const { dialect, driver, oceanBaseProtocol } = resolveActiveSqlLspDialectContext();
  const effectiveDialect = dialect || activeDialect;
  const resp = await sqlLspComplete({
    sql: fullSql,
    line: position.lineNumber,
    column: position.column,
    dialect: effectiveDialect,
    driver,
    oceanBaseProtocol,
    catalog: buildSqlLspCatalogSnapshot(fullSql, effectiveDialect),
  });
  if (isSqlCompletionRequestCancelled(token) || !resp || !Array.isArray(resp.items) || resp.items.length === 0) {
    return [];
  }
  return resp.items.map((item) => toMonacoSqlLspSuggestion(
    item, monaco, range, rawWordPrefix, quoteCompletionPart, applyCompletionFragmentCase,
  ));
};
