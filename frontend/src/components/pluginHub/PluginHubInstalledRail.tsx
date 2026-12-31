import { useRef, useState } from 'react';
import { Alert, Button, Empty, Input, Spin, Tooltip } from 'antd';
import {
  ArrowRightOutlined,
  CloudDownloadOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { useI18n } from '../../i18n/provider';
import { GonaviSlidingActivePill } from '../../ui-kit/primitives/SlidingActivePill';
import type { PluginStatus } from '../../plugins/types';
import type { PluginManagerState } from '../../plugins/usePluginManager';
import type { InstalledPluginUpdate } from '../../pluginMarket/installedPluginUpdates';
import { pluginStateTag } from '../../plugins/pluginStateTag';
import { PluginLogo } from '../pluginManager/PluginLogo';
import {
  computePluginFilterCounts,
  filterInstalledPlugins,
  findSafePluginUpdates,
  type PluginFilterKind,
} from '../pluginManager/PluginFilterToolbar';

export interface PluginHubInstalledRailProps {
  manager: PluginManagerState;
  updates: ReadonlyMap<string, InstalledPluginUpdate>;
  updatesLoading: boolean;
  updatesFailed: boolean;
  marketLogos: ReadonlyMap<string, string[]>;
  selectedId: string | null;
  onSelect: (pluginId: string) => void;
  onOpenMarket: () => void;
  onCheckUpdates: () => void;
  onRefresh: () => void;
  onStartBatchSafeUpdate: (safeList: InstalledPluginUpdate[]) => void;
}

interface InstalledRowProps {
  plugin: PluginStatus;
  index: number;
  selected: boolean;
  candidate?: InstalledPluginUpdate;
  logoSources?: string[];
  onSelect: (pluginId: string) => void;
}

function InstalledPluginRow({
  plugin,
  index,
  selected,
  candidate,
  logoSources,
  onSelect,
}: InstalledRowProps) {
  const id = plugin.manifest.id;
  const stateTag = pluginStateTag(plugin.state, plugin.desiredEnabled);
  const isError = Boolean(
    plugin.lastError
    || plugin.manifestDegraded
    || plugin.state === 'faulted'
    || plugin.state === 'blocked',
  );

  return (
    <button
      type="button"
      className={`gn-plugin-hub-row${selected ? ' is-active' : ''}`}
      data-plugin-id={id}
      data-state={stateTag.key}
      data-selected={selected ? 'true' : undefined}
      aria-selected={selected}
      style={index < 10 ? ({ '--gn-item-idx': index } as React.CSSProperties) : undefined}
      onClick={() => onSelect(id)}
    >
      <span className="gn-plugin-hub-status-dot" data-state={stateTag.key} aria-hidden="true" />
      <div className="gn-plugin-hub-row-icon">
        <PluginLogo
          pluginId={id}
          name={plugin.manifest.name}
          version={plugin.manifest.version}
          installed
          remoteSources={logoSources}
        />
      </div>
      <div className="gn-plugin-hub-row-body">
        <div className="gn-plugin-hub-row-top">
          <span className="gn-plugin-hub-row-name" title={plugin.manifest.name}>{plugin.manifest.name}</span>
          <div className="gn-plugin-hub-row-meta">
            {candidate ? (
              <span className="gn-plugin-hub-badge is-upgrade">
                {plugin.manifest.version} → {candidate.plugin.version}
              </span>
            ) : (
              <span className="gn-plugin-hub-version-chip">v{plugin.manifest.version}</span>
            )}
          </div>
        </div>
        <span
          className={`gn-plugin-hub-row-desc${isError ? ' is-error' : ''}`}
          title={plugin.lastError || plugin.manifest.description || id}
        >
          {plugin.lastError || plugin.manifest.description || id}
        </span>
      </div>
    </button>
  );
}

interface InstalledCapsulesProps {
  filter: PluginFilterKind;
  counts: ReturnType<typeof computePluginFilterCounts>;
  onChange: (next: PluginFilterKind) => void;
}

function InstalledStatusCapsules({ filter, counts, onChange }: InstalledCapsulesProps) {
  const { t } = useI18n();
  const capsuleRef = useRef<HTMLDivElement>(null);
  const statusPills: readonly { key: PluginFilterKind; label: string; count: number }[] = [
    { key: 'all', label: t('plugin.manager.filter.all'), count: counts.all },
    { key: 'running', label: t('plugin.manager.filter.running'), count: counts.running },
    { key: 'updatable', label: t('plugin.manager.filter.updatable'), count: counts.updatable },
    { key: 'isolated', label: t('plugin.manager.filter.isolated'), count: counts.isolated },
    { key: 'disabled', label: t('plugin.manager.filter.disabled'), count: counts.disabled },
  ];

  return (
    <div
      ref={capsuleRef}
      className="gn-plugin-hub-capsules"
      role="group"
      aria-label={t('plugin.manager.filter.aria')}
    >
      <GonaviSlidingActivePill
        containerRef={capsuleRef}
        activeSelector='.gn-plugin-hub-capsule[data-active="true"]'
        deps={[filter, counts.all, counts.running, counts.updatable, counts.isolated, counts.disabled]}
        className="gn-plugin-hub-capsule-pill"
      />
      {statusPills.map((pill) => {
        const active = filter === pill.key;
        return (
          <button
            key={pill.key}
            type="button"
            className="gn-plugin-hub-capsule"
            data-filter={pill.key}
            data-active={active ? 'true' : undefined}
            aria-pressed={active}
            onClick={() => onChange(pill.key)}
          >
            <span>{pill.label}</span>
            {pill.count > 0 && <span className="gn-plugin-hub-capsule-count">{pill.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

interface InstalledListProps {
  manager: PluginManagerState;
  filtered: PluginStatus[];
  updates: ReadonlyMap<string, InstalledPluginUpdate>;
  updatesFailed: boolean;
  marketLogos: ReadonlyMap<string, string[]>;
  selectedId: string | null;
  onSelect: (pluginId: string) => void;
  onOpenMarket: () => void;
  onResetFilters: () => void;
}

function InstalledPluginList({
  manager,
  filtered,
  updates,
  updatesFailed,
  marketLogos,
  selectedId,
  onSelect,
  onOpenMarket,
  onResetFilters,
}: InstalledListProps) {
  const { t } = useI18n();

  return (
    <div className="gn-plugin-hub-list" role="listbox" aria-label={t('plugin.manager.installed')}>
      {manager.error && (
        <div className="gn-plugin-hub-inline-alert">
          <Alert type="error" showIcon message={manager.error} />
        </div>
      )}
      {updatesFailed && (
        <div className="gn-plugin-hub-inline-alert">
          <Alert type="warning" showIcon message={t('plugin.update.check_failed')} />
        </div>
      )}
      {manager.loading && manager.plugins.length === 0 ? (
        <div className="gn-plugin-hub-list-loading" aria-busy="true">
          <Spin size="small" />
        </div>
      ) : !manager.error && manager.plugins.length === 0 ? (
        <div className="gn-plugin-hub-list-empty">
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('plugin.manager.empty')}>
            <Button size="small" type="primary" onClick={onOpenMarket}>
              {t('plugin.market.title')}
            </Button>
          </Empty>
        </div>
      ) : manager.plugins.length > 0 && filtered.length === 0 ? (
        <div className="gn-plugin-hub-list-empty">
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('plugin.manager.filter.empty')}>
            <Button size="small" onClick={onResetFilters}>
              {t('plugin.manager.filter.reset')}
            </Button>
          </Empty>
        </div>
      ) : (
        <div className="gn-plugin-hub-rows">
          {filtered.map((plugin, idx) => (
            <InstalledPluginRow
              key={plugin.manifest.id}
              plugin={plugin}
              index={idx}
              selected={selectedId === plugin.manifest.id}
              candidate={updates.get(plugin.manifest.id)}
              logoSources={marketLogos.get(plugin.manifest.id)}
              onSelect={onSelect}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function PluginHubInstalledRail({
  manager,
  updates,
  updatesLoading,
  updatesFailed,
  marketLogos,
  selectedId,
  onSelect,
  onOpenMarket,
  onCheckUpdates,
  onRefresh,
  onStartBatchSafeUpdate,
}: PluginHubInstalledRailProps) {
  const { t } = useI18n();
  const [filter, setFilter] = useState<PluginFilterKind>('all');
  const [keyword, setKeyword] = useState('');

  const counts = computePluginFilterCounts(manager.plugins, updates, manager.revoked);
  const filtered = filterInstalledPlugins(manager.plugins, filter, keyword, updates, manager.revoked);
  const safeUpdates = findSafePluginUpdates(manager.plugins, updates);

  return (
    <div className="gn-plugin-hub-rail-body" data-testid="plugin-hub-installed-rail">
      <div className="gn-plugin-hub-search-row">
        <Input
          className="gn-plugin-hub-search-input"
          prefix={<SearchOutlined aria-hidden />}
          allowClear
          aria-label={t('plugin.manager.search.placeholder')}
          placeholder={t('plugin.manager.search.placeholder')}
          value={keyword}
          maxLength={120}
          onChange={(event) => setKeyword(event.target.value)}
        />
        <Tooltip title={t('plugin.update.check')}>
          <button
            type="button"
            className="gn-plugin-hub-icon-btn"
            aria-label={t('plugin.update.check')}
            disabled={updatesLoading}
            onClick={onCheckUpdates}
          >
            <CloudDownloadOutlined aria-hidden />
          </button>
        </Tooltip>
        <Tooltip title={t('plugin.action.refresh')}>
          <button
            type="button"
            className="gn-plugin-hub-icon-btn"
            aria-label={t('plugin.action.refresh')}
            onClick={onRefresh}
          >
            <ReloadOutlined aria-hidden />
          </button>
        </Tooltip>
      </div>

      {safeUpdates.length > 0 && (
        <button
          type="button"
          className="gn-plugin-hub-safe-banner"
          data-testid="plugin-hub-safe-update-banner"
          disabled={!manager.runtime.managementAllowed || updatesLoading}
          onClick={() => onStartBatchSafeUpdate(safeUpdates)}
        >
          <SafetyCertificateOutlined aria-hidden />
          <span>{t('plugin.hub.banner.safe_updates', { count: safeUpdates.length })}</span>
          <ArrowRightOutlined className="gn-plugin-hub-safe-banner-arrow" aria-hidden />
        </button>
      )}

      {manager.plugins.length > 0 && (
        <InstalledStatusCapsules filter={filter} counts={counts} onChange={setFilter} />
      )}

      <InstalledPluginList
        manager={manager}
        filtered={filtered}
        updates={updates}
        updatesFailed={updatesFailed}
        marketLogos={marketLogos}
        selectedId={selectedId}
        onSelect={onSelect}
        onOpenMarket={onOpenMarket}
        onResetFilters={() => {
          setFilter('all');
          setKeyword('');
        }}
      />
    </div>
  );
}
