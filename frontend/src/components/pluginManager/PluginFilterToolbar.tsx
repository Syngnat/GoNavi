import type { PluginStatus } from '../../plugins/types';
import type { InstalledPluginUpdate } from '../../pluginMarket/installedPluginUpdates';
import { useI18n } from '../../i18n/provider';

export type PluginFilterKind = 'all' | 'running' | 'updatable' | 'isolated' | 'disabled';

export interface PluginFilterCounts {
  all: number;
  running: number;
  updatable: number;
  isolated: number;
  disabled: number;
}

export function isPluginIsolated(plugin: PluginStatus, revoked: ReadonlySet<string>): boolean {
  const id = plugin.manifest?.id ?? '';
  return (
    plugin.state === 'faulted'
    || plugin.state === 'blocked'
    || Boolean(plugin.manifestDegraded)
    || Boolean(plugin.lastError)
    || revoked.has(id)
  );
}

export function isPluginRunningHealthy(plugin: PluginStatus, revoked: ReadonlySet<string>): boolean {
  const id = plugin.manifest?.id ?? '';
  return plugin.state === 'running' && Boolean(plugin.desiredEnabled) && !revoked.has(id);
}

export function isPluginDisabledState(plugin: PluginStatus): boolean {
  return plugin.desiredEnabled === false || plugin.state === 'disabled';
}

export function computePluginFilterCounts(
  plugins: readonly PluginStatus[],
  updates: ReadonlyMap<string, InstalledPluginUpdate>,
  revoked: ReadonlySet<string>,
): PluginFilterCounts {
  let running = 0;
  let updatable = 0;
  let isolated = 0;
  let disabled = 0;
  for (const plugin of plugins) {
    const id = plugin.manifest?.id ?? '';
    if (isPluginRunningHealthy(plugin, revoked)) running += 1;
    if (id && updates.has(id)) updatable += 1;
    if (isPluginIsolated(plugin, revoked)) isolated += 1;
    if (isPluginDisabledState(plugin)) disabled += 1;
  }
  return {
    all: plugins.length,
    running,
    updatable,
    isolated,
    disabled,
  };
}

export function filterInstalledPlugins(
  plugins: readonly PluginStatus[],
  filter: PluginFilterKind,
  keyword: string,
  updates: ReadonlyMap<string, InstalledPluginUpdate>,
  revoked: ReadonlySet<string>,
): PluginStatus[] {
  const normalizedKeyword = keyword.trim().toLowerCase();
  return plugins.filter((plugin) => {
    const id = plugin.manifest?.id ?? '';
    const name = plugin.manifest?.name ?? '';
    if (filter === 'running' && !isPluginRunningHealthy(plugin, revoked)) return false;
    if (filter === 'updatable' && !(id && updates.has(id))) return false;
    if (filter === 'isolated' && !isPluginIsolated(plugin, revoked)) return false;
    if (filter === 'disabled' && !isPluginDisabledState(plugin)) return false;
    if (!normalizedKeyword) return true;
    return (
      name.toLowerCase().includes(normalizedKeyword)
      || id.toLowerCase().includes(normalizedKeyword)
    );
  });
}

export function findSafePluginUpdates(
  plugins: readonly PluginStatus[],
  updates: ReadonlyMap<string, InstalledPluginUpdate>,
): InstalledPluginUpdate[] {
  const safe: InstalledPluginUpdate[] = [];
  for (const plugin of plugins) {
    const id = plugin.manifest?.id;
    if (!id || plugin.manifestDegraded) continue;
    const candidate = updates.get(id);
    if (!candidate || candidate.installedVersion !== plugin.manifest.version) continue;
    if (!candidate.source.trustedOfficial) continue;
    const nextPerms = candidate.plugin.manifest?.permissions;
    if (!Array.isArray(nextPerms)) {
      continue;
    }
    const currentPerms = new Set(plugin.manifest.permissions ?? []);
    if (nextPerms.some((perm) => !currentPerms.has(perm))) {
      continue;
    }
    safe.push(candidate);
  }
  return safe;
}

interface Props {
  counts: PluginFilterCounts;
  filter: PluginFilterKind;
  keyword: string;
  safeUpdateCount: number;
  batchUpdateDisabled: boolean;
  onFilterChange: (next: PluginFilterKind) => void;
  onKeywordChange: (next: string) => void;
  onBatchSafeUpdate: () => void;
}

export function PluginFilterToolbar({
  counts,
  filter,
  keyword,
  safeUpdateCount,
  batchUpdateDisabled,
  onFilterChange,
  onKeywordChange,
  onBatchSafeUpdate,
}: Props) {
  const { t } = useI18n();
  const pills: readonly { key: PluginFilterKind; label: string; count: number }[] = [
    { key: 'all', label: t('plugin.manager.filter.all', { defaultValue: 'All' }), count: counts.all },
    { key: 'running', label: t('plugin.manager.filter.running', { defaultValue: 'Running' }), count: counts.running },
    { key: 'updatable', label: t('plugin.manager.filter.updatable', { defaultValue: 'Updates' }), count: counts.updatable },
    { key: 'isolated', label: t('plugin.manager.filter.isolated', { defaultValue: 'Faulted / Isolated' }), count: counts.isolated },
    { key: 'disabled', label: t('plugin.manager.filter.disabled', { defaultValue: 'Disabled' }), count: counts.disabled },
  ];

  return (
    <div className="plugin-filter-toolbar" data-testid="plugin-filter-toolbar">
      <div
        className="plugin-filter-pills"
        role="group"
        aria-label={t('plugin.manager.filter.aria', { defaultValue: 'Filter installed plugins' })}
      >
        {pills.map((pill) => {
          const active = filter === pill.key;
          return (
            <button
              key={pill.key}
              type="button"
              className="plugin-filter-pill"
              data-filter={pill.key}
              data-active={active ? 'true' : undefined}
              aria-pressed={active}
              onClick={() => onFilterChange(pill.key)}
            >
              <span>{pill.label}</span>
              <span className="plugin-filter-pill-count">{pill.count}</span>
            </button>
          );
        })}
      </div>
      <div className="plugin-filter-controls">
        <div className="plugin-filter-search">
          <svg className="plugin-filter-search-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path
              fill="currentColor"
              d="M11.5 7a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0Zm-.82 4.74a6 6 0 1 1 1.06-1.06l2.79 2.79a.75.75 0 1 1-1.06 1.06l-2.79-2.79Z"
            />
          </svg>
          <input
            type="search"
            className="plugin-filter-search-input"
            aria-label={t('plugin.manager.search.placeholder', { defaultValue: 'Search by plugin name or ID' })}
            placeholder={t('plugin.manager.search.placeholder', { defaultValue: 'Search by plugin name or ID' })}
            value={keyword}
            maxLength={120}
            onChange={(event) => onKeywordChange(event.target.value)}
          />
          {keyword && (
            <button
              type="button"
              className="plugin-filter-search-clear"
              aria-label={t('plugin.manager.search.clear', { defaultValue: 'Clear plugin filter search' })}
              onClick={() => onKeywordChange('')}
            >
              ×
            </button>
          )}
        </div>
        {safeUpdateCount > 0 && (
          <button
            type="button"
            className="plugin-batch-safe-update-btn"
            data-testid="plugin-batch-safe-update"
            disabled={batchUpdateDisabled}
            onClick={() => {
              if (!batchUpdateDisabled) onBatchSafeUpdate();
            }}
          >
            {t('plugin.manager.batch_safe_update', {
              count: safeUpdateCount,
              defaultValue: 'Batch Safe Update ({{count}})',
            })}
          </button>
        )}
      </div>
    </div>
  );
}
