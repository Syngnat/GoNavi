// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('./useSidebarTreeLoaders', () => ({
  useSidebarTreeLoaders: () => ({
    loadDatabases: vi.fn(),
    loadJVMResources: vi.fn(),
    loadTables: vi.fn(),
    loadNacosConfigGroups: vi.fn(),
    loadNacosServiceGroups: vi.fn(),
    invalidateConnectionLoads: vi.fn(),
  }),
}));

import { useSidebarJvmAndSavedQueries } from './useSidebarJvmAndSavedQueries';
import type { SidebarTreeSwitcherNodeLike } from './sidebarSwitcherState';

describe('renderSidebarSwitcherIcon runtime behavior', () => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  it('renders CaretDownFilled for loading connection/database nodes and LoadingOutlined only for non-status-slot lazy nodes', () => {
    const loadingNodesRef = {
      current: new Set([
        'dbs-conn-mongo',
        'tables-conn-mongo-app',
        'nacos-groups-nacos-1-public',
        'schema-pg-app-public',
      ]),
    };

    let renderSwitcher!: (node: SidebarTreeSwitcherNodeLike) => React.ReactNode;
    const Harness = () => {
      const api = useSidebarJvmAndSavedQueries({
        treeDataRef: { current: [] },
        setExpandedKeys: vi.fn(),
        loadingNodesRef,
        addTab: vi.fn(),
        connections: [],
        reloadSavedQueryGroups: vi.fn(async () => []),
        setSavedQueryGroupTargetId: vi.fn(),
        setSavedQueryGroupInitialParentId: vi.fn(),
        setIsSavedQueryGroupModalOpen: vi.fn(),
        saveSavedQueryGroup: vi.fn(async (group) => group),
        savedQueryGroups: [],
        savedQueryGroupTargetId: null,
        savedQueries: [],
        tableSortPreference: {},
        tableAccessCount: {},
        pinnedSidebarTables: [],
        pinnedSidebarDatabases: [],
        setConnectionStates: vi.fn(),
        setLoadedKeys: vi.fn(),
        replaceTreeNodeChildren: vi.fn(() => []),
        databaseTreeTouchedAtRef: { current: {} },
        pruneLoadedDatabaseTrees: vi.fn(),
        invalidateConnectionLoadsRef: { current: vi.fn() },
        loadNacosServiceGroupsRef: { current: vi.fn(async () => false) },
        replaceTreeNodeChildrenRef: { current: vi.fn(() => []) },
      });
      renderSwitcher = api.renderSidebarSwitcherIcon;
      return null;
    };

    const container = document.createElement('div');
    const root = createRoot(container);
    act(() => root.render(<Harness />));

    const connMarkup = renderToStaticMarkup(
      <>{renderSwitcher({
        key: 'conn-mongo',
        loading: true,
        data: { key: 'conn-mongo', title: 'MongoDB', type: 'connection', dataRef: { id: 'conn-mongo' } },
      })}</>,
    );
    expect(connMarkup).toContain('anticon-caret-down');
    expect(connMarkup).not.toContain('gn-v2-tree-switcher-loading');

    const dbMarkup = renderToStaticMarkup(
      <>{renderSwitcher({
        key: 'conn-mongo-app',
        loading: true,
        data: { key: 'conn-mongo-app', title: 'app', type: 'database', dataRef: { id: 'conn-mongo', dbName: 'app' } },
      })}</>,
    );
    expect(dbMarkup).toContain('anticon-caret-down');
    expect(dbMarkup).not.toContain('gn-v2-tree-switcher-loading');

    const nacosMarkup = renderToStaticMarkup(
      <>{renderSwitcher({
        key: 'nacos-1-cfg',
        data: { key: 'nacos-1-cfg', title: 'Config', type: 'nacos-config-entry', dataRef: { id: 'nacos-1', nacosNamespaceId: 'public' } },
      })}</>,
    );
    expect(nacosMarkup).toContain('gn-v2-tree-switcher-loading');
    expect(nacosMarkup).toContain('anticon-loading');

    const schemaMarkup = renderToStaticMarkup(
      <>{renderSwitcher({
        key: 'pg-app-schema-public',
        loading: true,
        data: {
          key: 'pg-app-schema-public',
          title: 'public',
          type: 'object-group',
          dataRef: { id: 'pg', dbName: 'app', groupKey: 'schema', schemaName: 'public', schemaLazy: true },
        },
      })}</>,
    );
    expect(schemaMarkup).toContain('gn-v2-tree-switcher-loading');

    const leafResult = renderSwitcher({
      key: 'table-1',
      isLeaf: true,
      loading: true,
      data: { key: 'table-1', title: 'orders', type: 'table', dataRef: {} },
    });
    expect(leafResult).toBeNull();

    act(() => root.unmount());
  });
});
