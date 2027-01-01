import { QUERY_EDITOR_MONACO_LANGUAGE_IDS } from '../queryEditorCompletionState';
import { resolveBoundedSqlStatementContext } from '../queryEditorBoundedStatementContext';
import { maskQueryEditorSqlLiteralsAndComments } from '../queryEditorSqlScan';
import { collectQueryEditorTableReferences } from '../queryEditorTableReferences';
import { resolveActiveSqlLspDialectContext } from './sqlLspCatalogBuilder';

const COLUMN_CLAUSE_SPACE_TRIGGER_REGEX = /(?:^|[\s(])(?:WHERE|AND|OR|ON|HAVING|SET|(?:ORDER|GROUP)\s+BY)\s$/i;
const TABLE_CLAUSE_SPACE_TRIGGER_REGEX = /(?:^|[\s(])(?:FROM|JOIN|UPDATE)\s$/i;
const HAS_CTE_HEADER_REGEX = /\bWITH\s+(?:RECURSIVE\s+)?[`"\[]?[A-Za-z_\u4e00-\u9fff]/i;

interface SuggestControllerLike {
  triggerSuggest?: (onlyFrom?: Set<unknown>, auto?: boolean, noFilter?: boolean) => void;
  widget?: {
    value?: {
      _ctxSuggestWidgetVisible?: {
        get?: () => boolean;
      };
    };
  };
}

/**
 * Checks whether the masked SQL prefix right before the cursor ends at a column-expecting
 * clause keyword + single space (e.g. `WHERE `, `AND `, `ON `, `ORDER BY `, `SET `) inside
 * a statement that references at least one table or CTE.
 */
export const shouldAutoTriggerColumnClauseSuggest = (
  sql: string,
  cursorOffset: number,
  dialect: string,
): boolean => {
  if (!sql || cursorOffset <= 0) return false;
  const bounded = resolveBoundedSqlStatementContext(sql, cursorOffset, dialect);
  const rawPrefix = bounded.prefixText;
  if (!rawPrefix) return false;

  const maskedPrefix = maskQueryEditorSqlLiteralsAndComments(rawPrefix, dialect);
  // Ensure the trailing space itself was not masked inside a string literal or comment.
  if (!maskedPrefix.endsWith(' ') || rawPrefix[rawPrefix.length - 1] !== ' ') {
    return false;
  }
  if (TABLE_CLAUSE_SPACE_TRIGGER_REGEX.test(maskedPrefix)) {
    return true;
  }
  // Double-check the keyword immediately preceding the space is still intact (not inside quotes/comments).
  if (!COLUMN_CLAUSE_SPACE_TRIGGER_REGEX.test(maskedPrefix)) {
    return false;
  }

  const referenceSql = bounded.referenceText || rawPrefix;
  const refs = collectQueryEditorTableReferences(referenceSql, dialect);
  if (refs.length > 0) return true;
  return HAS_CTE_HEADER_REGEX.test(maskQueryEditorSqlLiteralsAndComments(referenceSql, dialect));
};

const resolvePostEditOffset = (model: any, editor: any, change: any): number => {
  const textLen = String(change?.text || '').length;
  if (typeof change?.rangeOffset === 'number' && Number.isFinite(change.rangeOffset)) {
    return change.rangeOffset + textLen;
  }
  const startLine = Number(change?.range?.startLineNumber || 0);
  const startColumn = Number(change?.range?.startColumn || 0);
  if (startLine > 0 && startColumn > 0 && typeof model?.getOffsetAt === 'function') {
    return Number(model.getOffsetAt({ lineNumber: startLine, column: startColumn })) + textLen;
  }
  const pos = editor?.getPosition?.();
  if (pos && typeof model?.getOffsetAt === 'function') {
    return Number(model.getOffsetAt(pos));
  }
  return String(model?.getValue?.() || '').length;
};

/**
 * Automatically opens Monaco's suggestion popup with referenced table columns right after
 * typing a space following `WHERE`, `AND`, `OR`, `ON`, `HAVING`, `SET`, `ORDER BY`, or `GROUP BY`.
 * Event-driven only (zero polling) and cleans up on editor dispose.
 */
export const bindQueryEditorSqlClauseSuggestTrigger = (
  editor: any,
): { dispose: () => void } => {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const clearPending = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const contentDisposable = editor?.onDidChangeModelContent?.((event: any) => {
    if (disposed) return;
    clearPending();

    const changes = Array.isArray(event?.changes) ? event.changes : [];
    // Only trigger on a single interactive space keystroke, never on paste/undo/format.
    if (changes.length !== 1) return;
    const change = changes[0];
    if (Number(change?.rangeLength || 0) !== 0 || change?.text !== ' ') {
      return;
    }

    const model = editor?.getModel?.();
    if (!model || model.isDisposed?.()) return;

    const langId = String(model.getLanguageId?.() || '').toLowerCase();
    if (!(QUERY_EDITOR_MONACO_LANGUAGE_IDS as readonly string[]).includes(langId)) {
      return;
    }

    // Monaco emits onDidChangeModelContent BEFORE editor.getPosition() advances past the inserted space.
    // Compute the post-edit offset directly from change.rangeOffset / change.range so `WHERE ` is seen accurately.
    const sql = String(model.getValue?.() || '');
    const postEditOffset = resolvePostEditOffset(model, editor, change);
    const { dialect } = resolveActiveSqlLspDialectContext();
    if (!shouldAutoTriggerColumnClauseSuggest(sql, postEditOffset, dialect)) {
      return;
    }

    // Wait one short tick (20ms) so Monaco finishes advancing cursor position and dismissing any prior keyword popup.
    timer = setTimeout(() => {
      timer = null;
      if (disposed) return;
      const liveModel = editor?.getModel?.();
      const livePos = editor?.getPosition?.();
      if (!liveModel || !livePos || liveModel.isDisposed?.()) return;
      const liveSql = String(liveModel.getValue?.() || '');
      const liveOffset = typeof liveModel.getOffsetAt === 'function'
        ? Number(liveModel.getOffsetAt(livePos))
        : postEditOffset;
      if (!shouldAutoTriggerColumnClauseSuggest(liveSql, liveOffset, dialect)) {
        return;
      }
      const suggestController = editor?.getContribution?.(
        'editor.contrib.suggestController',
      ) as SuggestControllerLike | null;
      if (suggestController?.widget?.value?._ctxSuggestWidgetVisible?.get?.()) {
        return;
      }
      if (typeof suggestController?.triggerSuggest === 'function') {
        // Pass auto=true so Monaco opens cleanly when columns exist without flashing "No suggestions".
        suggestController.triggerSuggest(undefined, true);
        return;
      }
      editor?.trigger?.('gonavi-sql-clause-suggest', 'editor.action.triggerSuggest', undefined);
    }, 20);
  });

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    clearPending();
    contentDisposable?.dispose?.();
  };

  const editorDisposeDisposable = editor?.onDidDispose?.(dispose);

  return {
    dispose: () => {
      editorDisposeDisposable?.dispose?.();
      dispose();
    },
  };
};
