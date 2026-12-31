import { useRef } from 'react';
import { Button, Input, Popover, Select, Tooltip } from 'antd';
import {
  AppstoreOutlined,
  ClearOutlined,
  FilterOutlined,
  ReloadOutlined,
  SearchOutlined,
  StarFilled,
} from '@ant-design/icons';
import { useI18n } from '../../i18n/provider';
import { GonaviSlidingActivePill } from '../../ui-kit/primitives/SlidingActivePill';
import { PluginLogo } from '../pluginManager/PluginLogo';
import { useMarketPluginIcon } from '../../pluginMarket/useMarketPluginIcon';
import {
  CATALOG_PLATFORMS,
  selectedPlatforms,
  type MarketFilterState,
} from '../../pluginMarket/catalogFilters';
import {
  MARKET_CATEGORY_CAPSULES,
  matchesCapsuleCategories,
} from '../../pluginMarket/MarketCategoryPills';
import { compareMarketVersions } from '../../pluginMarket/versionCompare';
import type { MarketPlugin, MarketSort, MarketSource } from '../../pluginMarket/types';
import { stripUrlScheme } from './pluginHubTypes';
import {
  cancelScheduledMarketDetailPrefetch,
  schedulePrefetchMarketDetail,
} from './pluginHubDetailCache';

interface MarketRowProps {
  plugin: MarketPlugin;
  source: MarketSource;
  installedVersion?: string;
  selected: boolean;
  retryKey: string;
  index: number;
  onSelect: () => void;
}

export function PluginHubMarketRow({
  plugin,
  source,
  installedVersion,
  selected,
  retryKey,
  index,
  onSelect,
}: MarketRowProps) {
  const { t } = useI18n();
  const remoteIcon = useMarketPluginIcon(plugin, source.sourceId, installedVersion === undefined, retryKey);
  const hasUpgrade = installedVersion !== undefined && compareMarketVersions(installedVersion, plugin.version) < 0;

  return (
    <button
      type="button"
      className={`gn-plugin-hub-row${selected ? ' is-active' : ''}`}
      data-plugin-id={plugin.id}
      data-source-id={source.sourceId}
      data-selected={selected ? 'true' : undefined}
      aria-selected={selected}
      style={index < 10 ? ({ '--gn-item-idx': index } as React.CSSProperties) : undefined}
      onMouseEnter={() => schedulePrefetchMarketDetail(source, plugin.id)}
      onMouseLeave={() => cancelScheduledMarketDetailPrefetch()}
      onFocus={() => schedulePrefetchMarketDetail(source, plugin.id)}
      onClick={onSelect}
    >
      <div className="gn-plugin-hub-row-icon">
        <PluginLogo
          pluginId={plugin.id}
          name={plugin.name}
          version={installedVersion ?? plugin.version}
          installed={installedVersion !== undefined}
          remoteSources={remoteIcon}
          retryKey={retryKey}
          fallback={<AppstoreOutlined aria-hidden />}
        />
      </div>
      <div className="gn-plugin-hub-row-body">
        <div className="gn-plugin-hub-row-top">
          <span className="gn-plugin-hub-row-name" title={plugin.name}>{plugin.name}</span>
          <div className="gn-plugin-hub-row-meta">
            {hasUpgrade ? (
              <span className="gn-plugin-hub-badge is-upgrade">
                {installedVersion} → {plugin.version}
              </span>
            ) : installedVersion !== undefined ? (
              <span className="gn-plugin-hub-badge is-installed">{t('plugin.market.versions.installed')}</span>
            ) : plugin.ratingCount > 0 ? (
              <span className="gn-plugin-hub-rating-mini">
                <StarFilled aria-hidden />
                {plugin.ratingAverage.toFixed(1)}
              </span>
            ) : null}
            {!hasUpgrade && <span className="gn-plugin-hub-version-chip">v{plugin.version}</span>}
          </div>
        </div>
        <span className="gn-plugin-hub-row-desc" title={plugin.description || plugin.id}>
          {plugin.description || plugin.id}
        </span>
      </div>
    </button>
  );
}

interface FilterPopoverBodyProps {
  sources: MarketSource[];
  filters: MarketFilterState;
  sort: MarketSort;
  onFiltersChange: (next: MarketFilterState) => void;
  onSortChange: (next: MarketSort) => void;
  onReset: () => void;
}

export function MarketFilterPopoverBody({
  sources,
  filters,
  sort,
  onFiltersChange,
  onSortChange,
  onReset,
}: FilterPopoverBodyProps) {
  const { t } = useI18n();
  return (
    <div className="gn-plugin-hub-filter-popover">
      <div className="gn-plugin-hub-filter-popover-head">
        <strong>{t('plugin.hub.filter.popover_title')}</strong>
        <Button size="small" type="text" icon={<ClearOutlined aria-hidden />} onClick={onReset}>
          {t('plugin.market.filters_reset')}
        </Button>
      </div>
      <div className="gn-plugin-hub-filter-field">
        <label>{t('plugin.hub.filter.sort_label')}</label>
        <Select
          size="small"
          value={sort}
          onChange={onSortChange}
          options={[
            { value: 'updated', label: t('plugin.market.sort_updated') },
            { value: 'rating', label: t('plugin.market.sort_rating') },
            { value: 'downloads', label: t('plugin.market.sort_downloads') },
          ]}
        />
      </div>
      {sources.length > 1 && (
        <div className="gn-plugin-hub-filter-field">
          <label>{t('plugin.market.filter_sources')}</label>
          <Select
            size="small"
            mode="multiple"
            allowClear
            maxTagCount="responsive"
            placeholder={t('plugin.market.filter_all_sources')}
            value={filters.sourceIds}
            onChange={(sourceIds: string[]) => onFiltersChange({ ...filters, sourceIds })}
            options={sources.map((s) => ({ value: s.sourceId, label: stripUrlScheme(s.baseUrl) }))}
          />
        </div>
      )}
      <div className="gn-plugin-hub-filter-field">
        <label>{t('plugin.market.filter_identity')}</label>
        <Select
          size="small"
          value={filters.official}
          onChange={(official: MarketFilterState['official']) => onFiltersChange({ ...filters, official })}
          options={[
            { value: '', label: t('plugin.market.filter_any_identity') },
            { value: 'official', label: t('plugin.market.official') },
            { value: 'community', label: t('plugin.market.filter_community') },
          ]}
        />
      </div>
      <div className="gn-plugin-hub-filter-field">
        <label>{t('plugin.market.filter_platforms')}</label>
        <Select
          size="small"
          mode="multiple"
          maxTagCount="responsive"
          value={filters.platforms.length ? filters.platforms : ['current']}
          onChange={(next: string[]) => onFiltersChange({ ...filters, platforms: selectedPlatforms(next, filters.platforms) })}
          options={[
            { value: 'current', label: t('plugin.market.filter_current_platform') },
            { value: 'all', label: t('plugin.market.filter_all_platforms') },
            ...CATALOG_PLATFORMS.map((p) => ({ value: p, label: p })),
          ]}
        />
      </div>
      <div className="gn-plugin-hub-filter-field">
        <label>{t('plugin.market.filter_author')}</label>
        <Input
          size="small"
          allowClear
          maxLength={200}
          value={filters.author}
          placeholder={t('plugin.market.filter_author_placeholder')}
          onChange={(event) => onFiltersChange({ ...filters, author: event.target.value })}
        />
      </div>
    </div>
  );
}

interface SearchBarProps {
  query: string;
  filterOpen: boolean;
  filterBadgeCount: number;
  enabledSources: MarketSource[];
  filters: MarketFilterState;
  sort: MarketSort;
  sourcesLoading: boolean;
  sourcesBusy: boolean;
  onQueryChange: (next: string) => void;
  onFilterOpenChange: (open: boolean) => void;
  onFiltersChange: (next: MarketFilterState) => void;
  onSortChange: (next: MarketSort) => void;
  onResetFilters: () => void;
  onRefresh: () => void;
}

export function MarketRailSearchBar({
  query,
  filterOpen,
  filterBadgeCount,
  enabledSources,
  filters,
  sort,
  sourcesLoading,
  sourcesBusy,
  onQueryChange,
  onFilterOpenChange,
  onFiltersChange,
  onSortChange,
  onResetFilters,
  onRefresh,
}: SearchBarProps) {
  const { t } = useI18n();
  return (
    <div className="gn-plugin-hub-search-row">
      <Input
        className="gn-plugin-hub-search-input"
        prefix={<SearchOutlined aria-hidden />}
        allowClear
        aria-label={t('plugin.market.search')}
        placeholder={t('plugin.market.search')}
        value={query}
        maxLength={200}
        onChange={(event) => onQueryChange(event.target.value)}
      />
      <Popover
        trigger="click"
        placement="bottomRight"
        open={filterOpen}
        onOpenChange={onFilterOpenChange}
        content={
          <MarketFilterPopoverBody
            sources={enabledSources}
            filters={filters}
            sort={sort}
            onFiltersChange={onFiltersChange}
            onSortChange={onSortChange}
            onReset={onResetFilters}
          />
        }
      >
        <Tooltip title={filterBadgeCount > 0 ? t('plugin.hub.filter.active_count', { count: filterBadgeCount }) : t('plugin.hub.filter.popover_title')}>
          <button
            type="button"
            className={`gn-plugin-hub-icon-btn${filterBadgeCount > 0 ? ' is-filtered' : ''}`}
            aria-label={t('plugin.hub.filter.popover_title')}
            data-testid="plugin-hub-filter-btn"
          >
            <FilterOutlined aria-hidden />
            {filterBadgeCount > 0 && <span className="gn-plugin-hub-filter-dot">{filterBadgeCount}</span>}
          </button>
        </Tooltip>
      </Popover>
      <Tooltip title={t('plugin.action.refresh')}>
        <button
          type="button"
          className="gn-plugin-hub-icon-btn"
          aria-label={t('plugin.action.refresh')}
          disabled={sourcesLoading || sourcesBusy}
          onClick={onRefresh}
        >
          <ReloadOutlined spin={sourcesBusy} aria-hidden />
        </button>
      </Tooltip>
    </div>
  );
}

interface CategoryCapsulesProps {
  categories: string[];
  onChange: (nextCategories: string[]) => void;
}

export function MarketCategoryCapsules({ categories, onChange }: CategoryCapsulesProps) {
  const { t } = useI18n();
  const capsuleRef = useRef<HTMLDivElement>(null);
  const capsuleLabels: Record<string, string> = {
    all: t('plugin.market.capsule.all'),
    database: t('plugin.market.capsule.database'),
    ops: t('plugin.market.capsule.ops'),
    ai: t('plugin.market.capsule.ai'),
    tools: t('plugin.market.capsule.tools'),
    appearance: t('plugin.market.capsule.appearance'),
  };

  return (
    <div
      ref={capsuleRef}
      className="gn-plugin-hub-capsules"
      role="group"
      aria-label={t('plugin.market.capsule.aria')}
    >
      <GonaviSlidingActivePill
        containerRef={capsuleRef}
        activeSelector='.gn-plugin-hub-capsule[data-active="true"]'
        deps={[categories.join('|')]}
        className="gn-plugin-hub-capsule-pill"
      />
      {MARKET_CATEGORY_CAPSULES.map((capsule) => {
        const active = matchesCapsuleCategories(categories, capsule.categories);
        return (
          <button
            key={capsule.key}
            type="button"
            className="gn-plugin-hub-capsule"
            data-capsule={capsule.key}
            data-active={active ? 'true' : undefined}
            aria-pressed={active}
            onClick={() => {
              const nextCategories = capsule.key !== 'all' && active ? [] : [...capsule.categories];
              onChange(nextCategories);
            }}
          >
            {capsuleLabels[capsule.key]}
          </button>
        );
      })}
    </div>
  );
}
