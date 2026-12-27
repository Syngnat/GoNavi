import { useRef } from 'react';
import { GonaviSlidingActivePill } from '../ui-kit/primitives/SlidingActivePill';
import { useI18n } from '../i18n/provider';
import type { MarketFilterState } from './catalogFilters';
import type { MarketPlugin } from './types';

export type MarketCapsuleKey = 'all' | 'database' | 'ops' | 'ai' | 'tools' | 'appearance';

export interface MarketCapsuleDefinition {
  key: MarketCapsuleKey;
  categories: readonly string[];
}

export const MARKET_CATEGORY_CAPSULES: readonly MarketCapsuleDefinition[] = [
  { key: 'all', categories: [] },
  { key: 'database', categories: ['datasource'] },
  { key: 'ops', categories: ['ops'] },
  { key: 'ai', categories: ['ai-provider', 'skill'] },
  { key: 'tools', categories: ['exporter', 'command'] },
  { key: 'appearance', categories: ['panel'] },
];

export function matchesCapsuleCategories(
  selected: readonly string[],
  target: readonly string[],
): boolean {
  if (target.length === 0) return selected.length === 0;
  if (selected.length !== target.length) return false;
  const set = new Set(selected);
  return target.every((item) => set.has(item));
}

export function filterMarketItemsByCategories(
  items: readonly MarketPlugin[],
  categories: readonly string[],
): MarketPlugin[] {
  if (categories.length === 0) return [...items];
  const allowed = new Set(categories);
  return items.filter((item) => Boolean(item.category && allowed.has(item.category)));
}

interface Props {
  value: MarketFilterState;
  onChange: (next: MarketFilterState) => void;
}

export function MarketCategoryPills({ value, onChange }: Props) {
  const { t } = useI18n();
  const navRef = useRef<HTMLElement>(null);
  const labels: Record<MarketCapsuleKey, string> = {
    all: t('plugin.market.capsule.all', { defaultValue: 'All' }),
    database: t('plugin.market.capsule.database', { defaultValue: 'Database' }),
    ops: t('plugin.market.capsule.ops', { defaultValue: 'Ops' }),
    ai: t('plugin.market.capsule.ai', { defaultValue: 'AI' }),
    tools: t('plugin.market.capsule.tools', { defaultValue: 'Export / Tools' }),
    appearance: t('plugin.market.capsule.appearance', { defaultValue: 'Panels / UI' }),
  };

  return (
    <nav
      ref={navRef}
      className="plugin-market-category-pills"
      data-testid="market-category-pills"
      aria-label={t('plugin.market.capsule.aria', { defaultValue: 'Quick plugin categories' })}
    >
      <GonaviSlidingActivePill
        containerRef={navRef}
        activeSelector='.plugin-market-category-pill[data-active="true"]'
        deps={[value.categories.join('|')]}
        className="gn-market-pills-active-pill"
      />
      {MARKET_CATEGORY_CAPSULES.map((capsule) => {
        const active = matchesCapsuleCategories(value.categories, capsule.categories);
        return (
          <button
            key={capsule.key}
            type="button"
            className="plugin-market-category-pill"
            data-capsule={capsule.key}
            data-active={active ? 'true' : undefined}
            aria-pressed={active}
            onClick={() => {
              const nextCategories =
                capsule.key !== 'all' && active ? [] : [...capsule.categories];
              onChange({ ...value, categories: nextCategories });
            }}
          >
            {labels[capsule.key]}
          </button>
        );
      })}
    </nav>
  );
}
