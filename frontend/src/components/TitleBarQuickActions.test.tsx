import React from 'react';
import { create, type ReactTestInstance } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

import TitleBarQuickActions from './TitleBarQuickActions';
import { readCssWithImports } from '../test/readCssWithImports';

const appCss = readCssWithImports(new URL('../App.css', import.meta.url));
const getCssRuleBody = (selector: string) => {
  const match = appCss.match(new RegExp(`${selector}\\s*\\{(?<body>[^}]*)\\}`, 's'));
  expect(match, `Missing CSS rule for ${selector}`).not.toBeNull();
  return match?.groups?.body ?? '';
};

vi.mock('antd', () => ({
  Dropdown: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('@ant-design/icons', () => ({
  MoreOutlined: () => <span data-icon="more" />,
}));

describe('TitleBarQuickActions', () => {
  it('keeps the quick-action slot non-draggable so every button receives its click', () => {
    const actionSlot = getCssRuleBody('\\.gonavi-titlebar-quick-actions-slot');
    const actionContainer = getCssRuleBody('\\.gn-v2-titlebar-quick-actions');
    const actionButtons = getCssRuleBody('\\.gn-v2-titlebar-quick-action,\\s*\\.gn-v2-titlebar-quick-more');

    expect(actionSlot).toContain('-webkit-app-region: no-drag;');
    expect(actionSlot).toContain('--wails-draggable: no-drag;');
    expect(actionContainer).toContain('flex: 0 1 auto;');
    expect(actionContainer).toContain('-webkit-app-region: no-drag;');
    expect(actionContainer).toContain('--wails-draggable: no-drag;');
    expect(actionButtons).toContain('-webkit-app-region: no-drag;');
    expect(actionButtons).toContain('--wails-draggable: no-drag;');
    expect(appCss).toContain('body[data-ui-version="v2"] .gn-v2-titlebar-quick-more .gn-v2-titlebar-quick-label');
    expect(appCss).toContain('display: inline;');
    expect(appCss).not.toContain('body[data-ui-version="v2"] .gn-v2-titlebar-quick-more span');
    expect(appCss).not.toMatch(/@media \(max-width: 920px\) \{[^@]*\.gn-v2-titlebar-quick-primary \{[^}]*display:\s*none;/s);
    expect(appCss).not.toMatch(/@media \(max-width: 920px\) \{[^@]*\.gn-v2-titlebar-quick-action > span:not\(\.anticon\) \{[^}]*display:\s*none;/s);
    expect(appCss).not.toMatch(/@media \(max-width: 420px\) \{[^@]*\.gn-v2-titlebar-quick-action[^}]*font-size:\s*0/s);
  });

  it('renders primary actions with visible labels and does not show a More overflow', () => {
    const onBatchTables = vi.fn();
    const onBatchDatabases = vi.fn();
    const onImport = vi.fn();
    const onExternalSql = vi.fn();
    const onSlowQuery = vi.fn();
    const onSqlAudit = vi.fn();
    const onSchemaCompare = vi.fn();
    const onDataCompare = vi.fn();
    const onDataSync = vi.fn();
    const renderer = create(
      <TitleBarQuickActions
        label="Object actions"
        actions={[
          {
            key: 'batch-actions',
            label: 'Batch operations',
            icon: <span data-titlebar-toolbar-icon="data-workflow" />,
            menu: [
              { key: 'batch-tables', label: 'Batch tables', icon: <span />, onClick: onBatchTables },
              { key: 'batch-databases', label: 'Batch databases', icon: <span />, onClick: onBatchDatabases },
              { key: 'data-import', label: 'Data import', icon: <span />, onClick: onImport },
            ],
          },
          {
            key: 'sql-tools',
            label: 'SQL tools',
            icon: <span data-titlebar-toolbar-icon="sql-tools" />,
            menu: [
              { key: 'slow-query', label: 'Slow SQL workbench', icon: <span />, onClick: onSlowQuery, disabled: true },
              { key: 'sql-audit', label: 'SQL Audit Center', icon: <span />, onClick: onSqlAudit },
            ],
          },
          {
            key: 'data-workflow',
            label: 'Data workflows',
            icon: <span data-titlebar-toolbar-icon="data-workflow-secondary" />,
            menu: [
              { key: 'schema-compare', label: 'Schema Compare', icon: <span />, onClick: onSchemaCompare },
              { key: 'data-compare', label: 'Data Compare', icon: <span />, onClick: onDataCompare },
              { key: 'data-sync', label: 'Data Sync', icon: <span />, onClick: onDataSync },
            ],
          },
          { key: 'open-external-sql-file', label: 'Run SQL file', icon: <span />, onClick: onExternalSql, priority: 'secondary' },
        ]}
      />,
    );

    const toolbar = renderer.root.findByProps({ 'data-titlebar-quick-actions': 'true' });
    expect(toolbar.props['aria-label']).toBe('Object actions');
    expect(toolbar.props['data-no-titlebar-toggle']).toBe('true');
    expect(toolbar.findAllByProps({ className: 'gn-v2-titlebar-quick-label' })).toHaveLength(0);
    // 工具条按钮改成图标+文字：图标挂在 data-titlebar-toolbar-icon 上，
    // 而 data-titlebar-icon 仍是「快捷入口图标」的旧标记，两者语义不同，
    // 所以后者在这里必须仍然是 0。
    expect(toolbar.findAll((node) => Boolean(node.props['data-titlebar-icon']))).toHaveLength(0);
    // fixture 有 3 个带图标的主动作，第 4 个是 secondary，默认被过滤掉。
    expect(toolbar.findAllByProps({ className: 'gn-titlebar-toolbar-item-icon' })).toHaveLength(3);
    expect(toolbar.findAllByProps({ className: 'gn-titlebar-toolbar-item-label' })).toHaveLength(3);
    const batchMenuButton = toolbar.findByProps({ 'data-titlebar-quick-menu': 'batch-actions' });
    expect(batchMenuButton.props['data-no-titlebar-toggle']).toBe('true');
    const dropdowns = renderer.root.findAll((node) => Array.isArray(node.props.menu?.items)) as ReactTestInstance[];
    expect(dropdowns).toHaveLength(3);
    const batchDropdown = dropdowns.find((dropdown) => dropdown.props.menu.items.some((item: { key: string }) => item.key === 'batch-tables'));
    expect(batchDropdown).toBeDefined();
    const batchPopup = create(batchDropdown?.props.popupRender(<div data-menu-content="true" />));
    expect(batchPopup.root.findAllByProps({ className: 'gn-v2-context-menu-header gn-v2-action-menu-header' })).toHaveLength(0);
    expect(batchPopup.root.findAllByProps({ 'data-menu-content': 'true' })).toHaveLength(1);
    expect(dropdowns.find((dropdown) => dropdown.props.menu.items.some((item: { key: string }) => item.key === 'open-external-sql-file'))).toBeUndefined();
    const textOf = (instance: ReactTestInstance) => instance
      .findAllByType('span')
      .flatMap((span) => span.children.filter((child): child is string => typeof child === 'string'))
      .join(' ');
    expect(textOf(batchMenuButton)).toContain('Batch operations');
    expect(toolbar.findAllByProps({ 'data-titlebar-quick-more': 'true' })).toHaveLength(0);

    const batchMenuItems = batchDropdown?.props.menu.items as Array<{ key: string; onClick?: () => void }>;
    batchMenuItems.find((item) => item.key === 'batch-tables')?.onClick?.();
    batchMenuItems.find((item) => item.key === 'batch-databases')?.onClick?.();
    batchMenuItems.find((item) => item.key === 'data-import')?.onClick?.();
    expect(onBatchTables).toHaveBeenCalledTimes(1);
    expect(onBatchDatabases).toHaveBeenCalledTimes(1);
    expect(onImport).toHaveBeenCalledTimes(1);
    const sqlDropdown = dropdowns.find((dropdown) => dropdown.props.menu.items.some((item: { key: string }) => item.key === 'slow-query'));
    expect(sqlDropdown?.props.menu.items.find((item: { key: string }) => item.key === 'slow-query')?.disabled).toBe(true);
    sqlDropdown?.props.menu.items.find((item: { key: string }) => item.key === 'sql-audit')?.onClick?.();
    expect(onSqlAudit).toHaveBeenCalledTimes(1);
    const workflowDropdown = dropdowns.find((dropdown) => dropdown.props.menu.items.some((item: { key: string }) => item.key === 'schema-compare'));
    workflowDropdown?.props.menu.items.find((item: { key: string }) => item.key === 'schema-compare')?.onClick?.();
    workflowDropdown?.props.menu.items.find((item: { key: string }) => item.key === 'data-compare')?.onClick?.();
    workflowDropdown?.props.menu.items.find((item: { key: string }) => item.key === 'data-sync')?.onClick?.();
    expect(onSchemaCompare).toHaveBeenCalledTimes(1);
    expect(onDataCompare).toHaveBeenCalledTimes(1);
    expect(onDataSync).toHaveBeenCalledTimes(1);
    expect(onExternalSql).not.toHaveBeenCalled();
  });

  it('keeps a lazy empty menu clickable and requests its entries on the first open', () => {
    const onMenuOpen = vi.fn();
    const renderer = create(
      <TitleBarQuickActions
        label="Tools"
        actions={[
          { key: 'plugin-pages', label: 'Plugins', menu: [], emptyMenuLabel: 'No plugin pages', onMenuOpen },
          { key: 'plain', label: 'Plain', onClick: vi.fn() },
        ]}
      />,
    );

    // An empty menu still renders as a dropdown; an action without a menu stays a plain button.
    expect(renderer.root.findAllByProps({ 'data-titlebar-quick-menu': 'plugin-pages' })).toHaveLength(1);
    expect(renderer.root.findAllByProps({ 'data-titlebar-quick-action': 'plain' })).toHaveLength(1);

    const dropdown = renderer.root
      .findAll((node) => Array.isArray(node.props.menu?.items))
      .find((node) => node.props.menu.items.some((item: { key: string }) => item.key === 'plugin-pages-empty'));
    expect(dropdown?.props.menu.items).toEqual([
      { key: 'plugin-pages-empty', label: 'No plugin pages', disabled: true },
    ]);
    expect(onMenuOpen).not.toHaveBeenCalled();
    dropdown?.props.onOpenChange(true);
    expect(onMenuOpen).toHaveBeenCalledTimes(1);
  });

  it('prefers explicit tooltip text over label for standalone actions and falls back to label', () => {
    const renderer = create(
      <TitleBarQuickActions
        label="Tools"
        actions={[
          { key: 'table-ddl', label: 'DDL', tooltip: 'Open DDL on sidebar table click', onClick: vi.fn() },
          { key: 'plain', label: 'Plain Action', onClick: vi.fn() },
        ]}
      />,
    );

    const tooltips = renderer.root.findAll(
      (node) => typeof node.props.title === 'string' && node.props.placement === 'bottom',
    );
    expect(tooltips.map((node) => node.props.title)).toEqual([
      'Open DDL on sidebar table click',
      'Plain Action',
    ]);
  });
});
