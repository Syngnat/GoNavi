import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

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
    const explorerSource = readFileSync(resolve(__dirname, './SidebarObjectExplorer.tsx'), 'utf8');
    const explorerCss = readFileSync(
      resolve(__dirname, '../../styles/v2Theme/v2-theme-07-the-explorer-tree.css'),
      'utf8',
    );
    const customThemeSource = readFileSync(
      resolve(__dirname, '../../utils/customThemePresets.ts'),
      'utf8',
    );

    expect(explorerSource).toContain('switcherLoadingIcon=');
    expect(explorerSource).toContain('gn-v2-tree-switcher-caret-fallback');
    expect(explorerCss).toMatch(
      /\.ant-tree-treenode:has\(\.gn-v2-tree-title\[data-sidebar-connection-status\]\)\s+\.ant-tree-switcher\s+\.gn-v2-tree-switcher-loading\s*\{[^}]*display:\s*none;/s,
    );
    expect(explorerCss).toMatch(
      /\.ant-tree-treenode:has\(\.gn-v2-tree-title\[data-sidebar-connection-status\]\)\s+\.ant-tree-switcher\s+\.gn-v2-tree-switcher-caret-fallback\s*\{[^}]*display:\s*inline-flex;/s,
    );
    // Custom themes must keep the loading ring track translucent so the arc remains visibly spinning.
    expect(customThemeSource).toMatch(
      /\.gn-v2-tree-status\.is-loading::before\s*\{[^}]*border-top-color:\s*var\(--gn-info\)\s*!important;/s,
    );
  });
});
