// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Select } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  installPointerClickFallback,
  shouldFallbackClick,
} from './pointerClickFallback';

const createPointerEvent = (
  type: 'pointerdown' | 'pointerup' | 'pointercancel',
  init: { button?: number; clientX?: number; clientY?: number; pointerId?: number } = {},
): Event => {
  const options = {
    bubbles: true,
    cancelable: true,
    button: init.button ?? 0,
    clientX: init.clientX ?? 10,
    clientY: init.clientY ?? 10,
  };
  if (typeof PointerEvent === 'function') {
    return new PointerEvent(type, { ...options, pointerId: init.pointerId ?? 1 });
  }
  const event = new MouseEvent(type, options);
  if (typeof init.pointerId === 'number') {
    Object.defineProperty(event, 'pointerId', { value: init.pointerId });
  }
  return event;
};

const createMouseEvent = (
  type: 'mousedown' | 'mouseup' | 'click',
  init: { button?: number; clientX?: number; clientY?: number; detail?: number } = {},
): MouseEvent => new MouseEvent(type, {
  bubbles: true,
  cancelable: true,
  button: init.button ?? 0,
  clientX: init.clientX ?? 10,
  clientY: init.clientY ?? 10,
  detail: init.detail ?? 1,
});

describe('shouldFallbackClick', () => {
  it('falls back for an enabled button on primary pointerup', () => {
    expect(shouldFallbackClick({
      button: 0,
      targetIsClickable: true,
      targetDisabled: false,
      targetInEditor: false,
    })).toBe(true);
  });

  it('skips disabled targets, editor internals and non-primary buttons', () => {
    const base = {
      button: 0,
      targetIsClickable: true,
      targetDisabled: false,
      targetInEditor: false,
    };
    expect(shouldFallbackClick({ ...base, targetDisabled: true })).toBe(false);
    expect(shouldFallbackClick({ ...base, targetInEditor: true })).toBe(false);
    expect(shouldFallbackClick({ ...base, button: 2 })).toBe(false);
  });
});

describe('installPointerClickFallback with Select and popup menu items', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;
  let cleanupFallback: (() => void) | null = null;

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
  });

  afterEach(() => {
    cleanupFallback?.();
    cleanupFallback = null;
    if (root) {
      act(() => {
        root?.unmount();
      });
      root = null;
    }
    document.body.innerHTML = '';
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('dispatches fallback click when macOS 27.2 drops native click on an Ant Design Select option', async () => {
    cleanupFallback = installPointerClickFallback();
    const onChange = vi.fn();
    root = createRoot(container);

    await act(async () => {
      root?.render(
        React.createElement(Select, {
          open: true,
          value: '100',
          onChange,
          options: [
            { value: '100', label: '100 rows / page' },
            { value: '200', label: '200 rows / page' },
          ],
        }),
      );
      await Promise.resolve();
      vi.advanceTimersByTime(100);
      await Promise.resolve();
    });

    const options = Array.from(document.querySelectorAll<HTMLElement>('.ant-select-item-option'));
    const targetOption = options.find((el) => el.textContent?.includes('200'));
    expect(targetOption).toBeTruthy();
    const contentNode = targetOption!.querySelector<HTMLElement>('.ant-select-item-option-content') ?? targetOption!;

    // Simulate macOS 27.2 WKWebView dropping click after OptionList.onListMouseDown preventDefault.
    await act(async () => {
      contentNode.dispatchEvent(createPointerEvent('pointerdown', { clientX: 50, clientY: 80 }));
      const md = createMouseEvent('mousedown', { clientX: 50, clientY: 80 });
      contentNode.dispatchEvent(md);
      contentNode.dispatchEvent(createPointerEvent('pointerup', { clientX: 50, clientY: 80 }));
      contentNode.dispatchEvent(createMouseEvent('mouseup', { clientX: 50, clientY: 80 }));
      vi.advanceTimersByTime(40);
      await Promise.resolve();
    });

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('200', expect.anything());

    // A late native click arriving within the 500ms suppression window must be swallowed.
    await act(async () => {
      vi.advanceTimersByTime(100);
      contentNode.dispatchEvent(createMouseEvent('click', { clientX: 50, clientY: 80 }));
      await Promise.resolve();
    });
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('does not double-fire when native click already arrives on a Select option', async () => {
    cleanupFallback = installPointerClickFallback();
    const onChange = vi.fn();
    root = createRoot(container);

    await act(async () => {
      root?.render(
        React.createElement(Select, {
          open: true,
          value: '100',
          onChange,
          options: [
            { value: '100', label: '100 rows / page' },
            { value: '200', label: '200 rows / page' },
          ],
        }),
      );
      await Promise.resolve();
      vi.advanceTimersByTime(100);
      await Promise.resolve();
    });

    const options = Array.from(document.querySelectorAll<HTMLElement>('.ant-select-item-option'));
    const targetOption = options.find((el) => el.textContent?.includes('200'))!;

    await act(async () => {
      targetOption.dispatchEvent(createPointerEvent('pointerdown', { clientX: 50, clientY: 80 }));
      targetOption.dispatchEvent(createMouseEvent('mousedown', { clientX: 50, clientY: 80 }));
      targetOption.dispatchEvent(createPointerEvent('pointerup', { clientX: 50, clientY: 80 }));
      targetOption.dispatchEvent(createMouseEvent('click', { clientX: 50, clientY: 80 }));
      vi.advanceTimersByTime(40);
      await Promise.resolve();
    });

    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('does not swallow rapid second mouse clicks or keyboard clicks within 500ms after a fallback click', () => {
    cleanupFallback = installPointerClickFallback();
    const clicks: string[] = [];
    const btn = document.createElement('button');
    btn.addEventListener('click', (event) => {
      const isSynth = Boolean((event as MouseEvent & { __gnSynthetic?: boolean }).__gnSynthetic);
      clicks.push(isSynth ? 'synthetic' : 'native');
    });
    container.appendChild(btn);

    // 1. First click dropped -> fallback fires synthetic click.
    btn.dispatchEvent(createPointerEvent('pointerdown', { clientX: 30, clientY: 30 }));
    btn.dispatchEvent(createPointerEvent('pointerup', { clientX: 30, clientY: 30 }));
    vi.advanceTimersByTime(40);
    expect(clicks).toEqual(['synthetic']);

    // 2. Keyboard activation (detail=0, clientX=0, clientY=0) 100ms later must NOT be swallowed.
    vi.advanceTimersByTime(100);
    btn.dispatchEvent(createMouseEvent('click', { detail: 0, clientX: 0, clientY: 0 }));
    expect(clicks).toEqual(['synthetic', 'native']);

    // 3. Rapid second mouse click (new pointerdown + pointerup + native click) within 500ms must run natively without 30ms fallback.
    vi.advanceTimersByTime(50);
    btn.dispatchEvent(createPointerEvent('pointerdown', { clientX: 30, clientY: 30 }));
    btn.dispatchEvent(createPointerEvent('pointerup', { clientX: 30, clientY: 30 }));
    btn.dispatchEvent(createMouseEvent('click', { detail: 1, clientX: 30, clientY: 30 }));
    vi.advanceTimersByTime(40);
    expect(clicks).toEqual(['synthetic', 'native', 'native']);
  });

  it('falls back for dropdown menu items, skips disabled/hidden/leaving options and resets on pointercancel', () => {
    cleanupFallback = installPointerClickFallback();
    const menuClick = vi.fn();
    const disabledClick = vi.fn();
    const hiddenClick = vi.fn();
    const leavingClick = vi.fn();
    const dragClick = vi.fn();

    const menuItem = document.createElement('li');
    menuItem.className = 'ant-dropdown-menu-item';
    menuItem.addEventListener('click', menuClick);

    const disabledOption = document.createElement('div');
    disabledOption.className = 'ant-select-item ant-select-item-option ant-select-item-option-disabled';
    disabledOption.addEventListener('click', disabledClick);

    const hiddenDropdown = document.createElement('div');
    hiddenDropdown.className = 'ant-select-dropdown ant-select-dropdown-hidden';
    const hiddenOption = document.createElement('div');
    hiddenOption.className = 'ant-select-item ant-select-item-option';
    hiddenOption.addEventListener('click', hiddenClick);
    hiddenDropdown.appendChild(hiddenOption);

    const leavingDropdown = document.createElement('div');
    leavingDropdown.className = 'ant-select-dropdown ant-slide-up-leave';
    const leavingOption = document.createElement('div');
    leavingOption.className = 'ant-select-item ant-select-item-option';
    leavingOption.addEventListener('click', leavingClick);
    leavingDropdown.appendChild(leavingOption);

    const dragOption = document.createElement('div');
    dragOption.className = 'ant-select-item ant-select-item-option';
    dragOption.addEventListener('click', dragClick);

    container.append(menuItem, disabledOption, hiddenDropdown, leavingDropdown, dragOption);

    // 1. Enabled dropdown menu item receives fallback click.
    menuItem.dispatchEvent(createPointerEvent('pointerdown', { clientX: 20, clientY: 20 }));
    menuItem.dispatchEvent(createPointerEvent('pointerup', { clientX: 22, clientY: 21 }));
    vi.advanceTimersByTime(40);
    expect(menuClick).toHaveBeenCalledTimes(1);

    // 2. Disabled select option does not receive fallback click.
    disabledOption.dispatchEvent(createPointerEvent('pointerdown', { clientX: 20, clientY: 20 }));
    disabledOption.dispatchEvent(createPointerEvent('pointerup', { clientX: 20, clientY: 20 }));
    vi.advanceTimersByTime(40);
    expect(disabledClick).toHaveBeenCalledTimes(0);

    // 3. Option inside a hidden dropdown does not receive fallback click.
    hiddenOption.dispatchEvent(createPointerEvent('pointerdown', { clientX: 20, clientY: 20 }));
    hiddenOption.dispatchEvent(createPointerEvent('pointerup', { clientX: 20, clientY: 20 }));
    vi.advanceTimersByTime(40);
    expect(hiddenClick).toHaveBeenCalledTimes(0);

    // 4. Option inside a leaving dropdown does not receive fallback click.
    leavingOption.dispatchEvent(createPointerEvent('pointerdown', { clientX: 20, clientY: 20 }));
    leavingOption.dispatchEvent(createPointerEvent('pointerup', { clientX: 20, clientY: 20 }));
    vi.advanceTimersByTime(40);
    expect(leavingClick).toHaveBeenCalledTimes(0);

    // 5. Dragging from elsewhere or far away onto an option does not trigger fallback click.
    container.dispatchEvent(createPointerEvent('pointerdown', { clientX: 0, clientY: 0 }));
    dragOption.dispatchEvent(createPointerEvent('pointerup', { clientX: 80, clientY: 80 }));
    vi.advanceTimersByTime(40);
    expect(dragClick).toHaveBeenCalledTimes(0);

    // 6. pointercancel clears stale pointerdown state cleanly.
    container.dispatchEvent(createPointerEvent('pointerdown', { clientX: 0, clientY: 0 }));
    container.dispatchEvent(createPointerEvent('pointercancel', { clientX: 0, clientY: 0 }));
    menuItem.dispatchEvent(createPointerEvent('pointerdown', { clientX: 20, clientY: 20 }));
    menuItem.dispatchEvent(createPointerEvent('pointerup', { clientX: 20, clientY: 20 }));
    vi.advanceTimersByTime(40);
    expect(menuClick).toHaveBeenCalledTimes(2);
  });

  it('resolves Text and non-Element Node targets via parentElement for pointer and late click events', () => {
    cleanupFallback = installPointerClickFallback();
    const optionClick = vi.fn();
    const buttonClick = vi.fn();

    const outsideDiv = document.createElement('div');
    const outsideText = document.createTextNode('Outside label');
    outsideDiv.appendChild(outsideText);

    const option = document.createElement('div');
    option.className = 'ant-select-item ant-select-item-option';
    const optionContent = document.createElement('div');
    optionContent.className = 'ant-select-item-option-content';
    const optionText = document.createTextNode('200 rows / page');
    optionContent.appendChild(optionText);
    option.appendChild(optionContent);
    option.addEventListener('click', optionClick);

    const button = document.createElement('button');
    const buttonText = document.createTextNode('Apply');
    button.appendChild(buttonText);
    button.addEventListener('click', buttonClick);

    container.append(outsideDiv, option, button);

    // 1. pointerdown + pointerup directly on a Text node inside a Select option triggers fallback click,
    //    and a late native click on the same Text node within 500ms is suppressed.
    optionText.dispatchEvent(createPointerEvent('pointerdown', { clientX: 40, clientY: 40 }));
    optionText.dispatchEvent(createPointerEvent('pointerup', { clientX: 40, clientY: 40 }));
    vi.advanceTimersByTime(40);
    expect(optionClick).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(100);
    optionText.dispatchEvent(createMouseEvent('click', { clientX: 40, clientY: 40 }));
    expect(optionClick).toHaveBeenCalledTimes(1);

    // 2. pointerdown on Text node and pointerup on its clickable Element ancestor resolve to the same target.
    buttonText.dispatchEvent(createPointerEvent('pointerdown', { clientX: 60, clientY: 60 }));
    button.dispatchEvent(createPointerEvent('pointerup', { clientX: 61, clientY: 61 }));
    vi.advanceTimersByTime(40);
    expect(buttonClick).toHaveBeenCalledTimes(1);

    // 3. Dragging from a non-clickable Text node onto a button Text node does not trigger fallback click.
    outsideText.dispatchEvent(createPointerEvent('pointerdown', { clientX: 10, clientY: 10 }));
    buttonText.dispatchEvent(createPointerEvent('pointerup', { clientX: 12, clientY: 12 }));
    vi.advanceTimersByTime(40);
    expect(buttonClick).toHaveBeenCalledTimes(1);

    // 4. Non-Element targets without parentElement (document, detached Text node) are ignored safely.
    const detachedText = document.createTextNode('detached');
    expect(() => {
      document.dispatchEvent(createPointerEvent('pointerdown', { clientX: 5, clientY: 5 }));
      document.dispatchEvent(createPointerEvent('pointerup', { clientX: 5, clientY: 5 }));
      detachedText.dispatchEvent(createPointerEvent('pointerdown', { clientX: 5, clientY: 5 }));
      detachedText.dispatchEvent(createPointerEvent('pointerup', { clientX: 5, clientY: 5 }));
      vi.advanceTimersByTime(40);
    }).not.toThrow();

    // 5. Cleanup cancels any pending fallback click before FALLBACK_DELAY_MS elapses.
    const timersBefore = vi.getTimerCount();
    buttonText.dispatchEvent(createPointerEvent('pointerdown', { clientX: 60, clientY: 60 }));
    buttonText.dispatchEvent(createPointerEvent('pointerup', { clientX: 60, clientY: 60 }));
    expect(vi.getTimerCount()).toBe(timersBefore + 1);
    cleanupFallback();
    cleanupFallback = null;
    expect(vi.getTimerCount()).toBe(timersBefore);
    vi.advanceTimersByTime(40);
    expect(buttonClick).toHaveBeenCalledTimes(1);
  });

  it('rejects orphan, cancelled, secondary-interrupted, mismatched-pointerId, disabled tree/aria-disabled clicks, and resolves ShadowRoot text nodes', () => {
    cleanupFallback = installPointerClickFallback();
    const buttonClick = vi.fn();
    const disabledTreeClick = vi.fn();
    const ariaDisabledChildClick = vi.fn();
    const shadowHostClick = vi.fn();

    const outsideDiv = document.createElement('div');
    const button = document.createElement('button');
    button.addEventListener('click', buttonClick);

    const disabledTreeNode = document.createElement('div');
    disabledTreeNode.className = 'ant-select-tree-treenode ant-select-tree-treenode-disabled';
    const disabledTreeContent = document.createElement('span');
    disabledTreeContent.className = 'ant-select-tree-node-content-wrapper';
    disabledTreeContent.addEventListener('click', disabledTreeClick);
    disabledTreeNode.appendChild(disabledTreeContent);

    const ariaDisabledWrapper = document.createElement('div');
    ariaDisabledWrapper.setAttribute('aria-disabled', 'true');
    const ariaDisabledLink = document.createElement('a');
    ariaDisabledLink.href = '#noop';
    ariaDisabledLink.addEventListener('click', ariaDisabledChildClick);
    ariaDisabledWrapper.appendChild(ariaDisabledLink);

    const shadowHost = document.createElement('div');
    shadowHost.setAttribute('role', 'button');
    shadowHost.addEventListener('click', shadowHostClick);
    const shadowRoot = shadowHost.attachShadow({ mode: 'open' });
    const shadowText = document.createTextNode('Shadow action');
    shadowRoot.appendChild(shadowText);

    container.append(outsideDiv, button, disabledTreeNode, ariaDisabledWrapper, shadowHost);

    // 1. Orphan pointerup (e.g. dragged in from outside window) does not fire fallback click.
    button.dispatchEvent(createPointerEvent('pointerup', { clientX: 20, clientY: 20, pointerId: 1 }));
    vi.advanceTimersByTime(40);
    expect(buttonClick).toHaveBeenCalledTimes(0);

    // 2. Cancelled gesture (pointerdown -> pointercancel -> pointerup) does not fire fallback click.
    button.dispatchEvent(createPointerEvent('pointerdown', { clientX: 20, clientY: 20, pointerId: 1 }));
    button.dispatchEvent(createPointerEvent('pointercancel', { clientX: 20, clientY: 20, pointerId: 1 }));
    button.dispatchEvent(createPointerEvent('pointerup', { clientX: 20, clientY: 20, pointerId: 1 }));
    vi.advanceTimersByTime(40);
    expect(buttonClick).toHaveBeenCalledTimes(0);

    // 3. Secondary-button press during an outside primary drag does not bypass target matching.
    outsideDiv.dispatchEvent(createPointerEvent('pointerdown', { button: 0, clientX: 20, clientY: 20, pointerId: 1 }));
    outsideDiv.dispatchEvent(createPointerEvent('pointerdown', { button: 2, clientX: 20, clientY: 20, pointerId: 1 }));
    button.dispatchEvent(createPointerEvent('pointerup', { button: 0, clientX: 20, clientY: 20, pointerId: 1 }));
    vi.advanceTimersByTime(40);
    expect(buttonClick).toHaveBeenCalledTimes(0);

    // 4. Mismatched pointerId does not trigger or cancel the primary pointer gesture.
    button.dispatchEvent(createPointerEvent('pointerdown', { clientX: 20, clientY: 20, pointerId: 1 }));
    button.dispatchEvent(createPointerEvent('pointercancel', { clientX: 20, clientY: 20, pointerId: 2 }));
    button.dispatchEvent(createPointerEvent('pointerup', { clientX: 20, clientY: 20, pointerId: 2 }));
    vi.advanceTimersByTime(40);
    expect(buttonClick).toHaveBeenCalledTimes(0);
    button.dispatchEvent(createPointerEvent('pointerup', { clientX: 20, clientY: 20, pointerId: 1 }));
    vi.advanceTimersByTime(40);
    expect(buttonClick).toHaveBeenCalledTimes(1);

    // 5. Disabled TreeSelect node and clickable descendant inside aria-disabled ancestor are skipped.
    disabledTreeContent.dispatchEvent(createPointerEvent('pointerdown', { clientX: 30, clientY: 30, pointerId: 3 }));
    disabledTreeContent.dispatchEvent(createPointerEvent('pointerup', { clientX: 30, clientY: 30, pointerId: 3 }));
    ariaDisabledLink.dispatchEvent(createPointerEvent('pointerdown', { clientX: 30, clientY: 30, pointerId: 4 }));
    ariaDisabledLink.dispatchEvent(createPointerEvent('pointerup', { clientX: 30, clientY: 30, pointerId: 4 }));
    vi.advanceTimersByTime(40);
    expect(disabledTreeClick).toHaveBeenCalledTimes(0);
    expect(ariaDisabledChildClick).toHaveBeenCalledTimes(0);

    // 6. Direct Text child of a ShadowRoot resolves to its clickable host element.
    const shadowDown = createPointerEvent('pointerdown', { clientX: 40, clientY: 40, pointerId: 5 });
    const shadowUp = createPointerEvent('pointerup', { clientX: 40, clientY: 40, pointerId: 5 });
    Object.defineProperty(shadowDown, 'target', { value: shadowText });
    Object.defineProperty(shadowUp, 'target', { value: shadowText });
    document.dispatchEvent(shadowDown);
    document.dispatchEvent(shadowUp);
    vi.advanceTimersByTime(40);
    expect(shadowHostClick).toHaveBeenCalledTimes(1);
  });
});
