import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { BUILTIN_CUSTOM_THEME_PRESETS } from '../../utils/customThemePresets';
import { SIDEBAR_TREE_SWITCHER_LOADING_ICON } from './SidebarObjectExplorer';
import * as switcherState from './sidebarSwitcherState';

describe('sidebar single-slot loading indicator for connection and database rows', () => {
  it('suppresses the left switcher spinner for connection and database rows that own the trailing status slot', () => {
    const shouldRender = (switcherState as Record<string, unknown>).shouldRenderSidebarSwitcherSpinner as
      | ((node: switcherState.SidebarTreeSwitcherNodeLike, loadingKeys: ReadonlySet<string>) => boolean)
      | undefined;

    expect(typeof shouldRender).toBe('function');

    const connectionNode: switcherState.SidebarTreeSwitcherNodeLike = {
      key: 'conn-mongo',
      data: {
        key: 'conn-mongo',
        title: 'MongoDB',
        type: 'connection',
        dataRef: { id: 'conn-mongo' },
      },
      loading: true,
    };
    const databaseNode: switcherState.SidebarTreeSwitcherNodeLike = {
      key: 'conn-mongo-app',
      data: {
        key: 'conn-mongo-app',
        title: 'app',
        type: 'database',
        dataRef: { id: 'conn-mongo', dbName: 'app' },
      },
      loading: true,
    };

    expect(shouldRender!(connectionNode, new Set(['dbs-conn-mongo']))).toBe(false);
    expect(shouldRender!(databaseNode, new Set(['tables-conn-mongo-app']))).toBe(false);
  });

  it('keeps the left switcher spinner for lazy nodes without a trailing status slot', () => {
    const shouldRender = (switcherState as Record<string, unknown>).shouldRenderSidebarSwitcherSpinner as
      | ((node: switcherState.SidebarTreeSwitcherNodeLike, loadingKeys: ReadonlySet<string>) => boolean)
      | undefined;

    expect(typeof shouldRender).toBe('function');

    const nacosNode: switcherState.SidebarTreeSwitcherNodeLike = {
      key: 'nacos-1-cfg',
      data: {
        key: 'nacos-1-cfg',
        title: 'Config',
        type: 'nacos-config-entry',
        dataRef: { id: 'nacos-1', nacosNamespaceId: 'public' },
      },
    };
    const schemaNode: switcherState.SidebarTreeSwitcherNodeLike = {
      key: 'pg-app-schema-public',
      data: {
        key: 'pg-app-schema-public',
        title: 'public',
        type: 'object-group',
        dataRef: { id: 'pg', dbName: 'app', groupKey: 'schema', schemaName: 'public', schemaLazy: true },
      },
      loading: true,
    };

    expect(shouldRender!(nacosNode, new Set(['nacos-groups-nacos-1-public']))).toBe(true);
    expect(shouldRender!(schemaNode, new Set())).toBe(true);
  });

  it('suppresses AntD rc-tree switcherLoadingIcon spinner on status-slot rows while preserving crisp arc in custom themes', () => {
    const loadingIconMarkup = renderToStaticMarkup(SIDEBAR_TREE_SWITCHER_LOADING_ICON);
    const explorerCss = readFileSync(
      resolve(__dirname, '../../styles/v2Theme/v2-theme-07-the-explorer-tree.css'),
      'utf8',
    );

    expect(loadingIconMarkup).toContain('gn-v2-tree-switcher-loading');
    expect(loadingIconMarkup).toContain('gn-v2-tree-switcher-caret-fallback');
    expect(explorerCss).toMatch(
      /\.ant-tree-treenode:has\(\.gn-v2-tree-title\[data-sidebar-connection-status\]\)\s+\.ant-tree-switcher\s+\.gn-v2-tree-switcher-loading\s*\{[^}]*display:\s*none;/s,
    );
    expect(explorerCss).toMatch(
      /\.ant-tree-treenode:has\(\.gn-v2-tree-title\[data-sidebar-connection-status\]\)\s+\.ant-tree-switcher\s+\.gn-v2-tree-switcher-caret-fallback\s*\{[^}]*display:\s*inline-flex;/s,
    );
    // Custom themes must keep the loading ring track translucent so the arc remains visibly spinning.
    expect(BUILTIN_CUSTOM_THEME_PRESETS.length).toBeGreaterThan(0);
    for (const preset of BUILTIN_CUSTOM_THEME_PRESETS) {
      expect(preset.css).toMatch(
        /\.gn-v2-tree-status\.is-loading::before\s*\{[^}]*border-top-color:\s*var\(--gn-info\)\s*!important;/s,
      );
    }
  });
});
