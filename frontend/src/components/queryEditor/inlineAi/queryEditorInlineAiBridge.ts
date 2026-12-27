import type { SavedConnection } from '../../../types';
import { resolveSqlDialect } from '../../../utils/sqlDialect';
import {
  getQueryEditorAiService,
  requestQueryEditorTextToElasticsearch,
  requestQueryEditorTextToSql,
  type QueryEditorAiContext,
  type QueryEditorAiEditorSnapshot,
  type QueryEditorAiRuntimeReadiness,
} from '../QueryEditorAiAssist';
import { resolveQueryEditorAiConnectionHost } from '../queryEditorAiContext';
import {
  sharedAllColumnsData,
  sharedTablesData,
  sharedVisibleDbs,
} from '../queryEditorCompletionState';
import { peekDatabaseServerVersion } from '../queryEditorServerVersion';

export const INLINE_ERROR_PATCH_REQUEST_EVENT = 'gonavi:query-editor:inline-error-fix';

export interface InlineErrorPatchEventDetail {
  tabId?: string;
  error: string;
}

export const dispatchInlineErrorPatchRequest = (detail: InlineErrorPatchEventDetail): void => {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') {
    return;
  }
  window.dispatchEvent(new CustomEvent<InlineErrorPatchEventDetail>(INLINE_ERROR_PATCH_REQUEST_EVENT, {
    detail,
  }));
};

export const buildActiveEditorPaneAiContext = ({
  connectionId,
  currentDb,
  connections,
}: {
  connectionId: string;
  currentDb: string;
  connections: SavedConnection[];
}): QueryEditorAiContext => {
  const conn = connections.find((item) => item.id === connectionId);
  return {
    connectionId,
    connectionName: conn?.name,
    host: resolveQueryEditorAiConnectionHost(conn),
    port: conn?.config?.port,
    sourceType: conn?.config?.type,
    sqlDialect: resolveSqlDialect(
      String(conn?.config?.type || ''),
      String(conn?.config?.driver || ''),
      { oceanBaseProtocol: conn?.config?.oceanBaseProtocol },
    ),
    currentDb,
    visibleDbs: sharedVisibleDbs,
    tables: sharedTablesData,
    columns: sharedAllColumnsData,
    databaseVersion: peekDatabaseServerVersion(connectionId),
  };
};

export const buildInlineRewriteInstruction = ({
  instruction,
  originalText,
  previousDraft,
}: {
  instruction: string;
  originalText: string;
  previousDraft?: string;
}): string => {
  const baseTarget = String(previousDraft || originalText || '').trim();
  if (!baseTarget) {
    return instruction.trim();
  }
  return [
    'Rewrite ONLY the following target query snippet according to the user request.',
    'Return ONLY the replacement query snippet without markdown fences or prose explanations.',
    '',
    '<target_query>',
    baseTarget,
    '</target_query>',
    '',
    `User request: ${instruction.trim()}`,
  ].join('\n');
};

export const buildInlineErrorFixInstruction = ({
  failingSql,
  errorText,
  dialect,
  followUp,
}: {
  failingSql: string;
  errorText: string;
  dialect: string;
  followUp?: string;
}): string => [
  `Fix the failing ${dialect || 'SQL'} statement below with the smallest accurate change that resolves the database execution error.`,
  'Preserve original intent, aliases, projections, and filters unless directly responsible for the error.',
  'Return ONLY the corrected statement without markdown code fences or explanation.',
  '',
  '<failing_statement>',
  failingSql.trim(),
  '</failing_statement>',
  '',
  '<execution_error>',
  errorText.trim(),
  '</execution_error>',
  ...(followUp?.trim() ? ['', `Additional user refinement: ${followUp.trim()}`] : []),
].join('\n');

export const requestInlineAiProposal = async ({
  isElasticsearchMode,
  aiContext,
  editorSnapshot,
  promptInstruction,
}: {
  isElasticsearchMode: boolean;
  aiContext: QueryEditorAiContext;
  editorSnapshot: QueryEditorAiEditorSnapshot;
  promptInstruction: string;
}): Promise<{ proposal: string; readiness: QueryEditorAiRuntimeReadiness }> => {
  const service = getQueryEditorAiService();
  if (isElasticsearchMode) {
    const res = await requestQueryEditorTextToElasticsearch({
      service,
      aiContext,
      editorSnapshot,
      instruction: promptInstruction,
    });
    return { proposal: res.source, readiness: res.readiness };
  }
  const res = await requestQueryEditorTextToSql({
    service,
    aiContext,
    editorSnapshot,
    instruction: promptInstruction,
  });
  return { proposal: res.sql, readiness: res.readiness };
};
