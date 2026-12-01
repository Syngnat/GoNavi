/** @vitest-environment jsdom */
import React from 'react';
import { create } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useStore } from '../../store';
import SidebarFilterSlot from './SidebarFilterSlot';

// Navicat 布局会整排隐藏关系型对象筛选页签（与顶部工具栏重复），
// 但 Nacos 双分支页签与无连接时的行为要保持原样。这里只测槽位
// 的渲染分支；「残留过滤值复位」的规则在 sidebarExplorerFilter.test.ts。

const setLayoutMode = (mode: 'classic' | 'navicat') => {
  useStore.getState().setAppearance({ uiLayoutMode: mode });
};

const renderSlot = (props: Partial<React.ComponentProps<typeof SidebarFilterSlot>> = {}) => create(
  <SidebarFilterSlot
    activeConnection={{ config: { type: 'postgres' } } as any}
    treeData={[]}
    hasRelationalFilterConnection
    hasDedicatedFilterConnection={false}
    activeFilter="all"
    onFilterChange={vi.fn()}
    {...props}
  />,
);

const tabKeys = (json: any): string[] => (
  JSON.stringify(json).match(/data-object-kind-filter":"([a-z-]+)/g)?.map(m => m.split('":"')[1]) ?? []
);

const rootProps = (json: any): Record<string, unknown> => (
  (Array.isArray(json) ? json[0] : json)?.props ?? {}
);

afterEach(() => {
  setLayoutMode('classic');
});

describe('SidebarFilterSlot 布局差异', () => {
  it('classic 布局照常渲染关系型对象筛选页签并置于顶部', () => {
    setLayoutMode('classic');
    const json = renderSlot().toJSON();
    expect(rootProps(json)['data-object-kind-filter-placement']).toBe('top');
    const keys = tabKeys(json);
    expect(keys).toContain('all');
    expect(keys).toContain('tables');
  });

  it('navicat 布局隐藏关系型页签且不渲染空槽（即使存在 Redis/Nacos 连接）', () => {
    setLayoutMode('navicat');
    expect(renderSlot({ hasDedicatedFilterConnection: true }).toJSON()).toBeNull();
  });

  it('navicat 布局只有关系型连接时不预留空槽', () => {
    setLayoutMode('navicat');
    expect(renderSlot({ hasDedicatedFilterConnection: false }).toJSON()).toBeNull();
  });

  it('navicat 布局下无连接时的关系型预览页签也隐藏且不渲染空槽', () => {
    setLayoutMode('navicat');
    expect(renderSlot({
      activeConnection: null,
      hasDedicatedFilterConnection: true,
    }).toJSON()).toBeNull();
  });

  it('navicat 布局未展开 Redis 时不渲染空槽，展开后置于底部并展示概览', () => {
    setLayoutMode('navicat');
    expect(renderSlot({
      activeConnection: { id: 'redis-1', config: { type: 'redis' } } as any,
      treeData: [],
      hasDedicatedFilterConnection: true,
    }).toJSON()).toBeNull();

    const expanded = renderSlot({
      activeConnection: { id: 'redis-1', config: { type: 'redis' } } as any,
      treeData: [{
        key: 'redis-1',
        type: 'connection',
        children: [
          { key: 'redis-1-db0', type: 'redis-db', dataRef: { redisKeyCount: 12 } },
          { key: 'redis-1-db1', type: 'redis-db', dataRef: { redisKeyCount: 0 } },
        ],
      }],
      hasDedicatedFilterConnection: true,
    }).toJSON();

    expect(expanded).not.toBeNull();
    expect(rootProps(expanded)['data-object-kind-filter-slot']).toBe('true');
    expect(rootProps(expanded)['data-object-kind-filter-visible']).toBe('false');
    expect(rootProps(expanded)['data-object-kind-filter-placement']).toBe('bottom');
    expect(JSON.stringify(expanded)).toContain('data-redis-sidebar-overview');
    expect(tabKeys(expanded)).toEqual([]);
  });

  it('navicat 布局保留 Nacos 双分支页签并置于底部', () => {
    setLayoutMode('navicat');
    const json = renderSlot({
      activeConnection: { config: { type: 'nacos' } } as any,
      hasDedicatedFilterConnection: true,
    }).toJSON();
    expect(rootProps(json)['data-object-kind-filter-slot']).toBe('true');
    expect(rootProps(json)['data-object-kind-filter-visible']).toBe('true');
    expect(rootProps(json)['data-object-kind-filter-placement']).toBe('bottom');
    const keys = tabKeys(json);
    expect(keys).toContain('nacos-services');
    expect(keys).toContain('nacos-configs');
    expect(keys).not.toContain('tables');
  });
});
