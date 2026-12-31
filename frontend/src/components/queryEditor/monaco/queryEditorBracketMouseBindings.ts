import type { OnMount } from '../../MonacoEditor';
import {
  findSqlBracketPairAtOffset,
  normalizeSelectionRange,
  resolveClickedBracketColumn,
  resolveNextBracketSelectionRange,
  type TextRangeLike,
} from './queryEditorBracketSelection';

const MONACO_MOUSE_TARGET_CONTENT_TEXT = 6;
const SUPPRESS_DBLCLICK_WINDOW_MS = 160;

export interface BracketMouseBindingHost {
  getModel: () => {
    getValue: () => string;
    getLineContent: (lineNumber: number) => string;
    getOffsetAt: (position: { lineNumber: number; column: number }) => number;
    getPositionAt: (offset: number) => { lineNumber: number; column: number };
  } | null;
  getSelection: () => TextRangeLike | null;
  getTargetAtClientPoint: (clientX: number, clientY: number) => {
    type?: number;
    position?: { lineNumber: number; column: number } | null;
    range?: TextRangeLike | null;
  } | null;
  setSelection: (range: TextRangeLike) => void;
  focus: () => void;
}

const isPlainPrimaryMouseEvent = (event: MouseEvent): boolean => (
  event.button === 0 && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey
);

const selectMatchedBracketAtPoint = (
  host: BracketMouseBindingHost,
  clientX: number,
  clientY: number,
  preClickSelection: TextRangeLike | null,
  dialect: string,
): boolean => {
  const model = host.getModel();
  if (!model) return false;
  const target = host.getTargetAtClientPoint(clientX, clientY);
  if (!target || target.type !== MONACO_MOUSE_TARGET_CONTENT_TEXT) return false;

  const lineNumber = target.range?.startLineNumber ?? target.position?.lineNumber ?? 0;
  if (lineNumber < 1) return false;

  const lineContent = model.getLineContent(lineNumber);
  const bracketColumn = resolveClickedBracketColumn(lineContent, target.range, target.position);
  if (bracketColumn === null) return false;

  const text = model.getValue();
  const bracketOffset = model.getOffsetAt({ lineNumber, column: bracketColumn });
  const pair = findSqlBracketPairAtOffset(text, bracketOffset, { dialect });
  if (!pair) return false;

  const innerStart = model.getPositionAt(pair.innerStartOffset);
  const innerEnd = model.getPositionAt(pair.innerEndOffset);
  const outerStart = model.getPositionAt(pair.outerStartOffset);
  const outerEnd = model.getPositionAt(pair.outerEndOffset);

  const innerRange: TextRangeLike = {
    startLineNumber: innerStart.lineNumber,
    startColumn: innerStart.column,
    endLineNumber: innerEnd.lineNumber,
    endColumn: innerEnd.column,
  };
  const outerRange: TextRangeLike = {
    startLineNumber: outerStart.lineNumber,
    startColumn: outerStart.column,
    endLineNumber: outerEnd.lineNumber,
    endColumn: outerEnd.column,
  };

  const nextRange = resolveNextBracketSelectionRange(innerRange, outerRange, preClickSelection);
  host.setSelection(nextRange);
  host.focus();
  return true;
};

/**
 * Intercepts double-clicks directly on matched brackets `( )`, `[ ]`, `{ }` in Monaco
 * so the first double-click selects inner content and a second double-click on the same
 * bracket expands the selection to include the outer brackets.
 */
export const createQueryEditorBracketMouseHandler = (
  host: BracketMouseBindingHost,
  getDialect: () => string,
) => {
  let preClickSelection: TextRangeLike | null = null;
  let suppressDblClickUntil = 0;

  return (rawEvent: Event) => {
    const event = rawEvent as MouseEvent;
    if (!isPlainPrimaryMouseEvent(event)) return;

    if (event.type === 'dblclick') {
      if (Date.now() <= suppressDblClickUntil) {
        suppressDblClickUntil = 0;
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }

    if (event.detail === 1) {
      preClickSelection = normalizeSelectionRange(host.getSelection());
      return;
    }
    if (event.detail !== 2) return;

    try {
      const handled = selectMatchedBracketAtPoint(
        host,
        event.clientX,
        event.clientY,
        preClickSelection,
        getDialect(),
      );
      if (!handled) return;
      suppressDblClickUntil = Date.now() + SUPPRESS_DBLCLICK_WINDOW_MS;
      event.preventDefault();
      event.stopPropagation();
    } catch {
      // Never block normal editing if bracket selection encounters unexpected editor state.
    }
  };
};

export const bindQueryEditorBracketMouseEvents = (
  editor: Parameters<OnMount>[0],
  monaco: Parameters<OnMount>[1],
  editorDomNode: HTMLElement | null,
  getDialect: () => string,
): (() => void) => {
  if (!editorDomNode) return () => {};

  const host: BracketMouseBindingHost = {
    getModel: () => editor.getModel(),
    getSelection: () => editor.getSelection(),
    getTargetAtClientPoint: (clientX, clientY) => editor.getTargetAtClientPoint(clientX, clientY),
    setSelection: (range) => {
      editor.setSelection(new monaco.Selection(
        range.startLineNumber,
        range.startColumn,
        range.endLineNumber,
        range.endColumn,
      ));
    },
    focus: () => editor.focus(),
  };

  const handleMouseEvent = createQueryEditorBracketMouseHandler(host, getDialect);
  editorDomNode.addEventListener('mousedown', handleMouseEvent, true);
  editorDomNode.addEventListener('dblclick', handleMouseEvent, true);
  return () => {
    editorDomNode.removeEventListener('mousedown', handleMouseEvent, true);
    editorDomNode.removeEventListener('dblclick', handleMouseEvent, true);
  };
};
