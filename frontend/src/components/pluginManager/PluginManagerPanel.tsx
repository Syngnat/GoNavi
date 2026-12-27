import { useEffect, useState } from 'react';
import { Alert, Button, Empty, Pagination, Spin, Tabs, Tag, Typography } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import { useI18n } from '../../i18n/provider';
import { usePluginManager, type PluginManagerState } from '../../plugins/usePluginManager';
import { notifyPluginLifecycle } from '../../plugins/events';
import { PluginMarketPanel } from '../../pluginMarket/PluginMarketPanel';
import { MarketDetailDrawer } from '../../pluginMarket/MarketDetailDrawer';
import { useInstalledPluginUpdates } from '../../pluginMarket/useInstalledPluginUpdates';
import { useInstalledPluginIconSources } from '../../pluginMarket/useInstalledPluginIconSources';
import type { InstalledPluginUpdate } from '../../pluginMarket/installedPluginUpdates';
import { LocalInstallPanel } from './LocalInstallPanel';
import { PluginCard } from './PluginCard';
import {
  computePluginFilterCounts,
  filterInstalledPlugins,
  findSafePluginUpdates,
  PluginFilterToolbar,
  type PluginFilterKind,
} from './PluginFilterToolbar';
import './pluginManager.css';

interface InstalledTabBodyProps {
  manager: PluginManagerState;
  updates: ReturnType<typeof useInstalledPluginUpdates>;
  marketLogos: ReadonlyMap<string, string[]>;
  expandedId: string | null;
  onExpandChange: (next: string | null) => void;
  onOpenMarket: () => void;
  onRefresh: () => void;
  onInstalledChanged: () => void;
  onSelectSingleUpdate: (update: InstalledPluginUpdate) => void;
  onStartBatchSafeUpdate: (safeList: InstalledPluginUpdate[]) => void;
}

function InstalledPluginsView({
  manager,
  updates,
  marketLogos,
  expandedId,
  onExpandChange,
  onOpenMarket,
  onRefresh,
  onInstalledChanged,
  onSelectSingleUpdate,
  onStartBatchSafeUpdate,
}: InstalledTabBodyProps) {
  const { t } = useI18n();
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState<PluginFilterKind>('all');
  const [keyword, setKeyword] = useState('');

  const counts = computePluginFilterCounts(manager.plugins, updates.updates, manager.revoked);
  const filteredPlugins = filterInstalledPlugins(manager.plugins, filter, keyword, updates.updates, manager.revoked);
  const safeUpdates = findSafePluginUpdates(manager.plugins, updates.updates);
  const currentPage = Math.min(page, Math.max(1, Math.ceil(filteredPlugins.length / 10)));

  return (
    <div className="plugin-installed-layout">
      <section className="plugin-library plugin-stack" aria-label={t('plugin.manager.installed')}>
        <header className="plugin-library-header">
          <div className="plugin-library-heading">
            <Typography.Text strong>{t('plugin.manager.installed')}</Typography.Text>
            <Tag>{manager.plugins.length}</Tag>
          </div>
          <div className="plugin-library-actions">
            <Button type="text" loading={updates.loading} onClick={() => void updates.reload()}>{t('plugin.update.check')}</Button>
            <Button type="text" icon={<ReloadOutlined aria-hidden />} onClick={onRefresh}>{t('plugin.action.refresh')}</Button>
          </div>
        </header>
        {manager.plugins.length > 0 && (
          <PluginFilterToolbar
            counts={counts}
            filter={filter}
            keyword={keyword}
            safeUpdateCount={safeUpdates.length}
            batchUpdateDisabled={!manager.runtime.managementAllowed || updates.loading}
            onFilterChange={(next) => { setFilter(next); setPage(1); }}
            onKeywordChange={(next) => { setKeyword(next); setPage(1); }}
            onBatchSafeUpdate={() => onStartBatchSafeUpdate(safeUpdates)}
          />
        )}
        {manager.error && <Alert showIcon type="error" message={manager.error} />}
        {updates.failed && <Alert showIcon type="warning" message={t('plugin.update.check_failed')} />}
        {updates.checked && !updates.failed && updates.sources.length === 0 && manager.plugins.length > 0 && (
          <Alert type="info" showIcon message={t('plugin.market.sources_none_enabled')} />
        )}
        {manager.loading ? (
          <div className="plugin-library-state" aria-busy="true"><Spin /></div>
        ) : !manager.error && manager.plugins.length === 0 ? (
          <div className="plugin-library-state">
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('plugin.manager.empty')}>
              <Button type="primary" onClick={onOpenMarket}>{t('plugin.market.title')}</Button>
            </Empty>
          </div>
        ) : manager.plugins.length > 0 && filteredPlugins.length === 0 ? (
          <div className="plugin-filter-empty" data-testid="plugin-filter-empty">
            <span>{t('plugin.manager.filter.empty', { defaultValue: 'No installed plugins match the current filter.' })}</span>
            <button type="button" className="plugin-filter-reset-btn" onClick={() => { setFilter('all'); setKeyword(''); setPage(1); }}>
              {t('plugin.manager.filter.reset', { defaultValue: 'Reset Filter' })}
            </button>
          </div>
        ) : null}
        <div className="plugin-installed-grid">
          {filteredPlugins.slice((currentPage - 1) * 10, currentPage * 10).map((plugin) => {
            const candidate = updates.updates.get(plugin.manifest.id);
            return (
              <PluginCard
                key={plugin.manifest.id}
                plugin={plugin}
                manager={manager}
                logoSources={marketLogos.get(plugin.manifest.id)}
                update={candidate ? { version: candidate.plugin.version, sourceLabel: candidate.source.baseUrl } : undefined}
                updateDisabled={!manager.runtime.managementAllowed || Boolean(manager.busy[plugin.manifest.id]) || updates.loading}
                onUpdate={() => {
                  if (candidate && manager.runtime.managementAllowed && !updates.loading && !manager.busy[plugin.manifest.id] && candidate.installedVersion === plugin.manifest.version) {
                    onSelectSingleUpdate(candidate);
                  }
                }}
                expanded={expandedId === plugin.manifest.id}
                onToggle={() => onExpandChange(expandedId === plugin.manifest.id ? null : plugin.manifest.id)}
              />
            );
          })}
        </div>
        {filteredPlugins.length > 10 && (
          <Pagination current={currentPage} pageSize={10} total={filteredPlugins.length} onChange={setPage} showSizeChanger={false} />
        )}
      </section>
      <LocalInstallPanel
        allowed={manager.runtime.managementAllowed}
        onInstalled={onInstalledChanged}
        installedIds={new Set(manager.plugins.map((plugin) => plugin.manifest.id))}
      />
    </div>
  );
}

export function PluginManagerPanel() {
  const { t } = useI18n();
  const manager = usePluginManager();
  const [activeTab, setActiveTab] = useState('installed');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [selectedUpdate, setSelectedUpdate] = useState<InstalledPluginUpdate | null>(null);
  const [queuedSafeUpdateIds, setQueuedSafeUpdateIds] = useState<string[]>([]);
  const updates = useInstalledPluginUpdates(manager.plugins, activeTab === 'installed');
  const marketLogos = useInstalledPluginIconSources(manager.plugins, updates.sources, activeTab === 'installed');

  const refresh = () => { void manager.refresh(); void updates.reload(); };
  const installedChanged = () => { void manager.refresh(); void updates.reload(); notifyPluginLifecycle(); };

  useEffect(() => {
    if (!selectedUpdate) return;
    if (activeTab !== 'installed') {
      setSelectedUpdate(null);
      setQueuedSafeUpdateIds([]);
      return;
    }
    const sourceRemoved = updates.sourcesKnown && !updates.sources.some((source) => source.sourceId === selectedUpdate.source.sourceId);
    const sameVersionStillInstalled = manager.plugins.some(
      (item) => item.manifest.id === selectedUpdate.plugin.id && item.manifest.version === selectedUpdate.installedVersion,
    );
    if (sourceRemoved || !sameVersionStillInstalled) {
      if (!sourceRemoved && queuedSafeUpdateIds.length > 0) {
        const nextIdx = queuedSafeUpdateIds.findIndex((candidateId) => {
          const candidate = updates.updates.get(candidateId);
          return Boolean(candidate && manager.plugins.some((item) => item.manifest.id === candidateId && item.manifest.version === candidate.installedVersion));
        });
        if (nextIdx >= 0) {
          setSelectedUpdate(updates.updates.get(queuedSafeUpdateIds[nextIdx]) ?? null);
          setQueuedSafeUpdateIds(queuedSafeUpdateIds.slice(nextIdx + 1));
          return;
        }
      }
      setSelectedUpdate(null);
      setQueuedSafeUpdateIds([]);
    }
  }, [activeTab, manager.plugins, queuedSafeUpdateIds, selectedUpdate, updates.sources, updates.sourcesKnown, updates.updates]);

  const selectedInstalledPermissions = selectedUpdate
    ? manager.plugins.find((item) => item.manifest.id === selectedUpdate.plugin.id)?.manifest.permissions
    : undefined;

  return (
    <section className="plugin-manager">
      <header className="plugin-manager-heading">
        <Typography.Title level={4}>{t('plugin.manager.title')}</Typography.Title>
        <Typography.Paragraph type="secondary">{t('plugin.manager.description')}</Typography.Paragraph>
      </header>
      {manager.runtime.safeMode && <Alert showIcon type="warning" message={t('plugin.manager.safe_mode')} />}
      {!manager.loading && !manager.error && !manager.runtime.managementAllowed && (
        <Alert showIcon type="info" message={t(manager.runtime.webRuntime === true ? 'plugin.manager.read_only_web' : 'plugin.manager.read_only')} />
      )}
      <Tabs
        className="plugin-manager-tabs"
        size="small"
        tabBarGutter={0}
        activeKey={activeTab}
        onChange={setActiveTab}
        destroyInactiveTabPane
        items={[
          {
            key: 'installed',
            label: t('plugin.manager.installed'),
            children: (
              <InstalledPluginsView
                manager={manager}
                updates={updates}
                marketLogos={marketLogos}
                expandedId={expandedId}
                onExpandChange={setExpandedId}
                onOpenMarket={() => setActiveTab('market')}
                onRefresh={refresh}
                onInstalledChanged={installedChanged}
                onSelectSingleUpdate={(candidate) => { setExpandedId(null); setQueuedSafeUpdateIds([]); setSelectedUpdate(candidate); }}
                onStartBatchSafeUpdate={(safeList) => {
                  if (!manager.runtime.managementAllowed || updates.loading || safeList.length === 0) return;
                  setExpandedId(null);
                  setSelectedUpdate(safeList[0]);
                  setQueuedSafeUpdateIds(safeList.slice(1).map((entry) => entry.plugin.id));
                }}
              />
            ),
          },
          {
            key: 'market',
            label: t('plugin.market.title'),
            children: <PluginMarketPanel allowed={manager.runtime.managementAllowed} onInstalled={installedChanged} />,
          },
        ]}
      />
      {selectedUpdate && (
        <MarketDetailDrawer
          scoped
          id={selectedUpdate.plugin.id}
          source={selectedUpdate.source.baseUrl}
          sourceId={selectedUpdate.source.sourceId}
          trustedOfficial={selectedUpdate.source.trustedOfficial}
          initialVersion={selectedUpdate.plugin.version}
          installedVersion={selectedUpdate.installedVersion}
          installedPermissions={selectedInstalledPermissions}
          allowed={manager.runtime.managementAllowed}
          onClose={() => { setSelectedUpdate(null); setQueuedSafeUpdateIds([]); }}
          onInstalled={installedChanged}
        />
      )}
    </section>
  );
}
