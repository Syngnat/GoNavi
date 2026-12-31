import type { OnMount } from '../../MonacoEditor';
import {
  findSqlBracketPairAtCaret,
  findSqlBracketPairAtOffset,
  MAX_BRACKET_SCAN_LENGTH,
  resolveClickedBracketColumn,
  type BracketPairOffsets,
  type TextPositionLike,
  type TextRangeLike,
} from './queryEditorBracketSelection';

export const BRACKET_SCOPE_CONTENT_CLASS = 'gonavi-query-editor-bracket-scope-content';
export const BRACKET_SCOPE_SINGLE_LINE_CONTENT_CLASS = 'gonavi-query-editor-bracket-scope-content is-single-line';
export const BRACKET_SCOPE_EDGE_CLASS = 'gonavi-query-editor-bracket-scope-edge';
export const GONAVI_EDITOR_IN_BRACKET_SCOPE_CONTEXT_KEY = 'gonaviEditorInBracketScope';

const MONACO_MOUSE_TARGET_CONTENT_TEXT = 6;
// TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges = 1
const NEVER_GROWS_AT_EDGES_STICKINESS = 1;

export interface BracketHighlightModelLike {
  getValue: () => string;
  getValueLength?: () => number;
  getLineContent: (lineNumber: number) => string;
  getOffsetAt: (position: TextPositionLike) => number;
  getPositionAt: (offset: number) => TextPositionLike;
  getVersionId?: () => number;
}

export interface BracketHighlightDecorationInput {
  range: TextRangeLike;
  options: {
    className: string;
    stickiness: number;
  };
}

export interface BracketHighlightHost {
  getModel: () => BracketHighlightModelLike | null;
  getPosition: () => TextPositionLike | null;
  getSelection: () => (TextRangeLike & { isEmpty?: () => boolean }) | null;
  deltaDecorations: (oldDecorations: string[], newDecorations: BracketHighlightDecorationInput[]) => string[];
  createRange: (
    startLineNumber: number,
    startColumn: number,
    endLineNumber: number,
    endColumn: number,
  ) => TextRangeLike;
  setInBracketScopeContext?: (inScope: boolean) => void;
}

export interface BracketHighlightMouseEventLike {
  target?: {
    type?: number;
    position?: TextPositionLike | null;
    range?: TextRangeLike | null;
  } | null;
  event?: {
    ctrlKey?: boolean;
    metaKey?: boolean;
  } | null;
}

export interface BracketHighlightContentChangeEventLike {
  changes?: ReadonlyArray<{ text?: string }>;
}

const BRACKET_CHAR_RE = /[()[\]{}]/;

const hasBracketInContentChange = (
  event: BracketHighlightContentChangeEventLike | null | undefined,
): boolean => {
  const changes = event?.changes;
  if (!Array.isArray(changes) || changes.length === 0) return false;
  return changes.some((change) => BRACKET_CHAR_RE.test(String(change?.text ?? '')));
};

const isSelectionCollapsed = (
  selection: (TextRangeLike & { isEmpty?: () => boolean }) | null | undefined,
): boolean => {
  if (!selection) return true;
  if (typeof selection.isEmpty === 'function') return selection.isEmpty();
  return selection.startLineNumber === selection.endLineNumber
    && selection.startColumn === selection.endColumn;
};

const isModelTooLarge = (model: BracketHighlightModelLike): boolean => (
  typeof model.getValueLength === 'function' && model.getValueLength() > MAX_BRACKET_SCAN_LENGTH
);

const isSamePair = (a: BracketPairOffsets | null, b: BracketPairOffsets | null): boolean => (
  a === b || (Boolean(a && b) && a!.openOffset === b!.openOffset && a!.closeOffset === b!.closeOffset)
);

const resolveHoveredBracketLocation = (
  model: BracketHighlightModelLike,
  event: BracketHighlightMouseEventLike | null | undefined,
): { lineNumber: number; column: number } | null => {
  if (event?.event?.ctrlKey || event?.event?.metaKey) return null;
  const target = event?.target;
  if (!target || target.type !== MONACO_MOUSE_TARGET_CONTENT_TEXT) return null;

  const lineNumber = target.range?.startLineNumber ?? target.position?.lineNumber ?? 0;
  if (lineNumber < 1) return null;

  const column = resolveClickedBracketColumn(
    model.getLineContent(lineNumber),
    target.range,
    target.position,
  );
  return column === null ? null : { lineNumber, column };
};

export const buildBracketScopeDecorations = (
  model: BracketHighlightModelLike,
  pair: BracketPairOffsets,
  createRange: BracketHighlightHost['createRange'],
): BracketHighlightDecorationInput[] => {
  const decorations: BracketHighlightDecorationInput[] = [];
  const openStart = model.getPositionAt(pair.openOffset);
  const openEnd = model.getPositionAt(pair.openOffset + 1);
  const closeStart = model.getPositionAt(pair.closeOffset);
  const closeEnd = model.getPositionAt(pair.closeOffset + 1);

  if (pair.innerEndOffset > pair.innerStartOffset) {
    const innerStart = model.getPositionAt(pair.innerStartOffset);
    const innerEnd = model.getPositionAt(pair.innerEndOffset);
    const contentClassName = innerStart.lineNumber === innerEnd.lineNumber
      ? BRACKET_SCOPE_SINGLE_LINE_CONTENT_CLASS
      : BRACKET_SCOPE_CONTENT_CLASS;
    decorations.push({
      range: createRange(innerStart.lineNumber, innerStart.column, innerEnd.lineNumber, innerEnd.column),
      options: { className: contentClassName, stickiness: NEVER_GROWS_AT_EDGES_STICKINESS },
    });
  }

  decorations.push(
    {
      range: createRange(openStart.lineNumber, openStart.column, openEnd.lineNumber, openEnd.column),
      options: { className: BRACKET_SCOPE_EDGE_CLASS, stickiness: NEVER_GROWS_AT_EDGES_STICKINESS },
    },
    {
      range: createRange(closeStart.lineNumber, closeStart.column, closeEnd.lineNumber, closeEnd.column),
      options: { className: BRACKET_SCOPE_EDGE_CLASS, stickiness: NEVER_GROWS_AT_EDGES_STICKINESS },
    },
  );
  return decorations;
};

const resolveCaretBracketPair = (
  host: BracketHighlightHost,
  model: BracketHighlightModelLike | null,
  dialect: string,
): BracketPairOffsets | null => {
  if (!model || isModelTooLarge(model)) return null;
  const selection = host.getSelection();
  if (!isSelectionCollapsed(selection)) return null;
  const position = host.getPosition() ?? (selection
    ? { lineNumber: selection.startLineNumber, column: selection.startColumn }
    : null);
  if (!position || position.lineNumber < 1) return null;

  const caretOffset = model.getOffsetAt(position);
  return findSqlBracketPairAtCaret(model.getValue(), caretOffset, { dialect });
};

export const createQueryEditorBracketHighlightController = (
  host: BracketHighlightHost,
  getDialect: () => string,
) => {
  let decorationIds: string[] = [];
  let caretPair: BracketPairOffsets | null = null;
  let hoverPair: BracketPairOffsets | null = null;
  let lastModel: BracketHighlightModelLike | null = null;
  let activeRenderedKey = '';
  let lastHoverProbeKey = '';
  let lastInBracketScope: boolean | null = null;

  const ensureModelCacheCurrent = (model: BracketHighlightModelLike | null) => {
    if (model === lastModel) return;
    lastModel = model;
    hoverPair = null;
    activeRenderedKey = '';
    lastHoverProbeKey = '';
  };

  const updateInBracketScopeContext = (model: BracketHighlightModelLike | null) => {
    let nextInScope = false;
    if (model && caretPair && caretPair.innerEndOffset > caretPair.innerStartOffset) {
      const innerText = model.getValue().slice(caretPair.innerStartOffset, caretPair.innerEndOffset);
      nextInScope = innerText.trim().length > 0;
    }
    if (nextInScope !== lastInBracketScope) {
      lastInBracketScope = nextInScope;
      host.setInBracketScopeContext?.(nextInScope);
    }
  };

  const applyEffectivePair = (model: BracketHighlightModelLike | null, force = false) => {
    const effective = hoverPair || caretPair;
    if (!model || !effective) {
      activeRenderedKey = '';
      if (decorationIds.length > 0) {
        decorationIds = host.deltaDecorations(decorationIds, []);
      }
      return;
    }

    const versionId = model.getVersionId?.() ?? 0;
    const nextKey = `${versionId}:${effective.openOffset}:${effective.closeOffset}`;
    if (!force && nextKey === activeRenderedKey && decorationIds.length > 0) return;
    activeRenderedKey = nextKey;
    decorationIds = host.deltaDecorations(
      decorationIds,
      buildBracketScopeDecorations(model, effective, host.createRange),
    );
  };

  const syncFromCursor = (force = false) => {
    const model = host.getModel();
    const modelSwitched = model !== lastModel;
    ensureModelCacheCurrent(model);
    const nextCaretPair = resolveCaretBracketPair(host, model, getDialect());
    const changed = modelSwitched || !isSamePair(caretPair, nextCaretPair);
    caretPair = nextCaretPair;
    updateInBracketScopeContext(model);
    if (changed || force) applyEffectivePair(model, force || modelSwitched);
  };

  const clearHover = () => {
    lastHoverProbeKey = '';
    if (!hoverPair) return;
    hoverPair = null;
    applyEffectivePair(host.getModel());
  };

  const syncFromMouseMove = (event: BracketHighlightMouseEventLike | null | undefined) => {
    const model = host.getModel();
    ensureModelCacheCurrent(model);
    if (!model) {
      clearHover();
      return;
    }
    const location = resolveHoveredBracketLocation(model, event);
    if (!location) {
      clearHover();
      return;
    }
    if (isModelTooLarge(model)) {
      clearHover();
      return;
    }
    const versionId = model.getVersionId?.() ?? 0;
    const probeKey = `${versionId}:${location.lineNumber}:${location.column}`;
    if (probeKey === lastHoverProbeKey) return;
    lastHoverProbeKey = probeKey;

    const bracketOffset = model.getOffsetAt({ lineNumber: location.lineNumber, column: location.column });
    const nextHoverPair = findSqlBracketPairAtOffset(model.getValue(), bracketOffset, { dialect: getDialect() });
    if (!isSamePair(hoverPair, nextHoverPair)) {
      hoverPair = nextHoverPair;
      applyEffectivePair(model);
    }
  };

  const syncFromContentChange = (event?: BracketHighlightContentChangeEventLike | null) => {
    lastHoverProbeKey = '';
    const hadActiveHighlight = Boolean(hoverPair || caretPair || decorationIds.length > 0);
    hoverPair = null;
    // Skip full-document reads during ordinary non-bracket typing when no bracket highlight is active.
    if (!hadActiveHighlight && !hasBracketInContentChange(event)) {
      return;
    }
    syncFromCursor(true);
  };

  const syncFromModelChange = () => {
    lastModel = null;
    hoverPair = null;
    activeRenderedKey = '';
    lastHoverProbeKey = '';
    syncFromCursor(true);
  };

  const dispose = () => {
    caretPair = null;
    hoverPair = null;
    lastModel = null;
    activeRenderedKey = '';
    lastHoverProbeKey = '';
    if (lastInBracketScope) {
      lastInBracketScope = false;
      host.setInBracketScopeContext?.(false);
    }
    if (decorationIds.length > 0) {
      decorationIds = host.deltaDecorations(decorationIds, []);
    }
  };

  return {
    syncFromCursor,
    syncFromMouseMove,
    clearHover,
    syncFromContentChange,
    syncFromModelChange,
    dispose,
  };
};

export const bindQueryEditorBracketHighlight = (
  editor: Parameters<OnMount>[0],
  monaco: Parameters<OnMount>[1],
  getDialect: () => string,
): (() => void) => {
  const inBracketScopeContextKey = typeof editor.createContextKey === 'function'
    ? editor.createContextKey<boolean>(GONAVI_EDITOR_IN_BRACKET_SCOPE_CONTEXT_KEY, false)
    : null;
  const host: BracketHighlightHost = {
    getModel: () => editor.getModel?.() ?? null,
    getPosition: () => editor.getPosition?.() ?? null,
    getSelection: () => editor.getSelection?.() ?? null,
    deltaDecorations: (oldIds, next) => (
      typeof editor.deltaDecorations === 'function'
        ? editor.deltaDecorations(oldIds, next as Parameters<typeof editor.deltaDecorations>[1])
        : []
    ),
    createRange: (startLineNumber, startColumn, endLineNumber, endColumn) => (
      typeof monaco?.Range === 'function'
        ? new monaco.Range(startLineNumber, startColumn, endLineNumber, endColumn)
        : { startLineNumber, startColumn, endLineNumber, endColumn }
    ),
    setInBracketScopeContext: (inScope) => {
      inBracketScopeContextKey?.set(inScope);
    },
  };

  const controller = createQueryEditorBracketHighlightController(host, getDialect);
  const cursorListener = editor.onDidChangeCursorSelection
    ? editor.onDidChangeCursorSelection(() => controller.syncFromCursor())
    : editor.onDidChangeCursorPosition?.(() => controller.syncFromCursor());
  const disposables = [
    cursorListener,
    editor.onDidChangeModel?.(() => controller.syncFromModelChange()),
    editor.onDidChangeModelContent?.((event: BracketHighlightContentChangeEventLike) => (
      controller.syncFromContentChange(event)
    )),
    editor.onMouseMove?.((event: BracketHighlightMouseEventLike) => controller.syncFromMouseMove(event)),
    editor.onMouseLeave?.(() => controller.clearHover()),
  ];

  controller.syncFromCursor();

  return () => {
    for (const disposable of disposables) {
      disposable?.dispose?.();
    }
    controller.dispose();
  };
};
