import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Editor, { type BeforeMount, type EditorProps, type OnMount } from '@monaco-editor/react';
import { message } from 'antd';
import { t } from '../i18n';
import { useStore } from '../store';
import { sanitizeDataTableFontSize } from '../utils/dataGridDisplay';
import { DEFAULT_MONO_FONT_FAMILY } from '../utils/fontFamilies';
import {
  resolveSqlEditorFontSize,
  resolveSqlEditorSuggestionLayout,
} from '../utils/sqlEditorTypography';
import {
  installWailsMonacoClipboardPasteHandler,
  MONACO_CLIPBOARD_HANDLER_REVISION,
  type MonacoClipboardReadFailure,
} from '../utils/monacoClipboard';
import { registerGonaviMonacoThemes } from './monacoThemes';
import {
  type GonaviMonacoTypography,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  DEFAULT_FONT_SIZE,
  GONAVI_MONACO_BG_CSS_VAR,
  GONAVI_MONACO_SURFACE_CLASS,
} from './monacoEditor/monacoEditorConstants';
import { ensureMonacoConfigured, isMonacoConfigured } from './monacoEditor/monacoConfiguration';
import {
  installOceanBaseOracleNavigationFallback,
} from './monacoEditor/oceanBaseNavigationFallback';
import { installPrintableInputFallback } from './monacoEditor/printableInputFallback';
import { installWebKitImeScrollStabilizer } from './monacoEditor/webKitImeScrollStabilizer';
import {
  isSidebarResizeActive,
  SIDEBAR_RESIZE_SETTLED_EVENT,
} from '../utils/sidebarResizeLifecycle';
export {
  GONAVI_MONACO_SURFACE_CLASS,
  GONAVI_MONACO_BG_CSS_VAR,
} from './monacoEditor/monacoEditorConstants';
export type { GonaviMonacoTypography } from './monacoEditor/monacoEditorConstants';
export { installMonacoWorkerEnvironment } from './monacoEditor/monacoWorkerEnvironment';
export { installWebKitImeScrollStabilizer } from './monacoEditor/webKitImeScrollStabilizer';
export { installPrintableInputFallback } from './monacoEditor/printableInputFallback';
export { ensureMonacoConfigured } from './monacoEditor/monacoConfiguration';

export { registerGonaviMonacoThemes } from './monacoThemes';

export type { BeforeMount, OnMount } from '@monaco-editor/react';

interface MonacoEditorProps extends EditorProps {
  gonaviTypography?: GonaviMonacoTypography;
}

const MonacoEditor: React.FC<MonacoEditorProps> = ({
  beforeMount,
  gonaviTypography = 'code',
  loading,
  onMount,
  options,
  theme,
  ...props
}) => {
  const [ready, setReady] = useState(isMonacoConfigured);
  const appTheme = useStore((state) => state.theme);
  const dataTableFontSize = useStore((state) => state.appearance.dataTableFontSize);
  const dataTableFontSizeFollowGlobal = useStore((state) => state.appearance.dataTableFontSizeFollowGlobal);
  const sqlEditorFontSize = useStore((state) => state.appearance.sqlEditorFontSize);
  const sqlEditorFontSizeFollowGlobal = useStore((state) => state.appearance.sqlEditorFontSizeFollowGlobal);
  const monoFontFamily = useStore((state) => state.appearance.customMonoFontFamily);
  const globalFontSize = useStore((state) => state.fontSize);
  const clipboardPasteCleanupRef = useRef<(() => void) | null>(null);
  const clipboardEditorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const clipboardMonacoRef = useRef<Parameters<OnMount>[1] | null>(null);
  const editorDisposeListenerRef = useRef<{ dispose?: () => void } | null>(null);
  const layoutControllerRef = useRef<{
    syncImmediate: () => void;
    schedule: (force?: boolean) => void;
    reset: () => void;
  } | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const manageAutomaticLayout = (
    options?.automaticLayout === true
    && gonaviTypography !== 'sql'
    && typeof ResizeObserver === 'function'
  );
  // Monaco theme is process-global; never fall back to "light" or other editors get polluted.
  const resolvedTheme = theme
    ?? (appTheme === 'dark' ? 'transparent-dark' : 'transparent-light');

  useEffect(() => {
    if (ready) {
      return undefined;
    }
    let cancelled = false;

    void ensureMonacoConfigured()
      .then(() => {
        if (!cancelled) {
          setReady(true);
        }
      })
      .catch((error) => {
        console.error('Failed to configure Monaco Editor', error);
        if (!cancelled) {
          setReady(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [ready]);

  const handleBeforeMount: BeforeMount = useCallback((monaco) => {
    registerGonaviMonacoThemes(monaco);
    beforeMount?.(monaco);
  }, [beforeMount]);

  const handleClipboardReadFailure = useCallback(({ source, error }: MonacoClipboardReadFailure) => {
    console.warn('Failed to read clipboard text for Monaco paste', error);
    void message.warning({
      key: 'gonavi-query-editor-clipboard-read-failed',
      content: t(source === 'browser'
        ? 'query_editor.message.clipboard_permission_required'
        : 'query_editor.message.clipboard_read_failed'),
      duration: 5,
    });
  }, []);

  const replaceClipboardPasteHandler = useCallback((editor: Parameters<OnMount>[0], monaco: Parameters<OnMount>[1]) => {
    clipboardPasteCleanupRef.current?.();
    clipboardPasteCleanupRef.current = gonaviTypography === 'sql'
      ? installWailsMonacoClipboardPasteHandler(
        monaco,
        editor,
        undefined,
        undefined,
        handleClipboardReadFailure,
      )
      : null;
  }, [gonaviTypography, handleClipboardReadFailure]);

  useEffect(() => {
    const editor = clipboardEditorRef.current;
    const monaco = clipboardMonacoRef.current;
    if (editor && monaco) {
      replaceClipboardPasteHandler(editor, monaco);
    }

    return () => {
      clipboardPasteCleanupRef.current?.();
      clipboardPasteCleanupRef.current = null;
    };
  }, [MONACO_CLIPBOARD_HANDLER_REVISION, replaceClipboardPasteHandler]);

  useEffect(() => () => {
    editorDisposeListenerRef.current?.dispose?.();
    editorDisposeListenerRef.current = null;
    clipboardEditorRef.current = null;
    clipboardMonacoRef.current = null;
  }, []);

  // Replace Monaco's built-in 100ms automaticLayout polling timer across non-SQL
  // editors with a single visibility- and resize-aware ResizeObserver so hidden
  // keep-alive tabs and active sidebar/divider drags do zero layout work.
  useEffect(() => {
    if (!manageAutomaticLayout || !ready) {
      layoutControllerRef.current = null;
      return undefined;
    }
    const surface = surfaceRef.current;
    if (!surface || typeof ResizeObserver !== 'function') {
      layoutControllerRef.current = null;
      return undefined;
    }

    let frameId: number | null = null;
    let pendingAfterResize = false;
    let pendingForce = false;
    let lastWidth = 0;
    let lastHeight = 0;
    let lastLaidOutEditor: Parameters<OnMount>[0] | null = null;

    const resetDimensions = () => {
      lastWidth = 0;
      lastHeight = 0;
      lastLaidOutEditor = null;
    };

    const isContainerResizing = () => (
      isSidebarResizeActive()
      || Boolean(surface.closest?.('[data-redis-resizing="true"], [data-redis-command-resizing="true"]'))
    );

    const flushLayout = (force = false) => {
      const editor = clipboardEditorRef.current;
      if (!editor) return;
      if (isContainerResizing()) {
        pendingAfterResize = true;
        if (force) pendingForce = true;
        return;
      }
      const width = surface.clientWidth;
      const height = surface.clientHeight;
      if (width <= 0 || height <= 0) {
        resetDimensions();
        return;
      }
      if (!force && editor === lastLaidOutEditor && width === lastWidth && height === lastHeight) {
        return;
      }
      lastWidth = width;
      lastHeight = height;
      lastLaidOutEditor = editor;
      editor.layout();
    };

    const scheduleLayout = (force = false) => {
      if (force) {
        pendingForce = true;
      }
      if (isContainerResizing()) {
        pendingAfterResize = true;
        return;
      }
      if (frameId !== null) return;
      const run = () => {
        frameId = null;
        const shouldForce = pendingForce;
        pendingForce = false;
        flushLayout(shouldForce);
      };
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        frameId = window.requestAnimationFrame(run);
      } else {
        run();
      }
    };

    const handleResizeSettled = () => {
      if (!pendingAfterResize) return;
      pendingAfterResize = false;
      scheduleLayout(pendingForce);
    };

    layoutControllerRef.current = {
      syncImmediate: () => flushLayout(true),
      schedule: scheduleLayout,
      reset: resetDimensions,
    };

    const observer = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect;
      if (box && (box.width <= 0 || box.height <= 0)) {
        resetDimensions();
        return;
      }
      scheduleLayout(false);
    });
    observer.observe(surface);
    if (clipboardEditorRef.current) {
      scheduleLayout(true);
    }
    window.addEventListener(SIDEBAR_RESIZE_SETTLED_EVENT, handleResizeSettled);
    window.addEventListener('gonavi:redis-resize-settled', handleResizeSettled);

    return () => {
      layoutControllerRef.current = null;
      observer.disconnect();
      if (frameId !== null && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(frameId);
      }
      window.removeEventListener(SIDEBAR_RESIZE_SETTLED_EVENT, handleResizeSettled);
      window.removeEventListener('gonavi:redis-resize-settled', handleResizeSettled);
    };
  }, [manageAutomaticLayout, ready]);

  const handleMount: OnMount = useCallback((editor, monaco) => {
    editorDisposeListenerRef.current?.dispose?.();
    clipboardEditorRef.current = editor;
    clipboardMonacoRef.current = monaco;
    editorDisposeListenerRef.current = editor.onDidDispose?.(() => {
      if (clipboardEditorRef.current === editor) {
        clipboardEditorRef.current = null;
        clipboardMonacoRef.current = null;
        layoutControllerRef.current?.reset();
      }
    }) ?? null;
    replaceClipboardPasteHandler(editor, monaco);
    installOceanBaseOracleNavigationFallback(editor);
    installPrintableInputFallback(editor, monaco);
    installWebKitImeScrollStabilizer(editor);
    onMount?.(editor, monaco);
    if (manageAutomaticLayout) {
      // @monaco-editor/react creates the editor while its inner container still has
      // display:none, then flips visibility right before firing onMount. Trigger an
      // immediate layout plus a follow-up rAF check so editors never stay 0x0 blank
      // when async mount completes after the initial ResizeObserver frame.
      layoutControllerRef.current?.syncImmediate();
      layoutControllerRef.current?.schedule(false);
    }
  }, [manageAutomaticLayout, onMount, replaceClipboardPasteHandler]);

  const resolvedOptions = useMemo(() => {
    const effectiveGlobalFontSize = Math.min(
      MAX_FONT_SIZE,
      Math.max(MIN_FONT_SIZE, Math.round(Number(globalFontSize) || DEFAULT_FONT_SIZE)),
    );
    const effectiveDataTableFontSize = dataTableFontSizeFollowGlobal !== false
      ? effectiveGlobalFontSize
      : (sanitizeDataTableFontSize(dataTableFontSize) ?? effectiveGlobalFontSize);
    const effectiveSqlEditorFontSize = resolveSqlEditorFontSize({
      globalFontSize: effectiveGlobalFontSize,
      sqlEditorFontSize,
      sqlEditorFontSizeFollowGlobal,
    });
    const resolvedFontSize = gonaviTypography === 'data'
      ? effectiveDataTableFontSize
      : gonaviTypography === 'sql'
        ? effectiveSqlEditorFontSize
        : Math.max(10, Math.round(effectiveDataTableFontSize * 0.92));
    const effectiveEditorFontSize = Math.max(
      10,
      Math.round(Number(options?.fontSize) || resolvedFontSize),
    );
    const suggestionLayout = gonaviTypography === 'sql'
      ? resolveSqlEditorSuggestionLayout(effectiveEditorFontSize)
      : null;

    return {
      ...options,
      ...(manageAutomaticLayout ? { automaticLayout: false } : {}),
      editContext: false,
      // Measure every glyph. A fallback font that is not truly monospace otherwise
      // walks the caret further right on each character (issue #1574).
      disableMonospaceOptimizations: options?.disableMonospaceOptimizations ?? true,
      fontFamily: options?.fontFamily ?? monoFontFamily ?? DEFAULT_MONO_FONT_FAMILY,
      fontSize: options?.fontSize ?? resolvedFontSize,
      lineHeight: options?.lineHeight ?? Math.max(18, Math.round(effectiveEditorFontSize * 1.62)),
      ...(suggestionLayout ? { suggestLineHeight: suggestionLayout.rowHeight } : {}),
    };
  }, [
    dataTableFontSize,
    dataTableFontSizeFollowGlobal,
    globalFontSize,
    gonaviTypography,
    monoFontFamily,
    options,
    sqlEditorFontSize,
    sqlEditorFontSizeFollowGlobal,
  ]);

  const suggestionLayout = gonaviTypography === 'sql'
    ? resolveSqlEditorSuggestionLayout(resolvedOptions.fontSize)
    : null;

  // Unified surface: all call sites inherit panel via --gn-monaco-bg (no per-page bg).
  const surfaceStyle = {
    height: props.height || '100%',
    width: props.width || '100%',
    minHeight: 0,
    minWidth: 0,
    background: `var(${GONAVI_MONACO_BG_CSS_VAR}, var(--gn-bg-panel, transparent))`,
    ...(suggestionLayout
      ? {
        '--gn-query-suggest-name-row-height': `${suggestionLayout.nameLineHeight}px`,
        '--gn-query-suggest-comment-row-height': `${suggestionLayout.commentLineHeight}px`,
        '--gn-query-suggest-row-height': `${suggestionLayout.rowHeight}px`,
      }
      : {}),
  } as React.CSSProperties;

  const loadingFallback = (
    <div
      className={GONAVI_MONACO_SURFACE_CLASS}
      data-monaco-editor-loading="true"
      aria-busy="true"
      style={surfaceStyle}
    >
      {loading || null}
    </div>
  );

  if (!ready) {
    return loadingFallback;
  }

  return (
    <div ref={surfaceRef} className={GONAVI_MONACO_SURFACE_CLASS} style={surfaceStyle}>
      <Editor
        {...props}
        height="100%"
        width="100%"
        theme={resolvedTheme}
        options={resolvedOptions}
        loading={loadingFallback}
        beforeMount={handleBeforeMount}
        onMount={handleMount}
      />
    </div>
  );
};

export default MonacoEditor;
