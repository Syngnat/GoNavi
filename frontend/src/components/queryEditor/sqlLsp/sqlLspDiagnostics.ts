import './sqlLspMarkerWidget.css';
import {
  QUERY_EDITOR_MONACO_LANGUAGE_IDS,
  sharedCurrentConnectionId,
  sharedCurrentDb,
  sharedQueryEditorMetadataGeneration,
  sharedQueryEditorMetadataGenerationListeners,
} from '../queryEditorCompletionState';
import { buildSqlLspCatalogSnapshot, resolveActiveSqlLspDialectContext } from './sqlLspCatalogBuilder';
import { sqlLspAnalyze } from './sqlLspRpc';
import type { SqlLspDiagnostic } from './sqlLspTypes';

export const SQL_LSP_MARKER_OWNER = 'gonavi-sql-lsp';
const SQL_LSP_DIAGNOSTICS_DEBOUNCE_MS = 280;
const SQL_LSP_MAX_DOCUMENT_LENGTH = 256 * 1024;

// Model URI -> latest diagnostics (including QuickFixes) for CodeActionProvider lookup.
const diagnosticsByModelUri = new Map<string, SqlLspDiagnostic[]>();
const metadataRefreshListeners = new Set<() => void>();

export const getSqlLspDiagnosticsForModel = (model: any): SqlLspDiagnostic[] => {
  const uri = String(model?.uri?.toString?.() || '');
  if (!uri) return [];
  return diagnosticsByModelUri.get(uri) || [];
};

export const notifySqlLspMetadataUpdated = (): void => {
  metadataRefreshListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Ignore listener errors during unmount.
    }
  });
};

const isSqlLanguageModel = (model: any): boolean => {
  const langId = String(model?.getLanguageId?.() || '').toLowerCase();
  return (QUERY_EDITOR_MONACO_LANGUAGE_IDS as readonly string[]).includes(langId);
};

const toMonacoMarkerSeverity = (monaco: any, severity: number): number => {
  const ms = monaco?.MarkerSeverity;
  if (!ms) return severity;
  if (severity >= 8) return ms.Error ?? 8;
  if (severity >= 4) return ms.Warning ?? 4;
  if (severity >= 2) return ms.Info ?? 2;
  return ms.Hint ?? 1;
};

/**
 * Attaches debounced, zero-polling SQL LSP diagnostics to a Monaco editor instance.
 * Updates markers on content edits, model switches, and metadata cache arrivals,
 * and cleans up all state and markers cleanly on dispose.
 */
export const attachQueryEditorSqlLspDiagnostics = (
  editor: any,
  monaco: any,
): { dispose: () => void; triggerNow: () => void } => {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let requestSeq = 0;
  let disposed = false;
  let lastContextKey = `${sharedQueryEditorMetadataGeneration}|${sharedCurrentConnectionId}|${sharedCurrentDb}`;

  const clearCurrentMarkers = (targetModel?: any) => {
    const model = targetModel || editor?.getModel?.();
    if (!model) return;
    const uri = String(model?.uri?.toString?.() || '');
    if (uri) diagnosticsByModelUri.delete(uri);
    monaco?.editor?.setModelMarkers?.(model, SQL_LSP_MARKER_OWNER, []);
  };

  const runAnalysis = async () => {
    if (disposed) return;
    const model = editor?.getModel?.();
    if (!model || model.isDisposed?.()) return;
    if (!isSqlLanguageModel(model)) {
      clearCurrentMarkers(model);
      return;
    }

    const sql = String(model.getValue?.() || '');
    if (!sql.trim() || sql.length > SQL_LSP_MAX_DOCUMENT_LENGTH) {
      clearCurrentMarkers(model);
      return;
    }

    const { dialect, driver, oceanBaseProtocol } = resolveActiveSqlLspDialectContext();
    const seq = ++requestSeq;
    const modelUri = String(model.uri?.toString?.() || '');
    const catalog = buildSqlLspCatalogSnapshot(sql, dialect);

    const resp = await sqlLspAnalyze({
      sql,
      dialect,
      driver,
      oceanBaseProtocol,
      catalog,
    });
    if (disposed || seq !== requestSeq) return;
    const activeModel = editor?.getModel?.();
    if (!activeModel || activeModel.isDisposed?.()) return;
    if (String(activeModel.uri?.toString?.() || '') !== modelUri) return;

    if (!resp || !resp.supported) {
      clearCurrentMarkers(activeModel);
      return;
    }

    const diags = Array.isArray(resp.diagnostics) ? resp.diagnostics : [];
    if (modelUri) {
      diagnosticsByModelUri.set(modelUri, diags);
    }

    const markers = diags.map((d) => ({
      severity: toMonacoMarkerSeverity(monaco, d.severity),
      startLineNumber: Math.max(1, d.range.startLine),
      startColumn: Math.max(1, d.range.startColumn),
      endLineNumber: Math.max(1, d.range.endLine),
      endColumn: Math.max(1, d.range.endColumn),
      message: d.message,
      code: d.code,
      source: d.source || 'GoNavi SQL',
    }));
    monaco?.editor?.setModelMarkers?.(activeModel, SQL_LSP_MARKER_OWNER, markers);
  };

  const schedule = (delayMs = SQL_LSP_DIAGNOSTICS_DEBOUNCE_MS) => {
    if (disposed) return;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (delayMs <= 0) {
      void runAnalysis();
      return;
    }
    timer = setTimeout(() => {
      timer = null;
      void runAnalysis();
    }, delayMs);
  };

  const onMetadataRefresh = () => {
    const nextKey = `${sharedQueryEditorMetadataGeneration}|${sharedCurrentConnectionId}|${sharedCurrentDb}`;
    if (nextKey === lastContextKey) return;
    lastContextKey = nextKey;
    schedule(180);
  };
  metadataRefreshListeners.add(onMetadataRefresh);
  sharedQueryEditorMetadataGenerationListeners.add(onMetadataRefresh);

  const updateMarkerPeekOffset = () => {
    const domNode = editor?.getDomNode?.();
    if (!domNode?.style) return;
    const pos = editor?.getPosition?.();
    const layout = editor?.getLayoutInfo?.();
    const visiblePos = pos && editor?.getScrolledVisiblePosition?.(pos);
    if (!visiblePos || !layout?.width) {
      domNode.style.removeProperty?.('--gn-sql-marker-left');
      return;
    }
    const anchorLeft = Math.max(0, Number(visiblePos.left || 0));
    const minCardWidth = 280;
    const maxCardWidth = Math.min(540, Math.max(minCardWidth, layout.width - 32));
    // Keep card anchored at 16px for left-region errors; slide right so the pointer arrow stays above the card.
    const desiredLeft = anchorLeft > minCardWidth - 60
      ? Math.min(Math.max(16, anchorLeft - 80), Math.max(16, layout.width - maxCardWidth - 16))
      : 16;
    domNode.style.setProperty?.('--gn-sql-marker-left', `${Math.round(desiredLeft)}px`);
  };

  const contentDisposable = editor?.onDidChangeModelContent?.(() => {
    schedule(SQL_LSP_DIAGNOSTICS_DEBOUNCE_MS);
  });
  const cursorDisposable = editor?.onDidChangeCursorPosition?.(() => {
    updateMarkerPeekOffset();
  });
  const modelDisposable = editor?.onDidChangeModel?.((event: any) => {
    if (event?.oldModelUrl) {
      diagnosticsByModelUri.delete(String(event.oldModelUrl));
    }
    schedule(120);
  });
  const langDisposable = editor?.onDidChangeModelLanguage?.(() => {
    schedule(120);
  });

  // Initial pass shortly after mount.
  updateMarkerPeekOffset();
  schedule(150);

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    requestSeq += 1;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    metadataRefreshListeners.delete(onMetadataRefresh);
    sharedQueryEditorMetadataGenerationListeners.delete(onMetadataRefresh);
    contentDisposable?.dispose?.();
    cursorDisposable?.dispose?.();
    modelDisposable?.dispose?.();
    langDisposable?.dispose?.();
    editor?.getDomNode?.()?.style?.removeProperty?.('--gn-sql-marker-left');
    clearCurrentMarkers();
  };

  const editorDisposeDisposable = editor?.onDidDispose?.(dispose);

  return {
    dispose: () => {
      editorDisposeDisposable?.dispose?.();
      dispose();
    },
    triggerNow: () => schedule(0),
  };
};
