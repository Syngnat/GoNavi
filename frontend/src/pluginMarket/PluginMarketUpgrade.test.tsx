import React from 'react';
import { act, create } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import { emptyMarketFilters } from './catalogFilters';
import type { MarketPlugin } from './types';

vi.mock('../i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params && 'count' in params ? `${key}:${String(params.count)}` : key,
  }),
}));

vi.mock('antd', () => {
  const element =
    (name: string) =>
    ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) =>
      React.createElement('div', { ...props, 'data-component': name }, children);
  return {
    Tag: element('tag'),
    Typography: {
      Text: element('text'),
    },
  };
});

import {
  filterMarketItemsByCategories,
  MarketCategoryPills,
} from './MarketCategoryPills';
import { MarketSkeletonGrid } from './MarketSkeletonGrid';
import {
  computeMarketPermissionDiff,
  MarketPermissionDiffAlert,
} from './MarketPermissionDiffAlert';

describe('MarketCategoryPills quick capsules', () => {
  it('syncs capsule clicks with MarketFilterState categories and resets when toggled off', () => {
    let filters = emptyMarketFilters();
    const handleChange = vi.fn((next) => {
      filters = next;
    });
    const view = create(<MarketCategoryPills value={filters} onChange={handleChange} />);

    const allPill = view.root.findByProps({ 'data-capsule': 'all' });
    expect(allPill.props['aria-pressed']).toBe(true);

    const aiPill = view.root.findByProps({ 'data-capsule': 'ai' });
    act(() => {
      aiPill.props.onClick();
    });
    expect(filters.categories).toEqual(['ai-provider', 'skill']);

    view.update(<MarketCategoryPills value={filters} onChange={handleChange} />);
    expect(view.root.findByProps({ 'data-capsule': 'ai' }).props['aria-pressed']).toBe(true);
    expect(view.root.findByProps({ 'data-capsule': 'all' }).props['aria-pressed']).toBe(false);

    // Clicking active non-all capsule toggles back to all ([]).
    act(() => {
      view.root.findByProps({ 'data-capsule': 'ai' }).props.onClick();
    });
    expect(filters.categories).toEqual([]);
    view.unmount();
  });

  it('filters client market items cleanly by capsule categories', () => {
    const sample = [
      { id: 'a', category: 'datasource' },
      { id: 'b', category: 'skill' },
      { id: 'c', category: 'panel' },
    ] as MarketPlugin[];
    expect(filterMarketItemsByCategories(sample, []).map((p) => p.id)).toEqual(['a', 'b', 'c']);
    expect(filterMarketItemsByCategories(sample, ['ai-provider', 'skill']).map((p) => p.id)).toEqual(['b']);
    expect(filterMarketItemsByCategories(sample, ['panel']).map((p) => p.id)).toEqual(['c']);
  });
});

describe('MarketSkeletonGrid loading stage', () => {
  it('renders 6 shimmer skeleton cards with aria-busy and plugin-market-loading container', () => {
    const view = create(<MarketSkeletonGrid />);
    const container = view.root.findByProps({ className: 'plugin-market-loading' });
    expect(container.props['aria-busy']).toBe('true');
    const cards = view.root.findAllByProps({ 'data-testid': 'market-skeleton-card' });
    expect(cards).toHaveLength(6);
    view.unmount();
  });
});

describe('MarketPermissionDiffAlert update permission comparison', () => {
  it('distinguishes newly requested sensitive permissions from unchanged permissions', () => {
    const installed = ['host.log', 'host.connections.read'];
    const next = [
      'host.log',
      'host.connections.read',
      'host.connections.credentials',
      'ui.html-panel',
      'ui.editor-actions',
      'ui.datagrid-renderers',
    ];
    const diff = computeMarketPermissionDiff(installed, next);
    expect(diff).toEqual({
      added: ['host.connections.credentials', 'ui.html-panel', 'ui.editor-actions', 'ui.datagrid-renderers'],
      sensitiveAdded: ['host.connections.credentials', 'ui.html-panel'],
      unchanged: ['host.log', 'host.connections.read'],
      removed: [],
    });

    const view = create(
      <MarketPermissionDiffAlert
        installedPermissions={installed}
        nextPermissions={next}
      />,
    );
    const section = view.root.findByProps({ 'data-testid': 'market-permission-diff' });
    expect(section.props['data-has-added']).toBe('true');
    expect(section.props['data-has-sensitive']).toBe('true');
    expect(view.root.findByProps({ 'data-testid': 'market-permission-diff-sensitive' })).toBeTruthy();

    const credRow = view.root.findByProps({ 'data-permission': 'host.connections.credentials' });
    expect(credRow.props['data-sensitive']).toBe('true');

    const unchangedGroup = view.root.findByProps({ 'data-diff': 'unchanged' });
    const unchangedCodes = unchangedGroup.findAllByType('code').map((node) => node.children.join(''));
    expect(unchangedCodes).toContain('host.connections.read');
    view.unmount();
  });

  it('shows a clean no-new-permissions state when permissions are identical', () => {
    const view = create(
      <MarketPermissionDiffAlert
        installedPermissions={['host.log']}
        nextPermissions={['host.log']}
      />,
    );
    const section = view.root.findByProps({ 'data-testid': 'market-permission-diff' });
    expect(section.props['data-has-added']).toBe('false');
    expect(section.props['data-has-sensitive']).toBe('false');
    expect(view.root.findAllByProps({ 'data-testid': 'market-permission-diff-sensitive' })).toHaveLength(0);
    view.unmount();
  });
});
