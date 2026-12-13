// @vitest-environment jsdom
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildElasticsearchConsoleTemplates } from '../../utils/elasticsearchConsole';
import { useSidebarV2ActionHandlers } from './useSidebarV2ActionHandlers';

const mountedRenderers: ReactTestRenderer[] = [];

afterEach(() => {
  while (mountedRenderers.length > 0) {
    const renderer = mountedRenderers.pop();
    act(() => {
      renderer?.unmount();
    });
  }
});

const buildHandlers = (connections: unknown[] = []) => {
  const addTab = vi.fn();
  const setTargetConnection = vi.fn();
  const setIsCreateDbModalOpen = vi.fn();
  const noop = vi.fn();
  let handlers!: ReturnType<typeof useSidebarV2ActionHandlers>;
  const Harness = () => {
    handlers = useSidebarV2ActionHandlers({
      connections,
      connectionTags: [],
      pinnedSidebarTables: [],
      pinnedSidebarDatabases: [],
      loadingNodesRef: { current: new Set() },
      treeDataRef: { current: [] },
      findTreeNodeByKeyRef: { current: () => null },
      refreshV2TableContextMenuStatsRef: { current: noop },
      addTab,
      setTargetConnection,
      setIsCreateDbModalOpen,
      buildConnectionRootQueryTabTitle: () => 'New query',
    } as any);
    return null;
  };
  act(() => {
    mountedRenderers.push(create(React.createElement(Harness)));
  });
  return { handlers, addTab, setTargetConnection, setIsCreateDbModalOpen };
};

describe('useSidebarV2ActionHandlers Elasticsearch create action', () => {
  it('opens a prefilled Elasticsearch Console query instead of the database modal', () => {
    const { handlers, addTab, setTargetConnection, setIsCreateDbModalOpen } = buildHandlers();
    handlers.handleV2ConnectionContextMenuAction({
      key: 'elasticsearch-1',
      dataRef: {
        id: 'elasticsearch-1',
        name: 'Elasticsearch dev',
        config: { type: 'elasticsearch', host: '127.0.0.1', port: 9200 },
      },
    }, 'new-db');

    const createIndexSource = buildElasticsearchConsoleTemplates('')
      .find((template) => template.id === 'create_index')?.source;
    expect(addTab).toHaveBeenCalledWith(expect.objectContaining({
      type: 'query',
      connectionId: 'elasticsearch-1',
      dbName: undefined,
      query: createIndexSource,
    }));
    expect(setTargetConnection).not.toHaveBeenCalled();
    expect(setIsCreateDbModalOpen).not.toHaveBeenCalled();
  });

  it('does not open an executable create path for protected Elasticsearch connections', () => {
    [
      { readOnly: true },
      { protection: { restrictStructureEdit: true } },
    ].forEach((guard, index) => {
      const { handlers, addTab, setTargetConnection, setIsCreateDbModalOpen } = buildHandlers();
      handlers.handleV2ConnectionContextMenuAction({
        key: `elasticsearch-protected-${index}`,
        dataRef: {
          id: `elasticsearch-protected-${index}`,
          name: 'Elasticsearch protected',
          config: {
            type: 'elasticsearch',
            host: '127.0.0.1',
            port: 9200,
            ...guard,
          },
        },
      }, 'new-db');

      expect(addTab).not.toHaveBeenCalled();
      expect(setTargetConnection).not.toHaveBeenCalled();
      expect(setIsCreateDbModalOpen).not.toHaveBeenCalled();
    });
  });

  it('keeps the existing database modal path for SQL connections', () => {
    const { handlers, addTab, setTargetConnection, setIsCreateDbModalOpen } = buildHandlers();
    const node = {
      key: 'mysql-1',
      dataRef: {
        id: 'mysql-1',
        name: 'MySQL dev',
        config: { type: 'mysql', host: '127.0.0.1', port: 3306 },
      },
    };

    handlers.handleV2ConnectionContextMenuAction(node, 'new-db');

    expect(setTargetConnection).toHaveBeenCalledWith(node);
    expect(setIsCreateDbModalOpen).toHaveBeenCalledWith(true);
    expect(addTab).not.toHaveBeenCalled();
  });

  it('opens a schema-scoped query with both database and schema context', () => {
    const { handlers, addTab } = buildHandlers([
      {
        id: 'conn-1',
        name: 'Kingbase dev',
        config: { type: 'kingbase', host: '127.0.0.1', port: 54321 },
      },
    ]);
    handlers.handleV2DatabaseContextMenuAction({
      key: 'conn-1-app-schema-sales',
      title: 'sales',
      dataRef: {
        id: 'conn-1',
        dbName: 'app',
        schemaName: 'sales',
        config: { type: 'kingbase' },
      },
    }, 'new-query');

    expect(addTab).toHaveBeenCalledWith(expect.objectContaining({
      type: 'query',
      connectionId: 'conn-1',
      dbName: 'app',
      schemaName: 'sales',
      query: '',
    }));
  });

  it('resolves the database query connection from the current connection store', () => {
    const { handlers, addTab } = buildHandlers([
      {
        id: 'conn-1',
        name: 'Current connection',
        config: { type: 'mysql', host: 'current.example', port: 3306 },
      },
    ]);

    handlers.handleV2DatabaseContextMenuAction({
      key: 'conn-1-canmo_extra_live',
      title: 'canmou_extra_live',
      dataRef: {
        id: 'stale-conn-1',
        dbName: 'canmou_extra_live',
        config: { type: 'mysql', host: 'stale.example', port: 3306 },
      },
    }, 'new-query');

    expect(addTab).toHaveBeenCalledWith(expect.objectContaining({
      type: 'query',
      connectionId: 'conn-1',
      dbName: 'canmou_extra_live',
    }));
  });
});
