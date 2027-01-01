import { useEffect, useState } from 'react';
import { Alert, Button, Empty, Spin } from 'antd';
import { useI18n } from '../../i18n/provider';
import { useSourceCatalog } from '../../pluginMarket/useSourceCatalog';
import { emptyMarketFilters, type MarketFilterState } from '../../pluginMarket/catalogFilters';
import { SourceErrorNotice } from '../../pluginMarket/SourceErrorNotice';
import type { MarketSort, MarketSource } from '../../pluginMarket/types';
import { activeMarketFilterCount, stripUrlScheme, type MarketPluginSelection } from './pluginHubTypes';
import { cancelScheduledMarketDetailPrefetch } from './pluginHubDetailCache';
import {
  MarketCategoryCapsules,
  MarketRailSearchBar,
  PluginHubMarketRow,
} from './PluginHubMarketRailParts';

interface SourceSectionProps {
  source: MarketSource;
  showSourceHeader: boolean;
  query: string;
  sort: MarketSort;
  filters: MarketFilterState;
  revision: number;
  installed: ReadonlyMap<string, string>;
  selected: MarketPluginSelection | null;
  onSelect: (selection: MarketPluginSelection) => void;
  onClearSearch: () => void;
  allowAutoSelect: boolean;
}

function PluginHubMarketSourceSection({
  source,
  showSourceHeader,
  query,
  sort,
  filters,
  revision,
  installed,
  selected,
  onSelect,
  onClearSearch,
  allowAutoSelect,
}: SourceSectionProps) {
  const { t } = useI18n();
  const catalog = useSourceCatalog(source.sourceId, source.trustedOfficial, query, sort, revision, filters);

  useEffect(() => {
    if (!allowAutoSelect || selected !== null || catalog.loading || catalog.items.length === 0) return;
    const first = catalog.items[0];
    onSelect({ id: first.id, source, preview: first });
  }, [allowAutoSelect, catalog.items, catalog.loading, onSelect, selected, source]);

  return (
    <div className="gn-plugin-hub-source-group" data-source-id={source.sourceId}>
      {showSourceHeader && (
        <div className="gn-plugin-hub-source-divider">
          <span title={source.baseUrl}>{stripUrlScheme(source.baseUrl)}</span>
          {source.trustedOfficial && <span className="gn-plugin-hub-source-official">{t('plugin.market.official')}</span>}
        </div>
      )}
      {catalog.stale && (
        <div className="gn-plugin-hub-inline-alert">
          <Alert type="warning" showIcon message={t('plugin.market.cached')} />
        </div>
      )}
      {catalog.warning && (
        <div className="gn-plugin-hub-inline-alert">
          <Alert type="warning" showIcon message={catalog.warning} />
        </div>
      )}
      {catalog.error && (
        <div className="gn-plugin-hub-inline-alert">
          <SourceErrorNotice source={source.baseUrl} error={catalog.error} onRetry={catalog.reload} />
        </div>
      )}
      {catalog.loading && catalog.items.length === 0 ? (
        <div className="gn-plugin-hub-list-loading" aria-busy="true">
          <Spin size="small" />
          <span>{t('plugin.market.loading_skeleton')}</span>
        </div>
      ) : !catalog.error && catalog.items.length === 0 ? (
        <div className="gn-plugin-hub-list-empty">
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={t(query ? 'plugin.market.empty_search' : 'plugin.market.empty')}
          >
            <Button size="small" onClick={query ? onClearSearch : catalog.reload}>
              {t(query ? 'plugin.market.reset_search' : 'plugin.action.refresh')}
            </Button>
          </Empty>
        </div>
      ) : (
        <div className="gn-plugin-hub-rows">
          {catalog.items.map((plugin, idx) => (
            <PluginHubMarketRow
              key={plugin.id}
              plugin={plugin}
              source={source}
              installedVersion={installed.get(plugin.id)}
              selected={selected?.id === plugin.id && selected?.source.sourceId === source.sourceId}
              retryKey={`${revision}:${catalog.reloadToken}`}
              index={idx}
              onSelect={() => onSelect({ id: plugin.id, source, preview: plugin })}
            />
          ))}
        </div>
      )}
      {(catalog.page > 1 || catalog.canNext) && (
        <div className="gn-plugin-hub-pager">
          <Button size="small" type="text" disabled={catalog.loading || catalog.refreshing || catalog.page <= 1} onClick={catalog.previous}>
            {t('plugin.market.source_previous')}
          </Button>
          <span className="gn-plugin-hub-pager-info">{catalog.page}</span>
          <Button size="small" type="text" disabled={catalog.loading || catalog.refreshing || !catalog.canNext} onClick={catalog.next}>
            {t('plugin.market.source_next')}
          </Button>
        </div>
      )}
    </div>
  );
}

export interface PluginHubMarketRailProps {
  sources: MarketSource[];
  sourcesLoading: boolean;
  sourcesBusy: boolean;
  sourcesError: string;
  revision: number;
  installed: ReadonlyMap<string, string>;
  selected: MarketPluginSelection | null;
  onSelect: (selection: MarketPluginSelection) => void;
  onRefresh: () => void;
}

export function PluginHubMarketRail({
  sources,
  sourcesLoading,
  sourcesBusy,
  sourcesError,
  revision,
  installed,
  selected,
  onSelect,
  onRefresh,
}: PluginHubMarketRailProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<MarketFilterState>(emptyMarketFilters);
  const [sort, setSort] = useState<MarketSort>('updated');
  const [filterOpen, setFilterOpen] = useState(false);

  useEffect(() => () => cancelScheduledMarketDetailPrefetch(), []);

  const enabledSources = sources.filter((source) => source.enabled);
  const visibleSources = enabledSources.filter(
    (source) => filters.sourceIds.length === 0 || filters.sourceIds.includes(source.sourceId),
  );
  const filterBadgeCount = activeMarketFilterCount(filters) + (sort !== 'updated' ? 1 : 0);

  return (
    <div className="gn-plugin-hub-rail-body" data-testid="plugin-hub-market-rail">
      <MarketRailSearchBar
        query={query}
        filterOpen={filterOpen}
        filterBadgeCount={filterBadgeCount}
        enabledSources={enabledSources}
        filters={filters}
        sort={sort}
        sourcesLoading={sourcesLoading}
        sourcesBusy={sourcesBusy}
        onQueryChange={setQuery}
        onFilterOpenChange={setFilterOpen}
        onFiltersChange={setFilters}
        onSortChange={setSort}
        onResetFilters={() => {
          setFilters(emptyMarketFilters());
          setSort('updated');
          setQuery('');
        }}
        onRefresh={onRefresh}
      />

      <MarketCategoryCapsules
        categories={filters.categories}
        onChange={(categories) => setFilters({ ...filters, categories })}
      />

      <div className="gn-plugin-hub-list" role="listbox" aria-label={t('plugin.market.title')}>
        {sourcesError && (
          <div className="gn-plugin-hub-inline-alert">
            <Alert type="error" showIcon message={t('plugin.market.unavailable')} description={sourcesError} />
          </div>
        )}
        {sourcesLoading && sources.length === 0 && (
          <div className="gn-plugin-hub-list-loading" aria-busy="true">
            <Spin size="small" />
            <span>{t('plugin.market.loading_skeleton')}</span>
          </div>
        )}
        {!sourcesLoading && !sourcesError && enabledSources.length === 0 && (
          <div className="gn-plugin-hub-inline-alert">
            <Alert type="info" showIcon message={t('plugin.market.sources_none_enabled')} />
          </div>
        )}
        {!sourcesLoading && enabledSources.length > 0 && visibleSources.length === 0 && (
          <div className="gn-plugin-hub-inline-alert">
            <Alert type="info" showIcon message={t('plugin.market.filter_no_sources')} />
          </div>
        )}
        {visibleSources.map((source, idx) => (
          <PluginHubMarketSourceSection
            key={source.sourceId}
            source={source}
            showSourceHeader={visibleSources.length > 1}
            query={query}
            sort={sort}
            filters={filters}
            revision={revision}
            installed={installed}
            selected={selected}
            onSelect={onSelect}
            onClearSearch={() => setQuery('')}
            allowAutoSelect={idx === 0}
          />
        ))}
      </div>
    </div>
  );
}
