import { useEffect } from 'react';

import { useStore } from '../../../store';
import type { SavedConnection } from '../../../types';
import {
  isGlobalShortcutCaptureActive,
  isShortcutMatch,
  type ShortcutPlatformBinding,
} from '../../../utils/shortcuts';
import {
  buildActiveEditorPaneAiContext,
  buildInlineErrorFixInstruction,
  INLINE_ERROR_PATCH_REQUEST_EVENT,
  type InlineErrorPatchEventDetail,
} from './queryEditorInlineAiBridge';
import {
  resolveErrorStatementTargetFromText,
  type InlineAiTargetResolution,
} from './queryEditorLineDiff';
import type { MonacoInlineAiEditorHandle } from './useQueryEditorInlineAiDiff';

export const useInlineAiKeyboardAndEvents = ({
  tabId,
  inlineBinding,
  open,
  fallbackQuery,
  currentConnectionId,
  currentDb,
  queryCapableConnections,
  editorRef,
  widgetRootRef,
  openFromCurrentCursor,
  rejectPatch,
  onOpenErrorFix,
}: {
  tabId: string;
  inlineBinding: ShortcutPlatformBinding;
  open: boolean;
  fallbackQuery: string;
  currentConnectionId: string;
  currentDb: string;
  queryCapableConnections: SavedConnection[];
  editorRef: React.MutableRefObject<MonacoInlineAiEditorHandle | null>;
  widgetRootRef: React.RefObject<HTMLDivElement>;
  openFromCurrentCursor: () => void;
  rejectPatch: () => void;
  onOpenErrorFix: (params: {
    error: string;
    resolved: InlineAiTargetResolution;
    promptInstruction: string;
  }) => void;
}) => {
  useEffect(() => {
    if (!inlineBinding.enabled || !inlineBinding.combo) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isGlobalShortcutCaptureActive() || !isShortcutMatch(event, inlineBinding.combo)) return;
      const activeTabId = useStore.getState().activeTabId;
      if (activeTabId && activeTabId !== tabId) return;
      const editorFocused = Boolean(editorRef.current?.hasTextFocus?.());
      const targetNode = event.target instanceof Node ? event.target : null;
      const insideWidget = Boolean(targetNode && widgetRootRef.current?.contains(targetNode));
      if (!editorFocused && !insideWidget) return;
      event.preventDefault();
      event.stopPropagation();
      if (open && insideWidget) rejectPatch();
      else openFromCurrentCursor();
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [editorRef, inlineBinding, open, openFromCurrentCursor, rejectPatch, tabId, widgetRootRef]);

  useEffect(() => {
    const handleErrorFixEvent = (rawEvent: Event) => {
      const detail = (rawEvent as CustomEvent<InlineErrorPatchEventDetail>).detail;
      if (!detail?.error) return;
      if (detail.tabId ? detail.tabId !== tabId : useStore.getState().activeTabId !== tabId) return;
      const editor = editorRef.current;
      const fullText = String(editor?.getModel?.()?.getValue?.() ?? editor?.getValue?.() ?? fallbackQuery ?? '');
      const resolved = resolveErrorStatementTargetFromText(fullText, detail.error);
      const aiContext = buildActiveEditorPaneAiContext({
        connectionId: currentConnectionId,
        currentDb,
        connections: queryCapableConnections,
      });
      onOpenErrorFix({
        error: detail.error,
        resolved,
        promptInstruction: buildInlineErrorFixInstruction({
          failingSql: resolved.originalText || fullText,
          errorText: detail.error,
          dialect: String(aiContext.sqlDialect || aiContext.sourceType || 'SQL'),
        }),
      });
    };
    window.addEventListener(INLINE_ERROR_PATCH_REQUEST_EVENT, handleErrorFixEvent);
    return () => window.removeEventListener(INLINE_ERROR_PATCH_REQUEST_EVENT, handleErrorFixEvent);
  }, [currentConnectionId, currentDb, editorRef, fallbackQuery, onOpenErrorFix, queryCapableConnections, tabId]);
};
