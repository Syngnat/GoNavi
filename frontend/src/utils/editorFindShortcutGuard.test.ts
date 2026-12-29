/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EDITOR_FIND_MODAL_ATTR,
  EDITOR_FIND_SCOPE_ATTR,
  isEditorFindShortcutEvent,
  openMonacoEditorFind,
  shouldYieldFocusSidebarSearchToEditorFind,
} from './editorFindShortcutGuard';

const makeKeyEvent = (overrides: Partial<KeyboardEvent> = {}) => ({
  key: 'f',
  code: 'KeyF',
  metaKey: true,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  target: document.body,
  ...overrides,
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('editorFindShortcutGuard', () => {
  it('matches Cmd/Ctrl+F without Alt or Shift', () => {
    expect(isEditorFindShortcutEvent(makeKeyEvent({ metaKey: true, ctrlKey: false }))).toBe(true);
    expect(isEditorFindShortcutEvent(makeKeyEvent({ metaKey: false, ctrlKey: true }))).toBe(true);
    expect(isEditorFindShortcutEvent(makeKeyEvent({ key: 'k', code: 'KeyK' }))).toBe(false);
    expect(isEditorFindShortcutEvent(makeKeyEvent({ shiftKey: true }))).toBe(false);
    expect(isEditorFindShortcutEvent(makeKeyEvent({ altKey: true }))).toBe(false);
  });

  it('yields focusSidebarSearch on Cmd/Ctrl+F when focused inside Monaco or Redis inspector scope', () => {
    const monaco = document.createElement('div');
    monaco.className = 'monaco-editor';
    const inputArea = document.createElement('textarea');
    monaco.appendChild(inputArea);
    document.body.appendChild(monaco);

    expect(shouldYieldFocusSidebarSearchToEditorFind(makeKeyEvent({ target: inputArea }), document)).toBe(true);
    expect(shouldYieldFocusSidebarSearchToEditorFind(makeKeyEvent({ key: 'k', code: 'KeyK', target: inputArea }), document)).toBe(false);

    const inspector = document.createElement('div');
    inspector.setAttribute(EDITOR_FIND_SCOPE_ATTR, 'true');
    const child = document.createElement('div');
    inspector.appendChild(child);
    document.body.appendChild(inspector);

    expect(shouldYieldFocusSidebarSearchToEditorFind(makeKeyEvent({ target: child }), document)).toBe(true);
  });

  it('yields focusSidebarSearch on Cmd/Ctrl+F whenever an editor find modal is open', () => {
    const modalBody = document.createElement('div');
    modalBody.setAttribute(EDITOR_FIND_MODAL_ATTR, 'true');
    document.body.appendChild(modalBody);

    expect(shouldYieldFocusSidebarSearchToEditorFind(makeKeyEvent({ target: document.body }), document)).toBe(true);
  });

  it('does not yield when Cmd/Ctrl+F is pressed inside a regular filter input or outside editor scope', () => {
    const sidebar = document.createElement('div');
    document.body.appendChild(sidebar);
    expect(shouldYieldFocusSidebarSearchToEditorFind(makeKeyEvent({ target: sidebar }), document)).toBe(false);

    const scope = document.createElement('div');
    scope.setAttribute(EDITOR_FIND_SCOPE_ATTR, 'true');
    const filterInput = document.createElement('input');
    scope.appendChild(filterInput);
    document.body.appendChild(scope);
    expect(shouldYieldFocusSidebarSearchToEditorFind(makeKeyEvent({ target: filterInput }), document)).toBe(false);
  });

  it('focuses Monaco and triggers actions.find via action.run or trigger fallback', () => {
    const run = vi.fn();
    const focus = vi.fn();
    expect(openMonacoEditorFind({ focus, getAction: () => ({ run }) })).toBe(true);
    expect(focus).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledTimes(1);

    const trigger = vi.fn();
    expect(openMonacoEditorFind({ focus, trigger })).toBe(true);
    expect(trigger).toHaveBeenCalledWith('gonavi-find', 'actions.find', null);
  });
});
