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
  it('classic 布局照常渲染关系型对象筛选页签', () => {
    setLayoutMode('classic');
    const keys = tabKeys(renderSlot().toJSON());
    expect(keys).toContain('all');
    expect(keys).toContain('tables');
  });

  it('navicat 布局隐藏关系型页签（与顶部工具栏重复）', () => {
    setLayoutMode('navicat');
    const json = renderSlot({ hasDedicatedFilterConnection: true }).toJSON();
    expect(json).not.toBeNull();
    expect(rootProps(json)['data-object-kind-filter-slot']).toBe('true');
    expect(rootProps(json)['data-object-kind-filter-visible']).toBe('false');
    expect(tabKeys(json)).toEqual([]);
  });

  it('navicat 布局只有关系型连接时不预留空槽', () => {
    setLayoutMode('navicat');
    expect(renderSlot({ hasDedicatedFilterConnection: false }).toJSON()).toBeNull();
  });

  it('navicat 布局下无连接时的关系型预览页签也隐藏', () => {
    setLayoutMode('navicat');
    const json = renderSlot({
      activeConnection: null,
      hasDedicatedFilterConnection: true,
    }).toJSON();
    expect(json).not.toBeNull();
    expect(rootProps(json)['data-object-kind-filter-slot']).toBe('true');
    expect(rootProps(json)['data-object-kind-filter-visible']).toBe('false');
    expect(tabKeys(json)).toEqual([]);
  });

  it('navicat 布局在关系型与 Redis 连接之间切换时保留同一高度槽位', () => {
    setLayoutMode('navicat');
    const relational = renderSlot({
      activeConnection: { config: { type: 'mysql' } } as any,
      hasDedicatedFilterConnection: true,
    }).toJSON();
    const redis = renderSlot({
      activeConnection: { config: { type: 'redis' } } as any,
      hasDedicatedFilterConnection: true,
    }).toJSON();

    expect(rootProps(relational)['data-object-kind-filter-slot']).toBe('true');
    expect(rootProps(redis)['data-object-kind-filter-slot']).toBe('true');
    expect(tabKeys(relational)).toEqual([]);
    expect(tabKeys(redis)).toEqual([]);
  });

  it('navicat 布局保留 Nacos 双分支页签', () => {
    setLayoutMode('navicat');
    const keys = tabKeys(renderSlot({
      activeConnection: { config: { type: 'nacos' } } as any,
      hasDedicatedFilterConnection: true,
    }).toJSON());
    expect(keys).toContain('nacos-services');
    expect(keys).toContain('nacos-configs');
    expect(keys).not.toContain('tables');
  });
});
