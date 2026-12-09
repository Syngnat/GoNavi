/** @vitest-environment jsdom */

import React, { act, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useStore } from '../../../store';
import type { ShortcutPlatform } from '../../../utils/shortcuts';
import { useTableOverviewShortcuts } from './useTableOverviewShortcuts';

const renderOverviewShortcuts = ({
  tabId = 'overview-1',
  selectedNames = ['users'],
  platform = 'windows',
  loading = false,
  contextMenuTableName,
}: {
  tabId?: string;
  selectedNames?: string[];
  platform?: ShortcutPlatform;
  loading?: boolean;
  contextMenuTableName?: string;
} = {}) => {
  const onOpenDesign = vi.fn();
  const onCloseContextMenu = vi.fn();

  const Probe = () => {
    const rootRef = useRef<HTMLDivElement | null>(null);
    useTableOverviewShortcuts({
      rootRef,
      tabId,
      selectedNames,
      activeShortcutPlatform: platform,
      loading,
      contextMenuTableName,
      onCloseContextMenu,
      onOpenDesign,
    });
    return <div ref={rootRef} data-testid="overview-root" />;
  };

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<Probe />));

  return {
    container,
    onOpenDesign,
    onCloseContextMenu,
    cleanup: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
};

describe('useTableOverviewShortcuts', () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

  afterEach(() => {
    document.body.innerHTML = '';
    useStore.setState({ activeTabId: null });
  });

  it.each([
    ['windows', { ctrlKey: true }],
    ['mac', { metaKey: true }],
  ] as const)('opens table designer on %s for a single selected overview table', (platform, modifiers) => {
    useStore.setState({ activeTabId: 'overview-1' });
    const { onOpenDesign, cleanup } = renderOverviewShortcuts({ platform });

    const event = new KeyboardEvent('keydown', {
      key: 'd',
      code: 'KeyD',
      bubbles: true,
      cancelable: true,
      ...modifiers,
    });
    document.body.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(onOpenDesign).toHaveBeenCalledWith('users');
    cleanup();
  });

  it('closes the overview table context menu and opens designer on Ctrl+D', () => {
    useStore.setState({ activeTabId: 'overview-1' });
    const { onOpenDesign, onCloseContextMenu, cleanup } = renderOverviewShortcuts({
      selectedNames: [],
      contextMenuTableName: 'orders',
    });

    const event = new KeyboardEvent('keydown', {
      key: 'd',
      code: 'KeyD',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    document.body.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(onCloseContextMenu).toHaveBeenCalledTimes(1);
    expect(onOpenDesign).toHaveBeenCalledWith('orders');
    cleanup();
  });

  it('ignores Ctrl+D when tab is inactive, multiple tables are selected, or focus is in an input', () => {
    useStore.setState({ activeTabId: 'other-tab' });
    const inactive = renderOverviewShortcuts({ tabId: 'overview-1' });
    const inactiveEvent = new KeyboardEvent('keydown', {
      key: 'd',
      code: 'KeyD',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    document.body.dispatchEvent(inactiveEvent);
    expect(inactiveEvent.defaultPrevented).toBe(false);
    expect(inactive.onOpenDesign).not.toHaveBeenCalled();
    inactive.cleanup();

    useStore.setState({ activeTabId: 'overview-1' });
    const multi = renderOverviewShortcuts({ selectedNames: ['users', 'orders'] });
    const multiEvent = new KeyboardEvent('keydown', {
      key: 'd',
      code: 'KeyD',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    document.body.dispatchEvent(multiEvent);
    expect(multiEvent.defaultPrevented).toBe(false);
    expect(multi.onOpenDesign).not.toHaveBeenCalled();
    multi.cleanup();

    const active = renderOverviewShortcuts({ selectedNames: ['users'] });
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    const inputEvent = new KeyboardEvent('keydown', {
      key: 'd',
      code: 'KeyD',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(inputEvent);
    expect(inputEvent.defaultPrevented).toBe(false);
    expect(active.onOpenDesign).not.toHaveBeenCalled();
    active.cleanup();
  });
});
