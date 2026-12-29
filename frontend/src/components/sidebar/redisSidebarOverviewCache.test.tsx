/** @vitest-environment jsdom */
import React from 'react';
import { create } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useStore } from '../../store';
import { resolveActiveContextFromTab } from '../../store/storeWorkbenchSanitizers';
import { reclaimFrontendMemoryOnIdle } from '../../utils/frontendIdleMemoryReclaim';
import SidebarFilterSlot from './SidebarFilterSlot';
import {
  clearRedisSidebarOverviewCache,
  foldRedisDatabaseRowsOverview,
  getRedisSidebarOverviewCache,
  setRedisSidebarOverviewCache,
} from './redisSidebarOverviewCache';

const redisConn = {
  id: 'redis-240',
  name: 'Redis-开发240',
  config: {
    type: 'redis',
    host: '10.0.0.240',
    port: 6379,
  },
};

afterEach(() => {
  clearRedisSidebarOverviewCache();
  useStore.getState().setAppearance({ uiLayoutMode: 'classic' });
});

describe('redisSidebarOverviewCache & SidebarFilterSlot Redis empty-top fix', () => {
  it('folds raw RedisGetDatabases rows and respects includeRedisDatabases filter', () => {
    const rows = [
      { index: 0, keys: 35 },
      { index: 1, keys: 177 },
      { index: 7, keys: 0 },
      { index: 11, keys: 179 },
    ];

    expect(foldRedisDatabaseRowsOverview(rows)).toEqual({
      totalKeys: 391,
      usedDatabases: 3,
      totalDatabases: 4,
    });
    expect(foldRedisDatabaseRowsOverview(rows, [7, 11])).toEqual({
      totalKeys: 179,
      usedDatabases: 1,
      totalDatabases: 2,
    });
    expect(foldRedisDatabaseRowsOverview([])).toBeNull();
  });

  it('invalidates cached overview when the connection endpoint signature changes', () => {
    setRedisSidebarOverviewCache(redisConn, {
      totalKeys: 692,
      usedDatabases: 12,
      totalDatabases: 16,
    });

    expect(getRedisSidebarOverviewCache(redisConn)).toEqual({
      totalKeys: 692,
      usedDatabases: 12,
      totalDatabases: 16,
    });

    expect(getRedisSidebarOverviewCache({
      ...redisConn,
      config: { ...redisConn.config, host: '10.0.0.241' },
    })).toBeNull();

    // Also invalidate when dsn, uri, or SSH tunnel config changes.
    expect(getRedisSidebarOverviewCache({
      ...redisConn,
      config: { ...redisConn.config, dsn: 'redis://10.0.0.240:6379/0' },
    })).toBeNull();
    expect(getRedisSidebarOverviewCache({
      ...redisConn,
      config: { ...redisConn.config, uri: 'rediss://10.0.0.240:6379' },
    })).toBeNull();
    expect(getRedisSidebarOverviewCache({
      ...redisConn,
      config: { ...redisConn.config, useSSH: true, ssh: { host: 'bastion.local', port: 22, user: 'ops' } },
    })).toBeNull();
  });

  it('prunes inactive/deleted connections on soft idle reclaim and clears all entries on deep reclaim', () => {
    const activeConn = { ...redisConn, id: 'redis-active' };
    const staleConn = { ...redisConn, id: 'redis-deleted' };

    setRedisSidebarOverviewCache(activeConn, {
      totalKeys: 100,
      usedDatabases: 1,
      totalDatabases: 16,
    });
    setRedisSidebarOverviewCache(staleConn, {
      totalKeys: 200,
      usedDatabases: 2,
      totalDatabases: 16,
    });

    useStore.setState({
      activeContext: { connectionId: 'redis-active', dbName: 'db0' },
    });

    reclaimFrontendMemoryOnIdle({ deep: false });
    expect(getRedisSidebarOverviewCache(activeConn)).toEqual({
      totalKeys: 100,
      usedDatabases: 1,
      totalDatabases: 16,
    });
    expect(getRedisSidebarOverviewCache(staleConn)).toBeNull();

    reclaimFrontendMemoryOnIdle({ deep: true });
    expect(getRedisSidebarOverviewCache(activeConn)).toBeNull();
  });

  it('shows factual Redis metadata fallback in Classic layout instead of a blank top slot, then upgrades to cached overview', () => {
    useStore.getState().setAppearance({ uiLayoutMode: 'classic' });

    const beforeCache = create(
      <SidebarFilterSlot
        activeConnection={redisConn as any}
        treeData={[]}
        hasRelationalFilterConnection
        hasDedicatedFilterConnection
        activeFilter="all"
        onFilterChange={vi.fn()}
      />,
    );
    const fallbackJson = JSON.stringify(beforeCache.toJSON());
    expect(fallbackJson).toContain('data-redis-sidebar-fallback');
    expect(fallbackJson).toContain('10.0.0.240');
    expect(fallbackJson).not.toContain('data-redis-sidebar-overview');

    setRedisSidebarOverviewCache(redisConn, {
      totalKeys: 692,
      usedDatabases: 12,
      totalDatabases: 16,
    });

    const afterCache = create(
      <SidebarFilterSlot
        activeConnection={redisConn as any}
        treeData={[]}
        hasRelationalFilterConnection
        hasDedicatedFilterConnection
        activeFilter="all"
        onFilterChange={vi.fn()}
      />,
    );
    const cachedJson = JSON.stringify(afterCache.toJSON());
    expect(cachedJson).toContain('data-redis-sidebar-overview');
    expect(cachedJson).toContain('692');
    expect(cachedJson).not.toContain('data-redis-sidebar-fallback');

    beforeCache.unmount();
    afterCache.unmount();
  });

  it('resolves dbN from redisDB in resolveActiveContextFromTab when dbName is absent', () => {
    expect(resolveActiveContextFromTab({
      id: 'redis-keys-redis-240-db11',
      title: 'db11',
      type: 'redis-keys',
      connectionId: 'redis-240',
      redisDB: 11,
    })).toEqual({
      connectionId: 'redis-240',
      dbName: 'db11',
    });
  });
});
