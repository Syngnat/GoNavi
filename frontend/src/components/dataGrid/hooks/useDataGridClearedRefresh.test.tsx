// @vitest-environment jsdom
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  clearedTableEventMatches,
  useDataGridClearedRefresh,
} from './useDataGridClearedRefresh';
import { TABLE_TABS_CLEARED_EVENT } from '../../../utils/sidebarDatabaseRefresh';

describe('clearedTableEventMatches', () => {
  const grid = { connectionId: 'conn-1', dbName: 'appdb', schemaName: 'ldf_server', tableName: 'ldf_server.md_parameter' };

  it('matches the same qualified table name case-insensitively', () => {
    expect(clearedTableEventMatches({
      connectionId: 'conn-1',
      dbName: 'appdb',
      tableNames: ['LDF_SERVER.MD_PARAMETER'],
    }, grid)).toBe(true);
  });

  it('matches object name when the event qualifier equals the grid schema', () => {
    expect(clearedTableEventMatches({
      connectionId: 'conn-1',
      dbName: 'appdb',
      tableNames: ['ldf_server.md_parameter'],
    }, { connectionId: 'conn-1', dbName: 'appdb', schemaName: 'ldf_server', tableName: 'md_parameter' })).toBe(true);
  });

  it('rejects a different connection or a different table', () => {
    expect(clearedTableEventMatches({
      connectionId: 'conn-2',
      dbName: 'appdb',
      tableNames: ['ldf_server.md_parameter'],
    }, grid)).toBe(false);
    expect(clearedTableEventMatches({
      connectionId: 'conn-1',
      dbName: 'appdb',
      tableNames: ['ldf_server.md_item'],
    }, grid)).toBe(false);
  });

  it('does not match a bare object name when the grid table is qualified by another schema', () => {
    expect(clearedTableEventMatches({
      connectionId: 'conn-1',
      dbName: 'appdb',
      tableNames: ['md_parameter'],
    }, grid)).toBe(false);
  });
});

describe('useDataGridClearedRefresh', () => {
  let renderer: ReactTestRenderer | null = null;

  const renderHarness = (params: Record<string, unknown>) => {
    const Harness = () => {
      useDataGridClearedRefresh(params as any);
      return null;
    };
    act(() => {
      renderer = create(<Harness />);
    });
  };

  afterEach(() => {
    act(() => {
      renderer?.unmount();
    });
    renderer = null;
  });

  it('refreshes an active table grid when its table is cleared', () => {
    const onRefresh = vi.fn();
    renderHarness({
      isActive: true,
      viewMode: 'table',
      connectionId: 'conn-1',
      dbName: 'appdb',
      schemaName: 'ldf_server',
      tableName: 'ldf_server.md_parameter',
      canRefresh: true,
      onRefresh,
    });

    act(() => {
      window.dispatchEvent(new CustomEvent(TABLE_TABS_CLEARED_EVENT, {
        detail: { connectionId: 'conn-1', dbName: 'appdb', tableNames: ['ldf_server.md_parameter'] },
      }));
    });
    expect(onRefresh).toHaveBeenCalledTimes(1);

    act(() => {
      window.dispatchEvent(new CustomEvent(TABLE_TABS_CLEARED_EVENT, {
        detail: { connectionId: 'conn-1', dbName: 'appdb', tableNames: ['ldf_server.md_item'] },
      }));
    });
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('ignores the event in query-result view', () => {
    const onRefresh = vi.fn();
    renderHarness({
      isActive: true,
      viewMode: 'query',
      connectionId: 'conn-1',
      dbName: 'appdb',
      schemaName: 'ldf_server',
      tableName: 'ldf_server.md_parameter',
      canRefresh: true,
      onRefresh,
    });

    act(() => {
      window.dispatchEvent(new CustomEvent(TABLE_TABS_CLEARED_EVENT, {
        detail: { connectionId: 'conn-1', dbName: 'appdb', tableNames: ['ldf_server.md_parameter'] },
      }));
    });
    expect(onRefresh).not.toHaveBeenCalled();
  });
});
