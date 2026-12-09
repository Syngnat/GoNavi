import { describe, expect, it, vi } from 'vitest';

import {
  buildV2TableStatusSQL,
  buildSidebarNodeMenuProps,
  handleSidebarV2ContextMenuShortcut,
  type SidebarContextMenuState,
} from './useSidebarV2ContextMenu';

const createKeyEvent = (overrides: Partial<KeyboardEvent> = {}): KeyboardEvent => ({
  key: 'c',
  code: 'KeyC',
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  isComposing: false,
  keyCode: 67,
  which: 67,
  preventDefault: vi.fn(),
  stopPropagation: vi.fn(),
  ...overrides,
} as unknown as KeyboardEvent);

const createTableMenu = (node: Record<string, unknown>): SidebarContextMenuState => ({
  x: 10,
  y: 20,
  items: [],
  kind: 'v2-table',
  node,
});

describe('V2 sidebar context-menu shortcuts', () => {
  it.each([
    ['mac', { metaKey: true }],
    ['windows', { ctrlKey: true }],
  ] as const)('routes the primary copy shortcut on %s to the current table', (platform, modifiers) => {
    const node = { key: `table-${platform}`, title: 'ir_staff' };
    const event = createKeyEvent(modifiers);
    const onTableAction = vi.fn();
    const onClose = vi.fn();

    expect(handleSidebarV2ContextMenuShortcut({
      event,
      contextMenu: createTableMenu(node),
      shortcutPlatform: platform,
      onTableAction,
      onClose,
    })).toBe(true);

    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(event.stopPropagation).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onTableAction).toHaveBeenCalledWith(node, 'copy-table-name');
  });

  it.each([
    createKeyEvent(),
    createKeyEvent({ altKey: true, metaKey: true }),
    createKeyEvent({ ctrlKey: true, shiftKey: true }),
  ])('ignores copy-like keys that do not match the platform shortcut', (event) => {
    const onTableAction = vi.fn();
    const onClose = vi.fn();

    expect(handleSidebarV2ContextMenuShortcut({
      event,
      contextMenu: createTableMenu({ key: 'table-a' }),
      shortcutPlatform: 'mac',
      onTableAction,
      onClose,
    })).toBe(false);

    expect(onTableAction).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('uses the latest node when a table menu is replaced without changing kind', () => {
    const onTableAction = vi.fn();
    const firstNode = { key: 'table-a' };
    const latestNode = { key: 'table-b' };

    handleSidebarV2ContextMenuShortcut({
      event: createKeyEvent({ metaKey: true }),
      contextMenu: createTableMenu(latestNode),
      shortcutPlatform: 'mac',
      onTableAction,
      onClose: vi.fn(),
    });

    expect(onTableAction).toHaveBeenCalledWith(latestNode, 'copy-table-name');
    expect(onTableAction).not.toHaveBeenCalledWith(firstNode, 'copy-table-name');
  });

  it('routes F2 on a table menu to rename-table', () => {
    const node = { key: 'table-f2', title: 'T_WARE' };
    const event = createKeyEvent({ key: 'F2', code: 'F2', keyCode: 113, which: 113 });
    const onTableAction = vi.fn();
    const onClose = vi.fn();

    expect(handleSidebarV2ContextMenuShortcut({
      event,
      contextMenu: createTableMenu(node),
      shortcutPlatform: 'mac',
      onTableAction,
      onClose,
    })).toBe(true);

    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(event.stopPropagation).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onTableAction).toHaveBeenCalledWith(node, 'rename-table');
  });

  it('routes F2 on a multi-table menu to the batch rename action', () => {
    const node = { key: 'table-f2-a', type: 'table', title: 'T_WARE' };
    const selectedNodes = [
      node,
      { key: 'table-f2-b', type: 'table', title: 'T_ORDER' },
    ];
    const event = createKeyEvent({ key: 'F2', code: 'F2', keyCode: 113, which: 113 });
    const onTableAction = vi.fn();
    const onMultiTableAction = vi.fn();
    const onClose = vi.fn();

    expect(handleSidebarV2ContextMenuShortcut({
      event,
      contextMenu: createTableMenu(node),
      shortcutPlatform: 'mac',
      onTableAction,
      onMultiTableAction,
      onClose,
      selectedNodes,
    })).toBe(true);

    expect(onTableAction).not.toHaveBeenCalled();
    expect(onMultiTableAction).toHaveBeenCalledWith(selectedNodes, 'rename-table');
  });

  it.each([
    ['windows', { ctrlKey: true }],
    ['mac', { metaKey: true }],
  ] as const)('routes the design-table shortcut on %s when table context menu is open', (platform, modifiers) => {
    const node = { key: `table-design-${platform}`, title: 'users' };
    const event = createKeyEvent({
      key: 'd',
      code: 'KeyD',
      keyCode: 68,
      which: 68,
      ...modifiers,
    });
    const onTableAction = vi.fn();
    const onClose = vi.fn();

    expect(handleSidebarV2ContextMenuShortcut({
      event,
      contextMenu: createTableMenu(node),
      shortcutPlatform: platform,
      onTableAction,
      onClose,
    })).toBe(true);

    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(event.stopPropagation).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onTableAction).toHaveBeenCalledWith(node, 'design-table');
  });

  it('ignores Ctrl+Shift+D in the table context menu so theme shortcut is unaffected', () => {
    const event = createKeyEvent({
      key: 'D',
      code: 'KeyD',
      ctrlKey: true,
      shiftKey: true,
      keyCode: 68,
      which: 68,
    });
    const onTableAction = vi.fn();
    const onClose = vi.fn();

    expect(handleSidebarV2ContextMenuShortcut({
      event,
      contextMenu: createTableMenu({ key: 'table-a', title: 'users' }),
      shortcutPlatform: 'windows',
      onTableAction,
      onClose,
    })).toBe(false);

    expect(onTableAction).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('V2 table status SQL', () => {
  it('keeps MySQL table stats lightweight and never scans the table', () => {
    const sql = buildV2TableStatusSQL({
      conn: { config: { type: 'mysql' }, dbName: "sales'`archive" } as any,
      tableName: 'order`items',
      extractObjectName: (name) => name,
    });

    expect(sql).toContain('TABLE_ROWS AS table_rows');
    expect(sql).toContain("WHERE table_schema = 'sales''`archive'");
    expect(sql).not.toContain('COUNT(*)');
  });

  it('keeps StarRocks metadata stats lightweight', () => {
    const sql = buildV2TableStatusSQL({
      conn: { config: { type: 'starrocks' }, dbName: 'analytics' } as any,
      tableName: 'events',
      extractObjectName: (name) => name,
    });

    expect(sql).toContain('TABLE_ROWS AS table_rows');
    expect(sql).not.toContain('COUNT(*)');
  });
});

describe('V2 generic sidebar node menu', () => {
  it('closes after a menu action and mounts nested popups inside the tracked portal', () => {
    const onClose = vi.fn();
    const portal = {} as HTMLDivElement;
    const portalRef = { current: portal };
    const menu: SidebarContextMenuState = {
      x: 10,
      y: 20,
      kind: 'v2-node',
      node: { title: 'Saved query', type: 'saved-query' },
      items: [{
        key: 'move',
        label: 'Move',
        children: [{ key: 'target', label: 'Target' }],
      }],
    };
    const props = buildSidebarNodeMenuProps({
      menu,
      portalRef,
      onClose,
    });

    expect(props.getPopupContainer()).toBe(portal);
    props.onClick();
    expect(onClose).toHaveBeenCalledOnce();
  });
});
