// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Select } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  installImePointerGuard,
  isTextEntryElement,
  shouldBlurBeforePointerDown,
} from './imePointerGuard';

const createPointerDownEvent = (button = 0): Event => {
  if (typeof PointerEvent === 'function') {
    return new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button });
  }
  return new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button });
};

const createMouseDownEvent = (button = 0): MouseEvent => (
  new MouseEvent('mousedown', { bubbles: true, cancelable: true, button })
);

describe('shouldBlurBeforePointerDown', () => {
  it('blurs a focused input before clicking a button', () => {
    expect(shouldBlurBeforePointerDown({
      button: 0,
      targetIsTextEntry: false,
      activeIsTextEntry: true,
      activeContainsTarget: false,
    })).toBe(true);
  });

  it('keeps focus for non-primary buttons and text targets', () => {
    expect(shouldBlurBeforePointerDown({
      button: 2,
      targetIsTextEntry: false,
      activeIsTextEntry: true,
      activeContainsTarget: false,
    })).toBe(false);
    expect(shouldBlurBeforePointerDown({
      button: 0,
      targetIsTextEntry: true,
      activeIsTextEntry: true,
      activeContainsTarget: false,
    })).toBe(false);
  });

  it('keeps focus when there is no text entry active', () => {
    expect(shouldBlurBeforePointerDown({
      button: 0,
      targetIsTextEntry: false,
      activeIsTextEntry: false,
      activeContainsTarget: false,
    })).toBe(false);
    expect(shouldBlurBeforePointerDown({
      button: 0,
      targetIsTextEntry: false,
      activeIsTextEntry: true,
      activeContainsTarget: true,
    })).toBe(false);
  });
});

describe('isTextEntryElement', () => {
  it('treats readOnly and disabled inputs/textareas as non-text-entry', () => {
    const searchReadOnly = document.createElement('input');
    searchReadOnly.type = 'search';
    searchReadOnly.readOnly = true;
    expect(isTextEntryElement(searchReadOnly)).toBe(false);

    const disabledInput = document.createElement('input');
    disabledInput.type = 'text';
    disabledInput.disabled = true;
    expect(isTextEntryElement(disabledInput)).toBe(false);

    const readOnlyTextarea = document.createElement('textarea');
    readOnlyTextarea.readOnly = true;
    expect(isTextEntryElement(readOnlyTextarea)).toBe(false);

    const editableInput = document.createElement('input');
    editableInput.type = 'text';
    expect(isTextEntryElement(editableInput)).toBe(true);
  });
});

describe('installImePointerGuard with Ant Design Select', () => {
  let container: HTMLDivElement;
  let root: Root;
  let cleanupGuard: (() => void) | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    cleanupGuard?.();
    cleanupGuard = null;
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const renderSelect = (props: Partial<React.ComponentProps<typeof Select>> = {}) => {
    const onOpenChange = vi.fn();
    act(() => {
      root.render(
        React.createElement(Select, {
          value: '100',
          options: [
            { value: '100', label: '100 rows' },
            { value: '200', label: '200 rows' },
          ],
          onOpenChange,
          ...props,
        }),
      );
    });
    return { onOpenChange };
  };

  it('keeps non-searchable Select dropdown open when clicked while already focused', () => {
    cleanupGuard = installImePointerGuard();
    const { onOpenChange } = renderSelect();

    const searchInput = container.querySelector<HTMLInputElement>('.ant-select-selection-search-input');
    const selectionItem = container.querySelector<HTMLElement>('.ant-select-selection-item');
    expect(searchInput).not.toBeNull();
    expect(selectionItem).not.toBeNull();

    act(() => {
      searchInput!.focus();
    });
    expect(document.activeElement).toBe(searchInput);

    act(() => {
      selectionItem!.dispatchEvent(createPointerDownEvent(0));
      selectionItem!.dispatchEvent(createMouseDownEvent(0));
      vi.advanceTimersByTime(50);
    });

    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(container.querySelector('.ant-select')?.classList.contains('ant-select-open')).toBe(true);
  });

  it('keeps searchable Select dropdown open when selector is clicked while focused', () => {
    cleanupGuard = installImePointerGuard();
    const { onOpenChange } = renderSelect({ showSearch: true });

    const searchInput = container.querySelector<HTMLInputElement>('.ant-select-selection-search-input');
    const selector = container.querySelector<HTMLElement>('.ant-select-selector');
    expect(searchInput).not.toBeNull();
    expect(selector).not.toBeNull();

    act(() => {
      searchInput!.focus();
    });
    expect(document.activeElement).toBe(searchInput);

    act(() => {
      selector!.dispatchEvent(createPointerDownEvent(0));
      selector!.dispatchEvent(createMouseDownEvent(0));
      vi.advanceTimersByTime(50);
    });

    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(container.querySelector('.ant-select')?.classList.contains('ant-select-open')).toBe(true);
  });

  it('does not blur active inputs when clicking inside .ant-select-dropdown', () => {
    cleanupGuard = installImePointerGuard();
    const customInput = document.createElement('input');
    customInput.type = 'text';
    const dropdown = document.createElement('div');
    dropdown.className = 'ant-select-dropdown';
    const optionBtn = document.createElement('button');
    optionBtn.type = 'button';
    dropdown.appendChild(customInput);
    dropdown.appendChild(optionBtn);
    container.appendChild(dropdown);

    customInput.focus();
    expect(document.activeElement).toBe(customInput);

    optionBtn.dispatchEvent(createPointerDownEvent(0));
    expect(document.activeElement).toBe(customInput);

    const searchableSelect = document.createElement('div');
    searchableSelect.className = 'ant-select';
    const selectInput = document.createElement('input');
    selectInput.type = 'search';
    searchableSelect.appendChild(selectInput);
    container.appendChild(searchableSelect);

    selectInput.focus();
    expect(document.activeElement).toBe(selectInput);

    optionBtn.dispatchEvent(createPointerDownEvent(0));
    expect(document.activeElement).toBe(selectInput);
  });

  it('still blurs an ordinary focused input before clicking an unrelated button', () => {
    cleanupGuard = installImePointerGuard();
    const input = document.createElement('input');
    input.type = 'text';
    const button = document.createElement('button');
    button.type = 'button';
    container.appendChild(input);
    container.appendChild(button);

    input.focus();
    expect(document.activeElement).toBe(input);

    button.dispatchEvent(createPointerDownEvent(0));
    expect(document.activeElement).not.toBe(input);
  });
});
