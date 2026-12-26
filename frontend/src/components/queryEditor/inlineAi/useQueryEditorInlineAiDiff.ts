import { useCallback, useMemo, useRef, useState } from 'react';
import { message } from 'antd';

import { t as translate } from '../../../i18n';
import { useStore } from '../../../store';
import type { SavedConnection } from '../../../types';
import {
  getShortcutDisplayLabel,
  resolveShortcutBinding,
  type ShortcutPlatform,
} from '../../../utils/shortcuts';
import type { QueryEditorAiEditorSnapshot } from '../QueryEditorAiAssist';
import {
  buildActiveEditorPaneAiContext,
  buildInlineErrorFixInstruction,
  buildInlineRewriteInstruction,
  requestInlineAiProposal,
} from './queryEditorInlineAiBridge';
import {
  computeSqlLineDiff,
  resolveInlineAiTargetFromText,
  type InlineAiTargetMode,
  type InlineAiTextRange,
  type SqlLineDiffSummary,
} from './queryEditorLineDiff';
import { useInlineAiKeyboardAndEvents } from './useInlineAiKeyboardAndEvents';

export interface MonacoInlineAiEditorHandle {
  hasTextFocus?: () => boolean;
  focus?: () => void;
  getValue?: () => string;
  setValue?: (value: string) => void;
  getPosition?: () => { lineNumber?: number; column?: number } | null;
  getSelection?: () => InlineAiTextRange | null;
  pushUndoStop?: () => void;
  executeEdits?: (
    source: string,
    edits: Array<{ range: InlineAiTextRange; text: string; forceMoveMarkers?: boolean }>,
  ) => void;
  getModel?: () => {
    getValue?: () => string;
    getValueInRange?: (range: InlineAiTextRange) => string;
    getOffsetAt?: (pos: { lineNumber: number; column: number }) => number;
    getLineContent?: (lineNumber: number) => string;
  } | null;
}

export interface UseQueryEditorInlineAiDiffInput {
  tabId: string;
  isElasticsearchMode: boolean;
  activeShortcutPlatform: ShortcutPlatform;
  currentConnectionId: string;
  currentDb: string;
  queryCapableConnections: SavedConnection[];
  fallbackQuery: string;
  editorRef: React.MutableRefObject<MonacoInlineAiEditorHandle | null>;
  widgetRootRef: React.RefObject<HTMLDivElement>;
  syncQueryDraft: (nextSql: string) => void;
  onRunAfterApply: () => void;
}

const buildEditorSnapshot = (
  editor: MonacoInlineAiEditorHandle | null,
  fallbackQuery: string,
): QueryEditorAiEditorSnapshot => {
  const model = editor?.getModel?.();
  const fullValue = String(model?.getValue?.() ?? editor?.getValue?.() ?? fallbackQuery ?? '');
  const pos = editor?.getPosition?.();
  const lineNumber = Math.max(1, Number(pos?.lineNumber || 1));
  const column = Math.max(1, Number(pos?.column || 1));
  if (model && typeof model.getOffsetAt === 'function') {
    const offset = Math.max(0, Math.min(Number(model.getOffsetAt({ lineNumber, column }) || 0), fullValue.length));
    const lineText = String(model.getLineContent?.(lineNumber) || '');
    const colIdx = Math.max(0, Math.min(column - 1, lineText.length));
    return {
      prefix: fullValue.slice(0, offset),
      suffix: fullValue.slice(offset),
      currentLineBeforeCursor: lineText.slice(0, colIdx),
      currentLineAfterCursor: lineText.slice(colIdx),
    };
  }
  return {
    prefix: fullValue,
    suffix: '',
    currentLineBeforeCursor: fullValue.split(/\r?\n/u).pop() || '',
    currentLineAfterCursor: '',
  };
};

const replaceRangeInPlainText = (fullText: string, range: InlineAiTextRange, replacement: string): string => {
  const lines = String(fullText ?? '').replace(/\r\n/g, '\n').split('\n');
  const startLineIdx = Math.max(0, Math.min(range.startLineNumber - 1, lines.length - 1));
  const endLineIdx = Math.max(startLineIdx, Math.min(range.endLineNumber - 1, lines.length - 1));
  const prefix = (lines[startLineIdx] ?? '').slice(0, Math.max(0, range.startColumn - 1));
  const suffix = (lines[endLineIdx] ?? '').slice(Math.max(0, range.endColumn - 1));
  return [
    ...lines.slice(0, startLineIdx),
    `${prefix}${replacement}${suffix}`,
    ...lines.slice(endLineIdx + 1),
  ].join('\n');
};

const resolveReadinessErrorKey = (reason?: string): string => (
  reason === 'service_unavailable'
    ? 'query_editor.message.ai_service_unavailable'
    : reason === 'model_missing'
      ? 'query_editor.message.ai_model_missing'
      : 'query_editor.message.ai_provider_missing'
);

export const useQueryEditorInlineAiDiff = ({
  tabId, isElasticsearchMode, activeShortcutPlatform, currentConnectionId, currentDb,
  queryCapableConnections, fallbackQuery, editorRef, widgetRootRef, syncQueryDraft, onRunAfterApply,
}: UseQueryEditorInlineAiDiffInput) => {
  const shortcutOptions = useStore((state) => state.shortcutOptions);
  const inlineBinding = useMemo(() => resolveShortcutBinding(shortcutOptions, 'inlineAiRewrite', activeShortcutPlatform), [activeShortcutPlatform, shortcutOptions]);
  const shortcutLabel = useMemo(() => (inlineBinding.enabled && inlineBinding.combo ? getShortcutDisplayLabel(inlineBinding.combo, activeShortcutPlatform) : ''), [activeShortcutPlatform, inlineBinding]);

  const [open, setOpen] = useState(false);
  const [source, setSource] = useState<'inline' | 'error-fix'>('inline');
  const [targetMode, setTargetMode] = useState<InlineAiTargetMode>('statement');
  const [targetRange, setTargetRange] = useState<InlineAiTextRange>({ startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 });
  const [originalText, setOriginalText] = useState('');
  const [proposedText, setProposedText] = useState('');
  const [instruction, setInstruction] = useState('');
  const [sourceErrorText, setSourceErrorText] = useState('');
  const [generating, setGenerating] = useState(false);
  const [statusError, setStatusError] = useState('');
  const reqSeqRef = useRef(0);

  const diffSummary: SqlLineDiffSummary | null = useMemo(() => (proposedText.trim() ? computeSqlLineDiff(originalText, proposedText) : null), [originalText, proposedText]);

  const openFromCurrentCursor = useCallback(() => {
    const editor = editorRef.current;
    const model = editor?.getModel?.();
    const fullText = String(model?.getValue?.() ?? editor?.getValue?.() ?? fallbackQuery ?? '');
    const selection = editor?.getSelection?.() ?? null;
    const selectedText = model && selection ? String(model.getValueInRange?.(selection) || '') : '';
    const pos = editor?.getPosition?.();
    const resolved = resolveInlineAiTargetFromText(fullText, Number(pos?.lineNumber || 1), Number(pos?.column || 1), selection, selectedText);
    reqSeqRef.current += 1;
    setGenerating(false);
    setSource('inline');
    setSourceErrorText('');
    setStatusError('');
    setTargetMode(resolved.mode);
    setTargetRange(resolved.range);
    setOriginalText(resolved.originalText);
    setProposedText('');
    setInstruction('');
    setOpen(true);
  }, [editorRef, fallbackQuery]);

  const runProposalRequest = useCallback(async (promptInstruction: string) => {
    const seq = ++reqSeqRef.current;
    setGenerating(true);
    setStatusError('');
    try {
      const aiContext = buildActiveEditorPaneAiContext({ connectionId: currentConnectionId, currentDb, connections: queryCapableConnections });
      const { proposal, readiness } = await requestInlineAiProposal({ isElasticsearchMode, aiContext, editorSnapshot: buildEditorSnapshot(editorRef.current, fallbackQuery), promptInstruction });
      if (seq !== reqSeqRef.current) return;
      if (!readiness.ready) { setStatusError(translate(resolveReadinessErrorKey(readiness.reason))); return; }
      if (!proposal.trim()) { setStatusError(translate('query_editor.message.text_to_sql_empty_result')); return; }
      setProposedText(proposal.trim());
    } catch (err: unknown) {
      if (seq === reqSeqRef.current) setStatusError(err instanceof Error ? err.message : String(err || ''));
    } finally {
      if (seq === reqSeqRef.current) setGenerating(false);
    }
  }, [currentConnectionId, currentDb, editorRef, fallbackQuery, isElasticsearchMode, queryCapableConnections]);

  const submitInstruction = useCallback(async () => {
    const trimmed = instruction.trim();
    if (!trimmed && source !== 'error-fix') {
      void message.warning(translate('query_editor.message.text_to_sql_empty_instruction'));
      return;
    }
    const aiContext = buildActiveEditorPaneAiContext({ connectionId: currentConnectionId, currentDb, connections: queryCapableConnections });
    const promptInstruction = source === 'error-fix'
      ? buildInlineErrorFixInstruction({ failingSql: proposedText || originalText, errorText: sourceErrorText, dialect: String(aiContext.sqlDialect || aiContext.sourceType || 'SQL'), followUp: trimmed })
      : buildInlineRewriteInstruction({ instruction: trimmed, originalText, previousDraft: proposedText || undefined });
    await runProposalRequest(promptInstruction);
    setInstruction('');
  }, [currentConnectionId, currentDb, instruction, originalText, proposedText, queryCapableConnections, runProposalRequest, source, sourceErrorText]);

  const rejectPatch = useCallback(() => {
    reqSeqRef.current += 1;
    setGenerating(false);
    setOpen(false);
    setProposedText('');
    setStatusError('');
    editorRef.current?.focus?.();
  }, [editorRef]);

  const acceptPatch = useCallback((options?: { rerun?: boolean }) => {
    const nextSnippet = proposedText.trim();
    if (!nextSnippet) return;
    const editor = editorRef.current;
    const currentFull = String(editor?.getModel?.()?.getValue?.() ?? editor?.getValue?.() ?? fallbackQuery ?? '');
    if (editor?.executeEdits) {
      editor.focus?.();
      editor.pushUndoStop?.();
      editor.executeEdits('gonavi-inline-ai-diff', [{ range: targetRange, text: nextSnippet, forceMoveMarkers: true }]);
      editor.pushUndoStop?.();
      syncQueryDraft(String(editor.getValue?.() ?? replaceRangeInPlainText(currentFull, targetRange, nextSnippet)));
    } else {
      const updated = replaceRangeInPlainText(currentFull, targetRange, nextSnippet);
      editor?.setValue?.(updated);
      syncQueryDraft(updated);
    }
    setOpen(false);
    setProposedText('');
    setInstruction('');
    setStatusError('');
    if (options?.rerun) onRunAfterApply();
  }, [editorRef, fallbackQuery, onRunAfterApply, proposedText, syncQueryDraft, targetRange]);

  const handleOpenErrorFix = useCallback(({ error, resolved, promptInstruction }: { error: string; resolved: { mode: InlineAiTargetMode; range: InlineAiTextRange; originalText: string }; promptInstruction: string }) => {
    setSource('error-fix');
    setSourceErrorText(error);
    setTargetMode(resolved.mode);
    setTargetRange(resolved.range);
    setOriginalText(resolved.originalText);
    setProposedText('');
    setInstruction('');
    setOpen(true);
    void runProposalRequest(promptInstruction);
  }, [runProposalRequest]);

  useInlineAiKeyboardAndEvents({ tabId, inlineBinding, open, fallbackQuery, currentConnectionId, currentDb, queryCapableConnections, editorRef, widgetRootRef, openFromCurrentCursor, rejectPatch, onOpenErrorFix: handleOpenErrorFix });

  return {
    open, source, targetMode, instruction, setInstruction, generating, statusError,
    originalText, proposedText, diffSummary, shortcutLabel,
    openFromCurrentCursor, submitInstruction, acceptPatch, rejectPatch,
  };
};
