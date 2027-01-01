import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveBoundedSqlStatementContext } from '../queryEditorBoundedStatementContext';
import { selectUnqualifiedCompletionSynonyms } from '../queryEditorCompletionCandidates';
import { analyzeQueryEditorTableReferences } from '../queryEditorTableReferences';
import {
  _g,
  setSharedActiveEditorModelUri,
  setSharedAllColumnsData,
  setSharedConnections,
  setSharedCurrentConnectionId,
  setSharedCurrentDb,
  setSharedCurrentSchema,
  setSharedMaterializedViewsData,
  setSharedQueryEditorMetadataGeneration,
  setSharedSynonymsData,
  setSharedTablesData,
  setSharedViewsData,
  setSharedVisibleDbs,
} from '../queryEditorCompletionState';
import { clearQueryEditorMetadataCaches, queryEditorColumnsCache, buildQueryEditorMetadataCacheScope } from '../queryEditorMetadataCaches';
import { buildQueryEditorMetadataIdentityKey } from '../queryEditorCompletionTables';
import { normalizeQueryEditorTableTargetName } from '../queryEditorHoverDdl';
import { buildSqlLspCatalogSnapshot } from './sqlLspCatalogBuilder';
import { resolveSqlLspQualifierCompletion, resolveSqlLspScopeSuggestions } from './sqlLspCompletionBridge';
import {
  attachQueryEditorSqlLspDiagnostics,
  getSqlLspDiagnosticsForModel,
  SQL_LSP_MARKER_OWNER,
} from './sqlLspDiagnostics';
import { registerQueryEditorSqlLspProviders } from './sqlLspProviders';
import {
  bindQueryEditorSqlClauseSuggestTrigger,
  shouldAutoTriggerColumnClauseSuggest,
} from './sqlLspClauseSuggestTrigger';

const createMockMonaco = () => {
  const markersByUri = new Map<string, any[]>();
  const codeActionProviders: any[] = [];
  const definitionProviders: any[] = [];
  const renameProviders: any[] = [];
  const hoverProviders: any[] = [];
  const selectionRangeProviders: any[] = [];

  class MockRange {
    startLineNumber: number;
    startColumn: number;
    endLineNumber: number;
    endColumn: number;
    constructor(sl: number, sc: number, el: number, ec: number) {
      this.startLineNumber = sl;
      this.startColumn = sc;
      this.endLineNumber = el;
      this.endColumn = ec;
    }
  }

  const monaco = {
    Range: MockRange,
    MarkerSeverity: { Hint: 1, Info: 2, Warning: 4, Error: 8 },
    editor: {
      setModelMarkers: vi.fn((model: any, owner: string, markers: any[]) => {
        if (owner === SQL_LSP_MARKER_OWNER) {
          markersByUri.set(String(model?.uri?.toString?.() || ''), markers);
        }
      }),
    },
    languages: {
      CompletionItemKind: {
        Field: 3,
        Variable: 4,
        Class: 5,
        Module: 8,
      },
      registerCodeActionProvider: vi.fn((_lang: string, provider: any) => {
        codeActionProviders.push(provider);
        return { dispose: vi.fn() };
      }),
      registerDefinitionProvider: vi.fn((_lang: string, provider: any) => {
        definitionProviders.push(provider);
        return { dispose: vi.fn() };
      }),
      registerRenameProvider: vi.fn((_lang: string, provider: any) => {
        renameProviders.push(provider);
        return { dispose: vi.fn() };
      }),
      registerHoverProvider: vi.fn((_lang: string, provider: any) => {
        hoverProviders.push(provider);
        return { dispose: vi.fn() };
      }),
      registerSelectionRangeProvider: vi.fn((_lang: string, provider: any) => {
        selectionRangeProviders.push(provider);
        return { dispose: vi.fn() };
      }),
    },
  };

  return { monaco, markersByUri, codeActionProviders, definitionProviders, renameProviders, hoverProviders, selectionRangeProviders };
};

const createMockEditor = (initialSql: string, languageId = 'sql', uri = 'inmemory://model/sql-lsp-1') => {
  let sql = initialSql;
  let lang = languageId;
  const contentListeners: Array<() => void> = [];
  const modelListeners: Array<(e: any) => void> = [];
  const langListeners: Array<() => void> = [];
  const disposeListeners: Array<() => void> = [];

  const model = {
    uri: { toString: () => uri },
    getValue: () => sql,
    getLanguageId: () => lang,
    isDisposed: () => false,
  };

  const editor = {
    getModel: () => model,
    onDidChangeModelContent: (cb: () => void) => {
      contentListeners.push(cb);
      return { dispose: vi.fn() };
    },
    onDidChangeModel: (cb: (e: any) => void) => {
      modelListeners.push(cb);
      return { dispose: vi.fn() };
    },
    onDidChangeModelLanguage: (cb: () => void) => {
      langListeners.push(cb);
      return { dispose: vi.fn() };
    },
    onDidDispose: (cb: () => void) => {
      disposeListeners.push(cb);
      return { dispose: vi.fn() };
    },
  };

  return {
    editor,
    model,
    setSql: (next: string) => {
      sql = next;
      contentListeners.forEach((cb) => cb());
    },
    setLanguage: (next: string) => {
      lang = next;
      langListeners.forEach((cb) => cb());
    },
    triggerDispose: () => disposeListeners.forEach((cb) => cb()),
  };
};

describe('SQL LSP local fallback & multi-statement isolation', () => {
  it('isolates adjacent DML statements lacking semicolons and blank lines', () => {
    const sql = [
      'SELECT * FROM users b',
      'SELECT * FROM orders b',
      'WHERE b.',
    ].join('\n');
    const ctx = resolveBoundedSqlStatementContext(sql, sql.length, 'oracle');
    expect(ctx.statementText).toContain('FROM orders b');
    expect(ctx.statementText).not.toContain('FROM users b');
  });

  it('does not leak alias b from statement 1 into statement 2 when statement 2 has only alias a', () => {
    const sql = [
      'SELECT * FROM users b',
      'SELECT * FROM orders a',
      'WHERE b.',
    ].join('\n');
    const ctx = resolveBoundedSqlStatementContext(sql, sql.length, 'mysql');
    expect(ctx.statementText).toContain('FROM orders a');
    expect(ctx.statementText).not.toContain('users');
    const refs = analyzeQueryEditorTableReferences(ctx.referenceText, 'mysql').references;
    expect(refs.map((r) => r.alias)).toEqual(['a']);
  });

  it('preserves CTEs, UNION queries, and INSERT INTO ... SELECT without false splits', () => {
    const cteSql = 'WITH recent AS (\nSELECT * FROM orders\n)\nSELECT * FROM recent r WHERE r.';
    const cteCtx = resolveBoundedSqlStatementContext(cteSql, cteSql.length, 'postgres');
    expect(cteCtx.statementText).toContain('WITH recent');
    expect(cteCtx.statementText).toContain('FROM recent r');

    const unionSql = 'SELECT id FROM users\nUNION ALL\nSELECT id FROM orders\nWHERE id = 1';
    const unionCtx = resolveBoundedSqlStatementContext(unionSql, unionSql.length, 'mysql');
    expect(unionCtx.statementText).toContain('FROM users');
    expect(unionCtx.statementText).toContain('FROM orders');

    const insertSelectSql = 'INSERT INTO audit_log\nSELECT * FROM users u WHERE u.';
    const insertCtx = resolveBoundedSqlStatementContext(insertSelectSql, insertSelectSql.length, 'mysql');
    expect(insertCtx.statementText).toContain('INSERT INTO audit_log');
    expect(insertCtx.statementText).toContain('FROM users u');
  });

  it('tolerates typo SELECT starter (`selec`) while keeping EXTRACT(DAY FROM col) safe', () => {
    const typoSql = 'selec * from orders b where b.';
    const typoRefs = analyzeQueryEditorTableReferences(typoSql, 'oracle').references;
    expect(typoRefs).toHaveLength(1);
    expect(typoRefs[0].tableIdent).toBe('orders');
    expect(typoRefs[0].alias).toBe('b');

    const extractSql = 'SELECT EXTRACT(DAY FROM created_at) FROM orders o';
    const extractRefs = analyzeQueryEditorTableReferences(extractSql, 'postgres').references;
    expect(extractRefs.map((r) => r.tableIdent)).toEqual(['orders']);
  });

  it('filters Oracle internal JVM slash synonyms from unqualified completion candidates', () => {
    const filtered = selectUnqualifiedCompletionSynonyms([
      { ownerName: 'PUBLIC', synonymName: '/1000323d_DelegateInvocationHa', targetName: '/1000323d_DelegateInvocationHa' },
      { ownerName: 'PUBLIC', synonymName: '/1000e8d1_LinkedHashMapValueIt', targetName: '/1000e8d1_LinkedHashMapValueIt' },
      { ownerName: 'PUBLIC', synonymName: 'PERSON', targetName: 'PERSON' },
      { ownerName: 'APP', synonymName: 'EMP', targetName: 'EMP' },
    ], 'APP');
    expect(filtered.map((item) => item.synonymName)).toEqual(['PERSON', 'EMP']);
  });
});

describe('SQL LSP bridge, catalog builder, diagnostics, and Monaco providers', () => {
  const originalGo = (globalThis as any).go;

  beforeEach(() => {
    clearQueryEditorMetadataCaches();
    setSharedConnections([{ id: 'conn-1', config: { type: 'oracle', database: 'APP', user: 'APP' } }]);
    setSharedCurrentConnectionId('conn-1');
    setSharedCurrentDb('APP');
    setSharedCurrentSchema('APP');
    setSharedVisibleDbs(['APP', 'SYS']);
    setSharedTablesData([
      { dbName: 'APP', tableName: 'USERS', comment: 'Users table' },
      { dbName: 'APP', tableName: 'ORDERS', comment: 'Orders table' },
    ]);
    setSharedAllColumnsData([
      { dbName: 'APP', tableName: 'USERS', name: 'USER_ID', type: 'NUMBER' },
    ]);
    setSharedViewsData([]);
    setSharedMaterializedViewsData([]);
    setSharedSynonymsData([
      { ownerName: 'PUBLIC', synonymName: '/1000323d_DelegateInvocationHa', targetName: '/1000323d_DelegateInvocationHa' },
      { ownerName: 'PUBLIC', synonymName: 'PERSON', targetName: 'PERSON' },
    ]);
    setSharedActiveEditorModelUri('inmemory://model/sql-lsp-1');
    setSharedQueryEditorMetadataGeneration(1);
    delete _g.__gonaviSqlLspProviderState;
  });

  afterEach(() => {
    vi.useRealTimers();
    (globalThis as any).go = originalGo;
    delete _g.__gonaviSqlLspProviderState;
  });

  it('builds bounded catalog snapshot including lazy cached columns and skipping slash synonyms', () => {
    const cacheKey = [
      'conn-1',
      buildQueryEditorMetadataIdentityKey('oracle', 'APP'),
      normalizeQueryEditorTableTargetName('ORDERS', 'oracle'),
    ].join('|');
    queryEditorColumnsCache.set(cacheKey, buildQueryEditorMetadataCacheScope('conn-1', ''), [
      { name: 'ORDER_NO', type: 'VARCHAR2(64)', comment: 'Order number' } as any,
    ]);

    const snapshot = buildSqlLspCatalogSnapshot('SELECT b. FROM ORDERS b', 'oracle');
    expect(snapshot.tablesLoaded).toBe(true);
    const names = (snapshot.tables || []).map((t) => t.name);
    expect(names).toContain('ORDERS');
    expect(names).toContain('PERSON');
    expect(names).not.toContain('/1000323d_DelegateInvocationHa');
    const ordersEntry = (snapshot.tables || []).find((t) => t.name === 'ORDERS');
    expect(ordersEntry?.columnsLoaded).toBe(true);
    expect(ordersEntry?.columns?.map((c) => c.name)).toEqual(['ORDER_NO']);
  });

  it('resolves qualifier columns with lazy column fetch and stops fallthrough for unmatched alias', async () => {
    const { monaco } = createMockMonaco();
    const sqlCompleteMock = vi.fn()
      .mockResolvedValueOnce({
        success: true,
        data: {
          handled: true,
          stopFallthrough: true,
          context: 'qualifier',
          qualifier: 'b',
          statementIndex: 1,
          items: [],
          needsColumns: [{ database: 'APP', table: 'ORDERS', alias: 'b' }],
        },
      })
      .mockResolvedValueOnce({
        success: true,
        data: {
          handled: true,
          stopFallthrough: true,
          context: 'qualifier',
          qualifier: 'b',
          statementIndex: 1,
          items: [
            { label: 'ORDER_NO', kind: 'column', detail: 'VARCHAR2(64)', insertText: 'ORDER_NO', tableName: 'ORDERS' },
          ],
        },
      });
    (globalThis as any).go = { app: { App: { SQLComplete: sqlCompleteMock } } };

    const getColsMock = vi.fn(async () => {
      setSharedAllColumnsData([
        { dbName: 'APP', tableName: 'ORDERS', name: 'ORDER_NO', type: 'VARCHAR2(64)' },
      ]);
      return [{ dbName: 'APP', tableName: 'ORDERS', name: 'ORDER_NO', type: 'VARCHAR2(64)' }];
    });

    const model = { getValue: () => 'SELECT * FROM USERS b\n\nselec * from ORDERS b\nwhere b.' };
    const range = { startLineNumber: 4, startColumn: 9, endLineNumber: 4, endColumn: 9 };
    const result = await resolveSqlLspQualifierCompletion({
      model,
      position: { lineNumber: 4, column: 9 },
      activeDialect: 'oracle',
      currentDb: 'APP',
      qualifier: 'b',
      rawPrefix: '',
      isTableSourceCompletion: false,
      monaco,
      range,
      quoteCompletionPart: (v) => v,
      applyCompletionFragmentCase: (v) => v,
      getCompletionColumnsForAlias: getColsMock,
    });

    expect(getColsMock).toHaveBeenCalledTimes(1);
    expect(sqlCompleteMock).toHaveBeenCalledTimes(2);
    expect(result?.suggestions.map((s: any) => s.label)).toEqual(['ORDER_NO']);

    // Unmatched qualifier `x.` stops fallthrough cleanly with empty suggestions.
    sqlCompleteMock.mockResolvedValueOnce({
      success: true,
      data: {
        handled: true,
        stopFallthrough: true,
        context: 'qualifier',
        qualifier: 'x',
        statementIndex: 1,
        items: [],
      },
    });
    const unmatched = await resolveSqlLspQualifierCompletion({
      model: { getValue: () => 'SELECT x. FROM ORDERS b' },
      position: { lineNumber: 1, column: 10 },
      activeDialect: 'oracle',
      currentDb: 'APP',
      qualifier: 'x',
      rawPrefix: '',
      isTableSourceCompletion: false,
      monaco,
      range,
      quoteCompletionPart: (v) => v,
      applyCompletionFragmentCase: (v) => v,
      getCompletionColumnsForAlias: getColsMock,
    });
    expect(unmatched).toEqual({ suggestions: [], incomplete: false });
  });

  it('returns active-scope CTE and alias suggestions via resolveSqlLspScopeSuggestions', async () => {
    const { monaco } = createMockMonaco();
    (globalThis as any).go = {
      app: {
        App: {
          SQLComplete: vi.fn().mockResolvedValue({
            success: true,
            data: {
              handled: false,
              stopFallthrough: false,
              context: 'table',
              statementIndex: 0,
              items: [{ label: 'recent_orders', kind: 'cte', detail: 'CTE', insertText: 'recent_orders' }],
            },
          }),
        },
      },
    };
    const items = await resolveSqlLspScopeSuggestions({
      model: { getValue: () => 'WITH recent_orders AS (SELECT 1) SELECT * FROM rec' },
      position: { lineNumber: 1, column: 51 },
      activeDialect: 'postgres',
      rawWordPrefix: 'rec',
      monaco,
      range: { startLineNumber: 1, startColumn: 48, endLineNumber: 1, endColumn: 51 },
      quoteCompletionPart: (v) => v,
      applyCompletionFragmentCase: (v) => v,
    });
    expect(items.map((item) => item.label)).toEqual(['recent_orders']);
  });

  it('attaches debounced diagnostics, reacts to metadata updates, skips non-SQL, and cleans up on dispose', async () => {
    vi.useFakeTimers();
    const { monaco, markersByUri } = createMockMonaco();
    const sqlAnalyzeMock = vi.fn().mockResolvedValue({
      success: true,
      data: {
        dialect: 'oracle',
        family: 'oracle',
        supported: true,
        diagnostics: [
          {
            range: { startLine: 1, startColumn: 1, endLine: 1, endColumn: 6 },
            severity: 8,
            code: 'keyword_typo',
            source: 'GoNavi SQL',
            message: 'Keyword typo: did you mean SELECT?',
            quickFixes: [
              {
                title: 'Replace with SELECT',
                edits: [{ range: { startLine: 1, startColumn: 1, endLine: 1, endColumn: 6 }, newText: 'SELECT' }],
              },
            ],
          },
        ],
      },
    });
    (globalThis as any).go = { app: { App: { SQLAnalyze: sqlAnalyzeMock } } };

    const { editor, model, setLanguage } = createMockEditor('selec * from ORDERS');
    const handle = attachQueryEditorSqlLspDiagnostics(editor, monaco);

    await vi.advanceTimersByTimeAsync(200);
    expect(sqlAnalyzeMock).toHaveBeenCalledTimes(1);
    const markers = markersByUri.get('inmemory://model/sql-lsp-1') || [];
    expect(markers).toHaveLength(1);
    expect(markers[0].severity).toBe(8);
    expect(markers[0].code).toBe('keyword_typo');
    expect(getSqlLspDiagnosticsForModel(model)).toHaveLength(1);

    // Metadata generation increment triggers an event-driven re-analysis.
    setSharedQueryEditorMetadataGeneration(2);
    await vi.advanceTimersByTimeAsync(220);
    expect(sqlAnalyzeMock).toHaveBeenCalledTimes(2);

    // Switching to non-SQL clears markers cleanly without invoking SQLAnalyze.
    setLanguage('elasticsearch-console');
    await vi.advanceTimersByTimeAsync(150);
    expect(sqlAnalyzeMock).toHaveBeenCalledTimes(2);
    expect(markersByUri.get('inmemory://model/sql-lsp-1')).toEqual([]);

    handle.dispose();
    setSharedQueryEditorMetadataGeneration(3);
    await vi.advanceTimersByTimeAsync(300);
    expect(sqlAnalyzeMock).toHaveBeenCalledTimes(2);
  });

  it('registers CodeAction, Definition, Rename, and Hover providers backed by Go SQL LSP', async () => {
    vi.useFakeTimers();
    const {
      monaco,
      codeActionProviders,
      definitionProviders,
      renameProviders,
      hoverProviders,
    } = createMockMonaco();

    (globalThis as any).go = {
      app: {
        App: {
          SQLAnalyze: vi.fn().mockResolvedValue({
            success: true,
            data: {
              dialect: 'mysql',
              family: 'mysql',
              supported: true,
              diagnostics: [
                {
                  range: { startLine: 1, startColumn: 1, endLine: 1, endColumn: 6 },
                  severity: 8,
                  code: 'keyword_typo',
                  source: 'GoNavi SQL',
                  message: 'Typo',
                  quickFixes: [
                    {
                      title: 'Replace with SELECT',
                      edits: [{ range: { startLine: 1, startColumn: 1, endLine: 1, endColumn: 6 }, newText: 'SELECT' }],
                    },
                  ],
                },
              ],
            },
          }),
          SQLDefinition: vi.fn().mockResolvedValue({
            success: true,
            data: {
              found: true,
              kind: 'alias',
              name: 'b',
              targetTable: 'orders',
              targetRange: { startLine: 1, startColumn: 24, endLine: 1, endColumn: 25 },
            },
          }),
          SQLRename: vi.fn().mockResolvedValue({
            success: true,
            data: {
              found: true,
              kind: 'alias',
              oldName: 'b',
              edits: [
                { range: { startLine: 1, startColumn: 8, endLine: 1, endColumn: 9 }, newText: 'ord' },
                { range: { startLine: 1, startColumn: 24, endLine: 1, endColumn: 25 }, newText: 'ord' },
              ],
            },
          }),
          SQLHover: vi.fn().mockResolvedValue({
            success: true,
            data: {
              found: true,
              kind: 'alias',
              title: 'b → orders',
              targetTable: 'orders',
              columns: ['order_id', 'total'],
              statement: 2,
              range: { startLine: 1, startColumn: 8, endLine: 1, endColumn: 9 },
            },
          }),
        },
      },
    };

    registerQueryEditorSqlLspProviders(monaco);
    expect(codeActionProviders.length).toBeGreaterThan(0);
    expect(definitionProviders.length).toBeGreaterThan(0);
    expect(renameProviders.length).toBeGreaterThan(0);
    expect(hoverProviders.length).toBeGreaterThan(0);

    const { editor, model } = createMockEditor('selec b.id from orders b');
    const handle = attachQueryEditorSqlLspDiagnostics(editor, monaco);
    await vi.advanceTimersByTimeAsync(200);

    const codeActions = codeActionProviders[0].provideCodeActions(
      model,
      { startLineNumber: 1, startColumn: 2, endLineNumber: 1, endColumn: 2 },
    );
    expect(codeActions.actions).toHaveLength(1);
    expect(codeActions.actions[0].title).toBe('Replace with SELECT');
    expect(codeActions.actions[0].edit.edits[0].textEdit.text).toBe('SELECT');

    const def = await definitionProviders[0].provideDefinition(model, { lineNumber: 1, column: 7 });
    expect(def?.range?.startColumn).toBe(24);

    const rename = await renameProviders[0].provideRenameEdits(model, { lineNumber: 1, column: 7 }, 'ord');
    expect(rename?.edits).toHaveLength(2);
    expect(rename?.edits[0].textEdit.text).toBe('ord');

    const hover = await hoverProviders[0].provideHover(model, { lineNumber: 1, column: 7 });
    expect(hover?.contents?.[0]?.value).toContain('order_id');
    expect(hover?.contents?.[0]?.value).toContain('orders');

    handle.dispose();
  });

  it('keeps same-name tables in different schemas isolated in catalog snapshots and refreshes on DB switch', async () => {
    vi.useFakeTimers();
    setSharedConnections([{ id: 'conn-pg', config: { type: 'postgres', database: 'appdb' } }]);
    setSharedCurrentConnectionId('conn-pg');
    setSharedCurrentDb('appdb');
    setSharedCurrentSchema('public');
    setSharedTablesData([
      { dbName: 'appdb', tableName: 'public.orders' },
      { dbName: 'appdb', tableName: 'billing.orders' },
    ]);
    setSharedAllColumnsData([
      { dbName: 'appdb', tableName: 'public.orders', name: 'public_only_col', type: 'int' },
      { dbName: 'appdb', tableName: 'billing.orders', name: 'billing_only_col', type: 'int' },
    ]);

    const snapshot = buildSqlLspCatalogSnapshot('SELECT * FROM billing.orders b', 'postgres');
    const pubTable = snapshot.tables?.find((t) => t.schema === 'public' && t.name === 'orders');
    const billTable = snapshot.tables?.find((t) => t.schema === 'billing' && t.name === 'orders');
    expect(pubTable?.columns?.map((c) => c.name)).toEqual(['public_only_col']);
    expect(billTable?.columns?.map((c) => c.name)).toEqual(['billing_only_col']);

    // Switching active DB triggers debounced diagnostics refresh automatically.
    const { monaco } = createMockMonaco();
    const sqlAnalyzeMock = vi.fn().mockResolvedValue({
      success: true,
      data: { dialect: 'postgres', family: 'postgres', supported: true, diagnostics: [] },
    });
    const sqlHoverMock = vi.fn();
    (globalThis as any).go = { app: { App: { SQLAnalyze: sqlAnalyzeMock, SQLHover: sqlHoverMock } } };

    const { editor, model } = createMockEditor('SELECT * FROM billing.orders');
    (model as any).getWordAtPosition = () => ({ word: 'SELECT' });
    const handle = attachQueryEditorSqlLspDiagnostics(editor, monaco);
    await vi.advanceTimersByTimeAsync(200);
    expect(sqlAnalyzeMock).toHaveBeenCalledTimes(1);

    setSharedCurrentDb('analyticsdb');
    await vi.advanceTimersByTimeAsync(220);
    expect(sqlAnalyzeMock).toHaveBeenCalledTimes(2);

    // Hovering a plain SQL keyword like SELECT skips RPC cleanly.
    delete _g.__gonaviSqlLspProviderState;
    const mock2 = createMockMonaco();
    registerQueryEditorSqlLspProviders(mock2.monaco);
    const kwHover = await mock2.hoverProviders[0].provideHover(model, { lineNumber: 1, column: 2 });
    expect(kwHover).toBeNull();
    expect(sqlHoverMock).not.toHaveBeenCalled();

    handle.dispose();
  });

  it('auto-triggers column suggestions after typing space following WHERE/AND/ORDER BY and ignores strings/comments', async () => {
    vi.useFakeTimers();
    const sqlWhere = 'SELECT * FROM wechat_customer_company_info WHERE ';
    expect(shouldAutoTriggerColumnClauseSuggest(sqlWhere, sqlWhere.length, 'mysql')).toBe(true);
    const sqlAnd = 'SELECT * FROM wechat_customer_company_info WHERE id = 1 AND ';
    expect(shouldAutoTriggerColumnClauseSuggest(sqlAnd, sqlAnd.length, 'mysql')).toBe(true);
    const sqlOrderBy = 'SELECT * FROM wechat_customer_company_info ORDER BY ';
    expect(shouldAutoTriggerColumnClauseSuggest(sqlOrderBy, sqlOrderBy.length, 'mysql')).toBe(true);
    // Inside string literal or comment or without referenced table must not trigger.
    const sqlInString = "SELECT * FROM users WHERE name = 'WHERE ";
    expect(shouldAutoTriggerColumnClauseSuggest(sqlInString, sqlInString.length, 'mysql')).toBe(false);
    const sqlNoTable = 'SELECT 1 WHERE ';
    expect(shouldAutoTriggerColumnClauseSuggest(sqlNoTable, sqlNoTable.length, 'mysql')).toBe(false);

    const triggerSuggest = vi.fn();
    const contentListeners: Array<(e: any) => void> = [];
    // Simulate real Monaco timing: editor.getPosition() is STILL before the inserted space during onDidChangeModelContent,
    // and only advances to post-edit column by the time the 20ms timer runs.
    let currentColumn = sqlWhere.length; // pre-edit column (before the trailing space)
    const mockEditor = {
      getModel: () => ({
        getLanguageId: () => 'mysql',
        getValue: () => sqlWhere,
        getOffsetAt: (pos: { lineNumber: number; column: number }) => Math.max(0, pos.column - 1),
        isDisposed: () => false,
      }),
      getPosition: () => ({ lineNumber: 1, column: currentColumn }),
      getContribution: () => ({
        triggerSuggest,
        widget: { value: { _ctxSuggestWidgetVisible: { get: () => false } } },
      }),
      onDidChangeModelContent: (cb: (e: any) => void) => {
        contentListeners.push(cb);
        return { dispose: vi.fn() };
      },
      onDidDispose: () => ({ dispose: vi.fn() }),
    };

    const binding = bindQueryEditorSqlClauseSuggestTrigger(mockEditor);
    contentListeners.forEach((cb) => cb({
      changes: [{ rangeOffset: sqlWhere.length - 1, rangeLength: 0, text: ' ' }],
    }));
    // Monaco advances cursor position right after onDidChangeModelContent.
    currentColumn = sqlWhere.length + 1;
    await vi.advanceTimersByTimeAsync(25);
    expect(triggerSuggest).toHaveBeenCalledTimes(1);
    expect(triggerSuggest).toHaveBeenLastCalledWith(undefined, true);

    // Pasting multi-char text does not auto-trigger.
    contentListeners.forEach((cb) => cb({
      changes: [{ rangeOffset: sqlWhere.length - 6, rangeLength: 0, text: 'WHERE ' }],
    }));
    await vi.advanceTimersByTimeAsync(25);
    expect(triggerSuggest).toHaveBeenCalledTimes(1);

    binding.dispose();
  });

  it('keeps Monaco Quick Fix ActionWidget fixed-positioned and content-box sized so it aligns and never clips text', () => {
    const cssPath = resolve(dirname(fileURLToPath(import.meta.url)), 'sqlLspMarkerWidget.css');
    const css = readFileSync(cssPath, 'utf8');
    expect(css).toMatch(/\.monaco-editor\s*>\s*\.context-view:has\(>\s*\.action-widget\)\s*\{[^}]*position:\s*fixed\s*!important;/);
    expect(css).toMatch(/\.monaco-editor\s*>\s*\.context-view\s*>\s*\.action-widget\s*\{[^}]*box-sizing:\s*content-box\s*!important;/);
  });

  it('parses SQL Server db..table and does not split on line-leading WITH (nolock) in local fallback', () => {
    const sql = [
      'SELECT t1.ID',
      'FROM LeYanERP..Tb_DictionaryType t1',
      'WITH (nolock)',
      'LEFT JOIN LeYanERP..Tb_DictionaryType t2',
      'WITH (nolock) ON t1.Dictionary_key = t2.ID',
      'WHERE t1.',
    ].join('\n');
    const ctx = resolveBoundedSqlStatementContext(sql, sql.length, 'sqlserver');
    expect(ctx.statementText).toContain('FROM LeYanERP..Tb_DictionaryType t1');
    expect(ctx.statementText).toContain('LEFT JOIN LeYanERP..Tb_DictionaryType t2');
    const refs = analyzeQueryEditorTableReferences(ctx.referenceText, 'sqlserver').references;
    expect(refs.map((r) => ({ table: r.tableIdent, alias: r.alias }))).toEqual([
      { table: 'LeYanERP.Tb_DictionaryType', alias: 't1' },
      { table: 'LeYanERP.Tb_DictionaryType', alias: 't2' },
    ]);

    const bareHintRefs = analyzeQueryEditorTableReferences(
      'SELECT * FROM LeYanERP..Tb_DictionaryType (nolock) WHERE ID = 1',
      'sqlserver',
    ).references;
    expect(bareHintRefs.map((r) => r.tableIdent)).toEqual(['LeYanERP.Tb_DictionaryType']);
  });

  it('always includes SQL-referenced tables in LSP snapshot even when database has >2000 tables', () => {
    setSharedCurrentDb('LeYanERP');
    setSharedCurrentSchema('dbo');
    const largeTables = Array.from({ length: 2400 }, (_, idx) => ({
      dbName: 'LeYanERP',
      tableName: `dbo.A_${String(idx).padStart(4, '0')}_Table`,
    }));
    largeTables.push(
      { dbName: 'LeYanERP', tableName: 'dbo.SplitTask' },
      { dbName: 'LeYanERP', tableName: 'dbo.SalesOrderDetail' },
    );
    setSharedTablesData(largeTables as any);
    setSharedAllColumnsData([
      { dbName: 'LeYanERP', tableName: 'dbo.SalesOrderDetail', name: 'SCBZ', type: 'int' },
    ] as any);

    const sql = [
      'SELECT b.SCBZ',
      'FROM SplitTask a WITH (nolock)',
      'LEFT JOIN SalesOrderDetail b WITH (nolock) ON a.ID = b.ID',
    ].join('\n');

    const snapshot = buildSqlLspCatalogSnapshot(sql, 'sqlserver');
    const tables = snapshot.tables || [];
    const names = tables.map((t) => t.name);
    expect(names).toContain('SplitTask');
    expect(names).toContain('SalesOrderDetail');
    const detail = tables.find((t) => t.name === 'SalesOrderDetail');
    expect(detail?.schema).toBe('dbo');
    expect(detail?.columnsLoaded).toBe(true);
    expect(detail?.columns?.map((c) => c.name)).toContain('SCBZ');
  });

  it('registers SelectionRangeProvider and maps SQLSelectionRange chains to Monaco ranges', async () => {
    const sqlSelectionRangeMock = vi.fn().mockResolvedValue({
      success: true,
      data: {
        supported: true,
        chains: [[
          { range: { startLine: 1, startColumn: 16, endLine: 1, endColumn: 39 } },
          { range: { startLine: 1, startColumn: 15, endLine: 1, endColumn: 40 } },
        ]],
      },
    });
    (globalThis as any).go = { app: { App: { SQLSelectionRange: sqlSelectionRangeMock } } };

    delete _g.__gonaviSqlLspProviderState;
    const mock = createMockMonaco();
    registerQueryEditorSqlLspProviders(mock.monaco);
    expect(mock.selectionRangeProviders.length).toBeGreaterThan(0);

    const { model } = createMockEditor('SELECT * FROM (SELECT a.id FROM orders a)');
    setSharedActiveEditorModelUri(model.uri.toString());

    const result = await mock.selectionRangeProviders[0].provideSelectionRanges(
      model,
      [{ lineNumber: 1, column: 18 }],
    );
    expect(sqlSelectionRangeMock).toHaveBeenCalledTimes(1);
    expect(result).toHaveLength(1);
    expect(result[0]).toHaveLength(2);
    expect(result[0][0].range).toMatchObject({
      startLineNumber: 1,
      startColumn: 16,
      endLineNumber: 1,
      endColumn: 39,
    });
    expect(result[0][1].range).toMatchObject({
      startLineNumber: 1,
      startColumn: 15,
      endLineNumber: 1,
      endColumn: 40,
    });
  });
});
