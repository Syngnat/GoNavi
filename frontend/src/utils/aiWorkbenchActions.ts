import { useStore } from '../store';
import type { TabData } from '../types';
import type { AISessionNotebook } from '../components/ai/aiPhase6Client';
import { buildScriptWorkbenchTab } from './scriptWorkbenchTab';
import { buildSessionWorkbenchTab } from './sessionWorkbenchTab';

export interface AIWorkbenchActionProposal {
  proposalKind: 'gonavi_workbench_action';
  action:
    | 'open_query_tab'
    | 'open_er_diagram'
    | 'open_session_workbench'
    | 'open_data_sync'
    | 'open_script_workbench'
    | 'open_table_export';
  title: string;
  reason?: string;
  connectionId?: string;
  dbName?: string;
  tableName?: string;
  tables?: string[];
  sql?: string;
  script?: string;
  syncMode?: 'sync' | 'compare' | 'schemaCompare' | 'dataCompare';
  sessionView?: 'sessions' | 'lockWaits';
  sessionFilter?: string;
}

export interface AIDryRunFieldDiff {
  column: string;
  before: unknown;
  after: unknown;
}

export interface AIDryRunRowDiff {
  rowIndex: number;
  action: string;
  identity?: Record<string, unknown>;
  changes?: AIDryRunFieldDiff[];
  deleted?: Record<string, unknown>;
}

export interface AIDryRunRiskFinding {
  code: string;
  severity: 'low' | 'medium' | 'high' | 'critical' | string;
  title: string;
  detail: string;
  lockImpact?: string;
  safeSuggestion?: string;
}

export interface AIDryRunToolPayload {
  kind: 'preview_mutation' | 'analyze_sql_risk';
  connectionId?: string;
  dbName?: string;
  dialect: string;
  statementKind: string;
  targetTable?: string;
  estimatedRows: number;
  sampledRows: number;
  severity: 'low' | 'medium' | 'high' | 'critical' | string;
  findings: AIDryRunRiskFinding[];
  diffs: AIDryRunRowDiff[];
  undoSql: string[];
  warnings: string[];
}

const tryParseToolJSON = (rawContent?: string): Record<string, unknown> | null => {
  const text = String(rawContent || '').trim();
  if (!text.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

export const parseWorkbenchActionToolResult = (
  toolName: string,
  rawContent?: string,
): AIWorkbenchActionProposal | null => {
  if (toolName !== 'open_workbench_action') return null;
  const obj = tryParseToolJSON(rawContent);
  if (!obj || obj.proposalKind !== 'gonavi_workbench_action' || typeof obj.action !== 'string') {
    return null;
  }
  return {
    proposalKind: 'gonavi_workbench_action',
    action: obj.action as AIWorkbenchActionProposal['action'],
    title: String(obj.title || obj.action),
    reason: typeof obj.reason === 'string' ? obj.reason : undefined,
    connectionId: typeof obj.connectionId === 'string' ? obj.connectionId : undefined,
    dbName: typeof obj.dbName === 'string' ? obj.dbName : undefined,
    tableName: typeof obj.tableName === 'string' ? obj.tableName : undefined,
    tables: Array.isArray(obj.tables) ? obj.tables.map(String) : undefined,
    sql: typeof obj.sql === 'string' ? obj.sql : undefined,
    script: typeof obj.script === 'string' ? obj.script : undefined,
    syncMode: typeof obj.syncMode === 'string' ? (obj.syncMode as AIWorkbenchActionProposal['syncMode']) : undefined,
    sessionView: typeof obj.sessionView === 'string' ? (obj.sessionView as AIWorkbenchActionProposal['sessionView']) : undefined,
    sessionFilter: typeof obj.sessionFilter === 'string' ? obj.sessionFilter : undefined,
  };
};

export const parseDryRunToolResult = (
  toolName: string,
  rawContent?: string,
): AIDryRunToolPayload | null => {
  if (toolName !== 'preview_mutation' && toolName !== 'analyze_sql_risk') return null;
  const obj = tryParseToolJSON(rawContent);
  if (!obj) return null;

  if (toolName === 'analyze_sql_risk') {
    if (!Array.isArray(obj.findings)) return null;
    return {
      kind: 'analyze_sql_risk',
      dialect: String(obj.dialect || 'sql'),
      statementKind: String(obj.statementKind || 'SQL'),
      targetTable: typeof obj.targetTable === 'string' ? obj.targetTable : undefined,
      estimatedRows: Number(obj.estimatedRows || 0),
      sampledRows: 0,
      severity: String(obj.severity || 'low'),
      findings: obj.findings as AIDryRunRiskFinding[],
      diffs: [],
      undoSql: [],
      warnings: [],
    };
  }

  const riskObj = (obj.risk && typeof obj.risk === 'object' ? obj.risk : {}) as Record<string, unknown>;
  if (!Array.isArray(riskObj.findings) && !Array.isArray(obj.diffs)) return null;
  return {
    kind: 'preview_mutation',
    connectionId: typeof obj.connectionId === 'string' ? obj.connectionId : undefined,
    dbName: typeof obj.dbName === 'string' ? obj.dbName : undefined,
    dialect: String(obj.dialect || riskObj.dialect || 'sql'),
    statementKind: String(obj.statementKind || riskObj.statementKind || 'DML'),
    targetTable: typeof obj.targetTable === 'string' ? obj.targetTable : undefined,
    estimatedRows: Number(obj.estimatedRows || 0),
    sampledRows: Number(obj.sampledRows || 0),
    severity: String(riskObj.severity || 'low'),
    findings: Array.isArray(riskObj.findings) ? (riskObj.findings as AIDryRunRiskFinding[]) : [],
    diffs: Array.isArray(obj.diffs) ? (obj.diffs as AIDryRunRowDiff[]) : [],
    undoSql: Array.isArray(obj.undoSql) ? obj.undoSql.map(String) : [],
    warnings: Array.isArray(obj.warnings) ? obj.warnings.map(String) : [],
  };
};

const resolveFallbackConnectionId = (explicitId?: string): string => {
  const trimmed = String(explicitId || '').trim();
  if (trimmed) return trimmed;
  const state = useStore.getState();
  const activeTab = Array.isArray(state?.tabs)
    ? state.tabs.find((tab) => tab.id === state.activeTabId)
    : undefined;
  if (activeTab?.connectionId) return activeTab.connectionId;
  return Array.isArray(state?.connections) && state.connections.length > 0 ? state.connections[0].id : '';
};

export const openQueryDraftTab = ({
  title,
  sql,
  connectionId,
  dbName,
}: {
  title: string;
  sql: string;
  connectionId?: string;
  dbName?: string;
}): void => {
  const state = useStore.getState();
  if (typeof state?.addTab !== 'function') return;
  const connId = resolveFallbackConnectionId(connectionId);
  const tab: TabData = {
    id: `ai-query-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: title.trim() || 'AI SQL Draft',
    type: 'query',
    connectionId: connId,
    dbName: dbName?.trim() || undefined,
    query: sql,
  };
  state.addTab(tab);
};

let workbenchActionSequence = 0;

export const executeWorkbenchActionProposal = (proposal: AIWorkbenchActionProposal): void => {
  const state = useStore.getState();
  if (typeof state?.addTab !== 'function') return;
  const connectionId = resolveFallbackConnectionId(proposal.connectionId);
  workbenchActionSequence += 1;
  const reqKey = `ai-${Date.now()}-${workbenchActionSequence}`;

  switch (proposal.action) {
    case 'open_query_tab':
      openQueryDraftTab({
        title: proposal.title,
        sql: proposal.sql || '',
        connectionId,
        dbName: proposal.dbName,
      });
      return;
    case 'open_script_workbench':
      state.addTab(
        buildScriptWorkbenchTab({
          title: proposal.title,
          displayName: proposal.title,
          source: proposal.script || '',
          connectionId,
          dbName: proposal.dbName,
          requestKey: reqKey,
        }),
      );
      return;
    case 'open_session_workbench':
      state.addTab(
        buildSessionWorkbenchTab({
          connectionId,
          dbName: proposal.dbName,
          view: proposal.sessionView || 'lockWaits',
          filter: proposal.sessionFilter,
          requestKey: reqKey,
        }),
      );
      return;
    case 'open_er_diagram':
      state.addTab({
        id: `er-diagram:${connectionId}:${proposal.dbName || 'default'}`,
        title: proposal.title,
        type: 'er-diagram',
        connectionId,
        dbName: proposal.dbName,
        erDiagramInitialTables: proposal.tables,
        erDiagramRequestKey: reqKey,
      });
      return;
    case 'open_data_sync':
      state.addTab({
        id: 'data-sync-workbench',
        title: proposal.title,
        type: 'data-sync',
        connectionId,
        dbName: proposal.dbName,
        dataSyncEntryMode: proposal.syncMode || 'schemaCompare',
      });
      return;
    case 'open_table_export': {
      const objects = proposal.tables?.length
        ? proposal.tables
        : proposal.tableName
          ? [proposal.tableName]
          : undefined;
      state.addTab({
        id: `table-export:${connectionId}:${reqKey}`,
        title: proposal.title,
        type: 'table-export',
        connectionId,
        dbName: proposal.dbName,
        tableName: proposal.tableName,
        tableExportInitialObjectNames: objects,
        tableExportRequestKey: reqKey,
      });
      return;
    }
  }
};

export const downloadNotebookMarkdown = (notebook: AISessionNotebook): void => {
  if (typeof document === 'undefined' || typeof Blob === 'undefined') return;
  const blob = new Blob([notebook.markdown], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const safeName = (notebook.title || 'gonavi-notebook').replace(/[/\\?%*:|"<>]/g, '-');
  link.href = url;
  link.download = `${safeName}.notebook.md`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

export const openNotebookSQLInQueryTab = (notebook: AISessionNotebook): void => {
  if (!Array.isArray(notebook.sqlQueries) || notebook.sqlQueries.length === 0) return;
  const combinedSQL = notebook.sqlQueries
    .map((q, idx) => `-- [Notebook Cell ${idx + 1}]\n${q.trim().replace(/;?\s*$/, ';')}`)
    .join('\n\n');
  openQueryDraftTab({
    title: `${notebook.title} (SQL)`,
    sql: combinedSQL,
    connectionId: notebook.connectionId,
  });
};
