import { t as translate } from '../../../i18n';
import {
  _g,
  QUERY_EDITOR_MONACO_LANGUAGE_IDS,
} from '../queryEditorCompletionState';
import { isSharedQueryEditorModelCurrent, isSqlCompletionRequestCancelled } from '../queryEditorLazyTablesCache';
import { buildSqlLspCatalogSnapshot, resolveActiveSqlLspDialectContext } from './sqlLspCatalogBuilder';
import { getSqlLspDiagnosticsForModel } from './sqlLspDiagnostics';
import { sqlLspDefinition, sqlLspHover, sqlLspRename, sqlLspSelectionRange } from './sqlLspRpc';
import type { SqlLspRange } from './sqlLspTypes';

const SQL_LSP_PROVIDERS_VERSION = '20261231-sql-lsp-v3';
const SQL_LSP_PROVIDERS_MODULE_TOKEN = {};
const SKIP_HOVER_KEYWORDS = new Set([
  'select', 'from', 'where', 'and', 'or', 'not', 'in', 'is', 'null', 'as', 'on',
  'join', 'left', 'right', 'inner', 'outer', 'full', 'cross', 'group', 'order',
  'by', 'having', 'limit', 'offset', 'union', 'all', 'distinct', 'case', 'when',
  'then', 'else', 'end', 'insert', 'into', 'values', 'update', 'set', 'delete',
  'create', 'table', 'view', 'index', 'drop', 'alter', 'with', 'recursive',
  'between', 'like', 'ilike', 'exists', 'asc', 'desc', 'true', 'false',
]);

const rangesIntersect = (a: SqlLspRange, b: any): boolean => {
  const bStartLine = Number(b?.startLineNumber || 0);
  const bStartCol = Number(b?.startColumn || 0);
  const bEndLine = Number(b?.endLineNumber || bStartLine);
  const bEndCol = Number(b?.endColumn || bStartCol);
  if (a.endLine < bStartLine || a.startLine > bEndLine) return false;
  if (a.endLine === bStartLine && a.endColumn < bStartCol) return false;
  if (a.startLine === bEndLine && a.startColumn > bEndCol) return false;
  return true;
};

const toMonacoRange = (monaco: any, r: SqlLspRange) =>
  new monaco.Range(r.startLine, r.startColumn, r.endLine, r.endColumn);

const createSqlSelectionRangeProvider = (monaco: any) => ({
  provideSelectionRanges: async (
    model: any,
    positions: Array<{ lineNumber: number; column: number }>,
    token?: { isCancellationRequested?: boolean },
  ) => {
    if (!isSharedQueryEditorModelCurrent(model) || isSqlCompletionRequestCancelled(token)) {
      return [];
    }
    const sql = String(model?.getValue?.() || '');
    if (!sql.trim() || !Array.isArray(positions) || positions.length === 0) {
      return [];
    }
    const { dialect, driver, oceanBaseProtocol } = resolveActiveSqlLspDialectContext();
    const resp = await sqlLspSelectionRange({
      sql,
      positions: positions.map((pos) => ({ line: pos.lineNumber, column: pos.column })),
      dialect,
      driver,
      oceanBaseProtocol,
    });
    if (isSqlCompletionRequestCancelled(token) || !resp?.supported || !Array.isArray(resp.chains)) {
      return [];
    }
    return resp.chains.map((chain) => (
      Array.isArray(chain)
        ? chain.map((node) => ({ range: toMonacoRange(monaco, node.range) }))
        : []
    ));
  },
});

/**
 * Registers Monaco CodeAction (QuickFix), Definition (F12), Rename (F2), and
 * Alias/CTE Hover providers backed by GoNavi's embedded Go SQL Language Service.
 */
export const registerQueryEditorSqlLspProviders = (monaco: any): void => {
  if (!monaco?.languages) return;
  if (!_g.__gonaviSqlLspProviderState) {
    _g.__gonaviSqlLspProviderState = { registered: false, version: '', moduleToken: null, disposables: [] as any[] };
  }
  const state = _g.__gonaviSqlLspProviderState;
  const shouldRegister = !state.registered
    || state.version !== SQL_LSP_PROVIDERS_VERSION
    || state.moduleToken !== SQL_LSP_PROVIDERS_MODULE_TOKEN;
  if (!shouldRegister) return;

  state.registered = true;
  state.version = SQL_LSP_PROVIDERS_VERSION;
  state.moduleToken = SQL_LSP_PROVIDERS_MODULE_TOKEN;
  if (Array.isArray(state.disposables)) {
    state.disposables.forEach((d: any) => d?.dispose?.());
    state.disposables.length = 0;
  } else {
    state.disposables = [];
  }

  const codeActionProvider = {
    provideCodeActions: (model: any, range: any) => {
      if (!isSharedQueryEditorModelCurrent(model)) {
        return { actions: [], dispose: () => {} };
      }
      const diags = getSqlLspDiagnosticsForModel(model);
      const actions: any[] = [];
      for (const diag of diags) {
        if (!diag.quickFixes?.length || !rangesIntersect(diag.range, range)) {
          continue;
        }
        for (const fix of diag.quickFixes) {
          actions.push({
            title: fix.title,
            kind: 'quickfix',
            isPreferred: actions.length === 0,
            edit: {
              edits: fix.edits.map((edit) => ({
                resource: model.uri,
                textEdit: {
                  range: toMonacoRange(monaco, edit.range),
                  text: edit.newText,
                },
              })),
            },
          });
        }
      }
      return { actions, dispose: () => {} };
    },
  };

  const definitionProvider = {
    provideDefinition: async (model: any, position: any, token?: { isCancellationRequested?: boolean }) => {
      if (!isSharedQueryEditorModelCurrent(model) || isSqlCompletionRequestCancelled(token)) {
        return null;
      }
      const sql = String(model?.getValue?.() || '');
      if (!sql.trim()) return null;
      const { dialect, driver, oceanBaseProtocol } = resolveActiveSqlLspDialectContext();
      const resp = await sqlLspDefinition({
        sql,
        line: position.lineNumber,
        column: position.column,
        dialect,
        driver,
        oceanBaseProtocol,
      });
      if (isSqlCompletionRequestCancelled(token) || !resp?.found || !resp.targetRange) {
        return null;
      }
      return {
        uri: model.uri,
        range: toMonacoRange(monaco, resp.targetRange),
      };
    },
  };

  const renameProvider = {
    provideRenameEdits: async (
      model: any,
      position: any,
      newName: string,
      token?: { isCancellationRequested?: boolean },
    ) => {
      if (!isSharedQueryEditorModelCurrent(model) || isSqlCompletionRequestCancelled(token)) {
        return null;
      }
      const sql = String(model?.getValue?.() || '');
      if (!sql.trim() || !String(newName || '').trim()) return null;
      const { dialect, driver, oceanBaseProtocol } = resolveActiveSqlLspDialectContext();
      const resp = await sqlLspRename({
        sql,
        line: position.lineNumber,
        column: position.column,
        newName: String(newName).trim(),
        dialect,
        driver,
        oceanBaseProtocol,
      });
      if (isSqlCompletionRequestCancelled(token) || !resp?.found || !resp.edits?.length) {
        return null;
      }
      return {
        edits: resp.edits.map((edit) => ({
          resource: model.uri,
          textEdit: {
            range: toMonacoRange(monaco, edit.range),
            text: edit.newText,
          },
        })),
      };
    },
  };

  const scopeHoverProvider = {
    provideHover: async (model: any, position: any, token?: { isCancellationRequested?: boolean }) => {
      if (!isSharedQueryEditorModelCurrent(model) || isSqlCompletionRequestCancelled(token)) {
        return null;
      }
      // Skip RPC round-trip when hovering common SQL keywords or pure numbers.
      const hoveredWord = String(model?.getWordAtPosition?.(position)?.word || '').trim().toLowerCase();
      if (hoveredWord && (SKIP_HOVER_KEYWORDS.has(hoveredWord) || /^\d+$/.test(hoveredWord))) {
        return null;
      }
      const sql = String(model?.getValue?.() || '');
      if (!sql.trim()) return null;
      const { dialect, driver, oceanBaseProtocol } = resolveActiveSqlLspDialectContext();
      const catalog = buildSqlLspCatalogSnapshot(sql, dialect);
      const resp = await sqlLspHover({
        sql,
        line: position.lineNumber,
        column: position.column,
        dialect,
        driver,
        oceanBaseProtocol,
        catalog,
      });
      if (isSqlCompletionRequestCancelled(token) || !resp?.found || !resp.range) {
        return null;
      }
      const stmtNum = String(resp.statement || 1);
      const aliasName = resp.name || String(resp.title || '').split('→')[0].trim();
      const titleLine = resp.kind === 'cte'
        ? translate('sql_lsp.hover.cte_title', { name: resp.name || resp.targetTable || resp.title || '', statement: stmtNum })
        : resp.kind === 'derived'
          ? translate('sql_lsp.hover.derived_title', { name: resp.name || resp.targetTable || resp.title || '', statement: stmtNum })
          : translate('sql_lsp.hover.alias_title', {
            alias: aliasName,
            target: resp.targetTable || '',
            statement: stmtNum,
          });
      const lines = [`**${titleLine}**`];
      if (resp.columns && resp.columns.length > 0) {
        lines.push(`${translate('sql_lsp.hover.columns_label')}: \`${resp.columns.join('`, `')}\``);
      }
      return {
        range: toMonacoRange(monaco, resp.range),
        contents: [{ value: lines.join('\n\n') }],
      };
    },
  };

  const selectionRangeProvider = createSqlSelectionRangeProvider(monaco);

  QUERY_EDITOR_MONACO_LANGUAGE_IDS.forEach((languageId) => {
    if (typeof monaco.languages.registerCodeActionProvider === 'function') {
      state.disposables.push(monaco.languages.registerCodeActionProvider(languageId, codeActionProvider));
    }
    if (typeof monaco.languages.registerDefinitionProvider === 'function') {
      state.disposables.push(monaco.languages.registerDefinitionProvider(languageId, definitionProvider));
    }
    if (typeof monaco.languages.registerRenameProvider === 'function') {
      state.disposables.push(monaco.languages.registerRenameProvider(languageId, renameProvider));
    }
    if (typeof monaco.languages.registerHoverProvider === 'function') {
      state.disposables.push(monaco.languages.registerHoverProvider(languageId, scopeHoverProvider));
    }
    if (typeof monaco.languages.registerSelectionRangeProvider === 'function') {
      state.disposables.push(monaco.languages.registerSelectionRangeProvider(languageId, selectionRangeProvider));
    }
  });
};
