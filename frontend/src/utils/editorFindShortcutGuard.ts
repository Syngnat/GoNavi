export const EDITOR_FIND_SCOPE_ATTR = 'data-gonavi-editor-find-scope';
export const EDITOR_FIND_MODAL_ATTR = 'data-gonavi-editor-find-modal';

const EDITOR_FIND_SCOPE_SELECTOR = `.monaco-editor, [${EDITOR_FIND_SCOPE_ATTR}="true"]`;
const EDITOR_FIND_MODAL_SELECTOR = `[${EDITOR_FIND_MODAL_ATTR}="true"]`;

export const isEditorFindShortcutEvent = (
  event: Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>,
): boolean => {
  if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) {
    return false;
  }
  return String(event.key || '').toLowerCase() === 'f' || event.code === 'KeyF';
};

const isElementInSelector = (target: EventTarget | null | undefined, selector: string): boolean => {
  if (!target || typeof target !== 'object') {
    return false;
  }
  const candidate = target as { closest?: (sel: string) => Element | null };
  return typeof candidate.closest === 'function' && Boolean(candidate.closest(selector));
};

export const isNonMonacoInputTarget = (target: EventTarget | null | undefined): boolean => {
  if (!target || typeof target !== 'object') {
    return false;
  }
  const candidate = target as { tagName?: string; isContentEditable?: boolean; closest?: (sel: string) => Element | null };
  if (isElementInSelector(target, '.monaco-editor')) {
    return false;
  }
  const tag = String(candidate.tagName || '').toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || Boolean(candidate.isContentEditable);
};

export const hasOpenEditorFindModal = (doc?: Document | null): boolean => {
  if (!doc || typeof doc.querySelector !== 'function') {
    return false;
  }
  return Boolean(doc.querySelector(EDITOR_FIND_MODAL_SELECTOR));
};

/**
 * Global sidebar/command search may be bound to Cmd/Ctrl+F (customized or legacy).
 * When the user presses Cmd/Ctrl+F inside a Monaco editor, Redis inspector pane,
 * or an open JSON/value editor modal, yield so in-editor Find opens instead of
 * stealing focus to the global Command Search palette.
 */
export const shouldYieldFocusSidebarSearchToEditorFind = (
  event: Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'target'>,
  doc?: Document | null,
): boolean => {
  if (!isEditorFindShortcutEvent(event)) {
    return false;
  }
  if (hasOpenEditorFindModal(doc)) {
    return true;
  }
  if (isNonMonacoInputTarget(event.target)) {
    return false;
  }
  if (isElementInSelector(event.target, EDITOR_FIND_SCOPE_SELECTOR)) {
    return true;
  }
  if (doc && isElementInSelector(doc.activeElement, EDITOR_FIND_SCOPE_SELECTOR)) {
    return true;
  }
  return false;
};

export interface MonacoFindCapableEditor {
  focus?: () => void;
  getAction?: (id: string) => { run?: () => unknown } | null | undefined;
  trigger?: (source: string, handlerId: string, payload?: unknown) => void;
}

export const openMonacoEditorFind = (editor: MonacoFindCapableEditor | null | undefined): boolean => {
  if (!editor) {
    return false;
  }
  editor.focus?.();
  try {
    const findAction = editor.getAction?.('actions.find');
    if (findAction && typeof findAction.run === 'function') {
      void findAction.run();
      return true;
    }
  } catch {
    // Fall back to command trigger below.
  }
  if (typeof editor.trigger === 'function') {
    editor.trigger('gonavi-find', 'actions.find', null);
    return true;
  }
  return false;
};
