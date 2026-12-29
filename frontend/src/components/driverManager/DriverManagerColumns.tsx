import { useRef } from 'react';
import { Empty, Input, Select } from 'antd';
import { t } from '../../i18n';
import { GonaviSlidingActivePill } from '../../ui-kit/primitives/SlidingActivePill';
import { Text, type DriverListSortKey } from './driverManagerModel';
import type { DriverManagerModalProps } from '../DriverManagerModal';
import type { DriverManagerNetworkSummaryApi } from './driverManagerNetworkSummary';
import type { DriverManagerDetailViewApi } from './useDriverManagerDetailView';
import type { DriverManagerRowsApi } from './useDriverManagerRows';
import type { DriverManagerStateApi } from './useDriverManagerState';
import type { DriverManagerStatusLoadingApi } from './useDriverManagerStatusLoading';

const SearchGlyph = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <circle cx="7.2" cy="7.2" r="4.8" stroke="currentColor" strokeWidth="1.45" />
    <path d="M10.9 10.9L13.8 13.8" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
  </svg>
);

export interface DriverManagerColumnsProps {
  embedded: Exclude<DriverManagerModalProps['embedded'], undefined>;
  refreshStatus: DriverManagerStatusLoadingApi['refreshStatus'];
  loading: DriverManagerStateApi['loading'];
  networkTooltipTitle: DriverManagerNetworkSummaryApi['networkTooltipTitle'];
  networkDotTone: DriverManagerNetworkSummaryApi['networkDotTone'];
  checkNetworkStatus: DriverManagerStatusLoadingApi['checkNetworkStatus'];
  networkChecking: DriverManagerStateApi['networkChecking'];
  onChangeDownloadSource: DriverManagerModalProps['onChangeDownloadSource'];
  downloadSource: DriverManagerModalProps['downloadSource'];
  darkMode: DriverManagerStateApi['darkMode'];
  downloadSourceMeta: DriverManagerNetworkSummaryApi['downloadSourceMeta'];
  driverManagerTheme: DriverManagerStateApi['driverManagerTheme'];
  downloadSourceSwitching: Exclude<DriverManagerModalProps['downloadSourceSwitching'], undefined>;
  statusSummary: DriverManagerRowsApi['statusSummary'];
  driverFilter: DriverManagerStateApi['driverFilter'];
  setDriverFilter: DriverManagerStateApi['setDriverFilter'];
  searchKeyword: DriverManagerStateApi['searchKeyword'];
  setSearchKeyword: DriverManagerStateApi['setSearchKeyword'];
  driverSortKey: DriverManagerStateApi['driverSortKey'];
  setDriverSortKey: DriverManagerStateApi['setDriverSortKey'];
  initialStatusLoading: DriverManagerRowsApi['initialStatusLoading'];
  visibleRows: DriverManagerRowsApi['visibleRows'];
  renderDriverListItem: DriverManagerDetailViewApi['renderDriverListItem'];
  selectedRow: DriverManagerRowsApi['selectedRow'];
  renderDriverDetail: DriverManagerDetailViewApi['renderDriverDetail'];
  normalizedSearchKeyword: DriverManagerRowsApi['normalizedSearchKeyword'];
  renderDriverLogSection: DriverManagerDetailViewApi['renderDriverLogSection'];
}

export const DriverManagerColumns = ({
  embedded,
  loading,
  statusSummary,
  driverFilter,
  setDriverFilter,
  searchKeyword,
  setSearchKeyword,
  driverSortKey,
  setDriverSortKey,
  initialStatusLoading,
  visibleRows,
  renderDriverListItem,
  selectedRow,
  renderDriverDetail,
  normalizedSearchKeyword,
  renderDriverLogSection,
}: DriverManagerColumnsProps) => {
  const filterBarRef = useRef<HTMLDivElement | null>(null);
  const filterChips = [
    { key: 'all', label: t('driver.modal.stats.total'), count: statusSummary.total },
    { key: 'needsUpdate', label: t('driver.modal.stats.needsUpdate'), count: statusSummary.needsUpdate, tone: 'needsUpdate' },
    { key: 'enabled', label: t('driver.modal.stats.enabled'), count: statusSummary.enabled, tone: 'enabled' },
    { key: 'notEnabled', label: t('driver.modal.stats.notEnabled'), count: statusSummary.notEnabled },
  ] as const;

  const sortOptions = [
    { value: 'name', label: t('driver.modal.list.sortByName') },
    { value: 'status', label: t('driver.modal.list.sortByStatus') },
    { value: 'size', label: t('driver.modal.list.sortBySize') },
    { value: 'version', label: t('driver.modal.list.sortByVersion') },
  ];

  const renderFilterBar = () => (
    <div ref={filterBarRef} className="driver-manager-filterbar">
      {embedded ? (
        <GonaviSlidingActivePill
          containerRef={filterBarRef}
          activeSelector=".driver-manager-filter-chip.is-active"
          deps={[driverFilter, statusSummary.total, statusSummary.needsUpdate, statusSummary.enabled, statusSummary.notEnabled]}
        />
      ) : null}
      {filterChips.map((chip) => (
        <button
          key={chip.key}
          type="button"
          data-tone={'tone' in chip ? chip.tone : undefined}
          aria-pressed={driverFilter === chip.key}
          className={`driver-manager-filter-chip${driverFilter === chip.key ? ' is-active' : ''}`}
          onClick={() => setDriverFilter(chip.key)}
        >
          <span>{chip.label}</span>
          <span className="driver-manager-filter-chip-count">{chip.count}</span>
        </button>
      ))}
    </div>
  );

  return (
    <div className="driver-manager-columns">
      <aside className="driver-manager-list-pane">
        {embedded ? (
          <div className="driver-manager-a-rail-controls">
            <div className="driver-manager-a-search-row">
              <Input
                allowClear
                size="small"
                prefix={<span className="driver-manager-a-search-icon"><SearchGlyph /></span>}
                placeholder={t('driver.modal.toolbar.searchPlaceholder')}
                value={searchKeyword}
                onChange={(event) => setSearchKeyword(event.target.value)}
                className="driver-manager-a-search-input"
              />
              <Select
                size="small"
                className="driver-manager-a-sort-select"
                value={driverSortKey}
                popupMatchSelectWidth={false}
                aria-label={t('driver.modal.list.sortLabel')}
                options={sortOptions}
                onChange={(value) => setDriverSortKey(value as DriverListSortKey)}
              />
            </div>
            {renderFilterBar()}
          </div>
        ) : (
          <>
            {renderFilterBar()}
            <div className="driver-manager-list-head">
              {loading ? (
                <Text type="secondary" className="driver-manager-list-head-loading">
                  {t('driver.modal.status.refreshing')}
                </Text>
              ) : null}
              <Input.Search
                allowClear
                size="small"
                placeholder={t('driver.modal.toolbar.searchPlaceholder')}
                value={searchKeyword}
                onChange={(event) => setSearchKeyword(event.target.value)}
                className="driver-manager-list-search is-in-head"
              />
              <div className="driver-manager-list-head-right">
                <Select
                  size="small"
                  className="driver-manager-list-head-sort"
                  value={driverSortKey}
                  popupMatchSelectWidth={false}
                  variant="borderless"
                  aria-label={t('driver.modal.list.sortLabel')}
                  options={sortOptions}
                  onChange={(value) => setDriverSortKey(value as DriverListSortKey)}
                />
              </div>
            </div>
          </>
        )}
        <div className="driver-manager-list" aria-busy={initialStatusLoading}>
          {initialStatusLoading ? null : visibleRows.map(renderDriverListItem)}
        </div>
      </aside>
      <section className="driver-manager-detail" aria-live="polite">
        {embedded ? (
          <>
            <div className="driver-manager-a-detail-scroll">
              {selectedRow ? (
                renderDriverDetail(selectedRow)
              ) : initialStatusLoading ? null : (
                <div className="driver-manager-a-empty-detail">
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description={normalizedSearchKeyword
                      ? t('driver.modal.empty.noMatch', { keyword: String(searchKeyword || '').trim() })
                      : t('driver.modal.empty.noData')}
                  />
                </div>
              )}
            </div>
            {selectedRow ? renderDriverLogSection(selectedRow) : null}
          </>
        ) : (
          <>
            {selectedRow ? (
              renderDriverDetail(selectedRow)
            ) : initialStatusLoading ? null : (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={normalizedSearchKeyword
                  ? t('driver.modal.empty.noMatch', { keyword: String(searchKeyword || '').trim() })
                  : t('driver.modal.empty.noData')}
              />
            )}
            {selectedRow ? renderDriverLogSection(selectedRow) : null}
          </>
        )}
      </section>
    </div>
  );
};
