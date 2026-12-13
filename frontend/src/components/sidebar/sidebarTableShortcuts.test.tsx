/** @vitest-environment jsdom */

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ShortcutPlatform } from '../../utils/shortcuts';
import { useSidebarV2ContextMenu } from './useSidebarV2ContextMenu';

const tableNode = {
  key: 'table-1',
  type: 'table',
  title: 'users',
  dataRef: {
    id: 'conn-1',
    dbName: 'app_db',
    tableName: 'users',
  },
};

const secondTableNode = {
  key: 'table-2',
  type: 'table',
  title: 'orders',
  dataRef: {
    id: 'conn-1',
    dbName: 'app_db',
    tableName: 'orders',
  },
};

const renderSidebarHook = (
  initialNodes: any[] = [tableNode],
  platform: ShortcutPlatform = 'windows',
) => {
  const selectedNodesRef = { current: initialNodes };
  const handleTableAction = vi.fn();
  const handleMultiTableAction = vi.fn();
  const Probe = () => {
    useSidebarV2ContextMenu({
      connections: [],
      connectionTags: [],
      activeShortcutPlatform: platform,
      flattenConnectionNodes: () => [],
      v2TreeMetrics: {
        databaseTableCounts: new Map(),
        objectGroupCounts: new Map(),
      },
      tableSortPreference: {},
      pinnedSidebarTables: [],
      pinnedSidebarDatabases: [],
      selectedNodesRef,
      getConnectionNodeForAction: vi.fn(),
      buildRuntimeConfig: vi.fn(),
      extractObjectName: (value: string) => value,
      isPostgresSchemaDialect: () => false,
      loadTables: vi.fn(async () => undefined),
      getDatabaseNodeRef: vi.fn(),
      handleExportSchemaSQL: vi.fn(async () => undefined),
      handleDeleteSchema: vi.fn(),
      openRenameSchemaModal: vi.fn(),
      openSchemaVisibilitySettings: vi.fn(),
      supportsConnectionVisibility: () => false,
      resolveMessagePublishTarget: vi.fn(),
      addSqlLog: vi.fn(),
      handleV2TableContextMenuAction: handleTableAction,
      handleV2MultiTableContextMenuAction: handleMultiTableAction,
      handleV2TableGroupContextMenuAction: vi.fn(),
      handleV2DatabaseContextMenuAction: vi.fn(),
      handleV2ConnectionContextMenuAction: vi.fn(),
      handleV2ConnectionGroupContextMenuAction: vi.fn(),
    });
    return null;
  };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<Probe />));
  return {
    selectedNodesRef,
    handleTableAction,
    handleMultiTableAction,
    cleanup: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
};

describe('sidebar table design shortcut (Ctrl+D / Cmd+D)', () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it.each([
    ['windows', { ctrlKey: true }],
    ['mac', { metaKey: true }],
  ] as const)('opens design-table on %s when a single table is selected in the sidebar tree', (platform, modifiers) => {
    const { handleTableAction, cleanup } = renderSidebarHook([tableNode], platform);
    const treePanel = document.createElement('div');
    treePanel.setAttribute('data-sidebar-tree-panel', 'true');
    const row = document.createElement('div');
    row.tabIndex = 0;
    treePanel.appendChild(row);
    document.body.appendChild(treePanel);

    const event = new KeyboardEvent('keydown', {
      key: 'd',
      code: 'KeyD',
      bubbles: true,
      cancelable: true,
      ...modifiers,
    });
    row.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(handleTableAction).toHaveBeenCalledWith(tableNode, 'design-table');
    cleanup();
  });

  it('works after clicking a non-focusable sidebar row and blocks a background window listener', () => {
    const { handleTableAction, cleanup } = renderSidebarHook([tableNode], 'windows');
    const backgroundQueryEditorListener = vi.fn((event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
    });
    window.addEventListener('keydown', backgroundQueryEditorListener, true);

    const treePanel = document.createElement('div');
    treePanel.setAttribute('data-sidebar-tree-panel', 'true');
    const row = document.createElement('div');
    treePanel.appendChild(row);
    document.body.appendChild(treePanel);

    row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    const event = new KeyboardEvent('keydown', {
      key: 'd',
      code: 'KeyD',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    document.body.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(handleTableAction).toHaveBeenCalledWith(tableNode, 'design-table');
    // stopPropagation keeps capture listeners on window from seeing an unhandled event,
    // and any listener that checks defaultPrevented will see it already handled.
    window.removeEventListener('keydown', backgroundQueryEditorListener, true);
    cleanup();
  });

  it('ignores Ctrl+D after focus moves outside the sidebar tree', () => {
    const { handleTableAction, cleanup } = renderSidebarHook([tableNode], 'windows');
    const treePanel = document.createElement('div');
    treePanel.setAttribute('data-sidebar-tree-panel', 'true');
    const row = document.createElement('div');
    treePanel.appendChild(row);
    const editorHost = document.createElement('div');
    editorHost.tabIndex = 0;
    document.body.appendChild(treePanel);
    document.body.appendChild(editorHost);

    row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    editorHost.focus();
    const event = new KeyboardEvent('keydown', {
      key: 'd',
      code: 'KeyD',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    editorHost.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
    expect(handleTableAction).not.toHaveBeenCalled();
    cleanup();
  });

  it('ignores Ctrl+D when multiple tables or non-table nodes are selected or inside editable inputs', () => {
    const multi = renderSidebarHook([tableNode, secondTableNode], 'windows');
    const treePanel = document.createElement('div');
    treePanel.setAttribute('data-sidebar-tree-panel', 'true');
    const row = document.createElement('div');
    row.tabIndex = 0;
    const input = document.createElement('input');
    treePanel.appendChild(row);
    treePanel.appendChild(input);
    document.body.appendChild(treePanel);

    const multiEvent = new KeyboardEvent('keydown', {
      key: 'd',
      code: 'KeyD',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    row.dispatchEvent(multiEvent);
    expect(multiEvent.defaultPrevented).toBe(false);
    expect(multi.handleTableAction).not.toHaveBeenCalled();
    multi.cleanup();

    const single = renderSidebarHook([tableNode], 'windows');
    const inputEvent = new KeyboardEvent('keydown', {
      key: 'd',
      code: 'KeyD',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(inputEvent);
    expect(inputEvent.defaultPrevented).toBe(false);
    expect(single.handleTableAction).not.toHaveBeenCalled();
    single.cleanup();
  });

  it('does not intercept Ctrl+Shift+D in the sidebar tree', () => {
    const { handleTableAction, cleanup } = renderSidebarHook([tableNode], 'windows');
    const treePanel = document.createElement('div');
    treePanel.setAttribute('data-sidebar-tree-panel', 'true');
    const row = document.createElement('div');
    row.tabIndex = 0;
    treePanel.appendChild(row);
    document.body.appendChild(treePanel);

    const event = new KeyboardEvent('keydown', {
      key: 'D',
      code: 'KeyD',
      ctrlKey: true,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    row.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
    expect(handleTableAction).not.toHaveBeenCalled();
    cleanup();
  });
});
