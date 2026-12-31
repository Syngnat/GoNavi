import { useEffect, useState } from 'react';
import { Alert, Button, Spin } from 'antd';
import { useI18n } from '../../i18n/provider';
import { useMarketDetail } from '../../pluginMarket/useMarketDetail';
import { useMarketVersions } from '../../pluginMarket/useMarketVersions';
import { useMarketPluginIcon } from '../../pluginMarket/useMarketPluginIcon';
import { MarketDowngradeConfirm } from '../../pluginMarket/MarketDowngradeConfirm';
import { isMarketDowngrade } from '../../pluginMarket/versionChoices';
import type { PluginManifest } from '../../plugins/types';
import type { MarketInspectionRequest, MarketPlugin, MarketSource } from '../../pluginMarket/types';
import {
  invalidateCachedMarketDetail,
  peekCachedMarketDetail,
  writeCachedMarketDetail,
} from './pluginHubDetailCache';
import {
  MarketDetailHeader,
  MarketDetailTabBody,
  type MarketDetailTab,
} from './PluginHubMarketDetailParts';
import '../../pluginMarket/marketDetail.css';

interface Props {
  id: string;
  source: MarketSource;
  preview?: MarketPlugin;
  installedVersion?: string;
  installedPermissions?: readonly string[];
  installedManifest?: PluginManifest;
  allowed: boolean;
  onStartReview: (request: MarketInspectionRequest, plugin: MarketPlugin) => void;
  onManageInstalled?: () => void;
}

function emptyIconFallbackPlugin(id: string): MarketPlugin {
  return {
    id,
    name: id,
    description: '',
    author: '',
    publisherId: '',
    official: false,
    version: '',
    platforms: [],
    ratingAverage: 0,
    ratingCount: 0,
    downloadCount: 0,
    updatedAt: '',
  };
}

function useMarketDetailViewState({
  id,
  source,
  preview,
  installedVersion,
  installedManifest,
}: Pick<Props, 'id' | 'source' | 'preview' | 'installedVersion' | 'installedManifest'>) {
  const detail = useMarketDetail(id, source.sourceId, true);
  // Load versions in parallel with detail instead of serially waiting for detail.plugin.
  const versions = useMarketVersions(id, source.sourceId, true, Boolean(source.sourceId));
  const [activeTab, setActiveTab] = useState<MarketDetailTab>('overview');
  const [downgradeOpen, setDowngradeOpen] = useState(false);
  const cached = peekCachedMarketDetail(source.sourceId, id);

  useEffect(() => {
    setActiveTab('overview');
    setDowngradeOpen(false);
  }, [id, source.sourceId]);

  useEffect(() => {
    if (detail.plugin && detail.plugin.id === id && detail.plugin.sourceId === source.sourceId) {
      writeCachedMarketDetail(source.sourceId, detail.plugin, detail.ratings);
    }
  }, [detail.plugin, detail.ratings, id, source.sourceId]);

  const freshDetail = detail.plugin && detail.plugin.id === id && detail.plugin.sourceId === source.sourceId ? detail.plugin : null;
  const freshSelected = versions.selected && versions.selected.plugin.id === id && versions.selected.plugin.sourceId === source.sourceId ? versions.selected.plugin : null;
  const basePlugin = freshSelected ?? freshDetail ?? cached?.plugin ?? preview;
  const hydratedManifest = basePlugin?.manifest ?? freshDetail?.manifest ?? cached?.plugin.manifest ?? installedManifest;
  const plugin = basePlugin && hydratedManifest && !basePlugin.manifest ? { ...basePlugin, manifest: hydratedManifest } : basePlugin;
  const ratings = freshDetail ? detail.ratings : (cached?.ratings ?? []);
  const manifestPending = !plugin?.manifest && (detail.loading || !freshDetail);
  const remoteIcon = useMarketPluginIcon(
    plugin ?? emptyIconFallbackPlugin(id),
    source.sourceId,
    Boolean(plugin) && installedVersion === undefined,
  );

  return {
    detail,
    versions,
    activeTab,
    setActiveTab,
    downgradeOpen,
    setDowngradeOpen,
    plugin,
    ratings,
    manifestPending,
    remoteIcon,
  };
}

export function PluginHubMarketDetail(props: Props) {
  const { id, source, installedVersion, installedPermissions, allowed, onStartReview, onManageInstalled } = props;
  const { t } = useI18n();
  const state = useMarketDetailViewState(props);
  const { detail, versions, activeTab, setActiveTab, downgradeOpen, setDowngradeOpen, plugin, ratings, manifestPending, remoteIcon } = state;

  if (!plugin && detail.loading) {
    return <div className="gn-plugin-hub-stage-center" aria-busy="true"><Spin /></div>;
  }
  if (!plugin) {
    return (
      <div className="gn-plugin-hub-stage-center">
        {detail.error && (
          <Alert type="error" showIcon message={t('plugin.market.unavailable')} description={detail.error} action={<Button onClick={() => void detail.load()}>{t('plugin.action.refresh')}</Button>} />
        )}
      </div>
    );
  }

  const artifact = plugin.artifact;
  const canPreview = Boolean(
    versions.selected?.compatible && !versions.loading && !versions.error
    && artifact && artifact.version === plugin.version && plugin.id === id
    && /^[a-f0-9]{64}$/.test(source.sourceId) && plugin.sourceId === source.sourceId,
  );
  const sameVersionInstalled = installedVersion !== undefined && installedVersion === plugin.version;
  const downgrade = isMarketDowngrade(plugin.version, installedVersion);

  const beginReview = () => {
    if (!canPreview || !artifact) return;
    onStartReview({ id, version: plugin.version, artifactDigest: artifact.sha256, sourceId: source.sourceId, sizeBytes: artifact.sizeBytes }, plugin);
  };
  const handlePrimaryAction = () => {
    if (sameVersionInstalled) { onManageInstalled?.(); return; }
    if (downgrade) setDowngradeOpen(true);
    else beginReview();
  };
  const primaryLabel = sameVersionInstalled
    ? t('plugin.hub.action.manage_installed')
    : installedVersion && !downgrade ? t('plugin.update.action', { version: plugin.version }) : t('plugin.market.preview_install');

  return (
    <div className="gn-plugin-hub-detail" key={`${source.sourceId}:${id}`} data-testid="plugin-hub-market-detail">
      <MarketDetailHeader
        plugin={plugin}
        installedVersion={installedVersion}
        remoteIcon={remoteIcon}
        isOfficial={Boolean(source.trustedOfficial && plugin.official)}
        sameVersionInstalled={sameVersionInstalled}
        primaryLabel={primaryLabel}
        primaryDisabled={!sameVersionInstalled && (!allowed || !canPreview || detail.loading)}
        detailLoading={detail.loading}
        versions={versions.versions}
        selectedVersion={versions.selectedVersion}
        versionsLoading={versions.loading}
        activeTab={activeTab}
        manifestPending={manifestPending}
        permissionCount={plugin.manifest?.permissions?.length ?? 0}
        ratingsCount={ratings.length}
        onChooseVersion={versions.choose}
        onRefresh={() => { invalidateCachedMarketDetail(source.sourceId, id); void detail.load(); void versions.reload(); }}
        onPrimaryAction={handlePrimaryAction}
        onSelectTab={setActiveTab}
      />
      <div className="gn-plugin-hub-detail-scroll">
        {detail.error && (
          <div className="gn-plugin-hub-stage-alert">
            <Alert type="error" showIcon message={t('plugin.market.unavailable')} description={detail.error} action={<Button size="small" onClick={() => void detail.load()}>{t('plugin.action.refresh')}</Button>} />
          </div>
        )}
        {!detail.loading && !artifact && (
          <div className="gn-plugin-hub-stage-alert">
            <Alert type="warning" showIcon message={t('plugin.market.no_artifact')} />
          </div>
        )}
        <MarketDetailTabBody
          id={id}
          activeTab={activeTab}
          plugin={plugin}
          source={source}
          installedVersion={installedVersion}
          installedPermissions={installedPermissions}
          sameVersionInstalled={sameVersionInstalled}
          manifestPending={manifestPending}
          allowed={allowed}
          versions={versions.versions}
          selectedVersion={versions.selectedVersion}
          recommended={versions.recommended}
          versionsLoading={versions.loading}
          versionsError={versions.error}
          versionsWarning={versions.warning}
          ratings={ratings}
          ratingsError={detail.ratingsError}
          ratingSaving={detail.ratingSaving}
          ratingWriteError={detail.ratingWriteError}
          onSelectTab={setActiveTab}
          onChooseVersion={versions.choose}
          onReloadVersions={() => void versions.reload()}
          onSaveRating={(stars, body) => detail.saveRating(stars, body, versions.selectedVersion || plugin.version)}
        />
      </div>
      {downgradeOpen && installedVersion && (
        <MarketDowngradeConfirm from={installedVersion} to={plugin.version} onCancel={() => setDowngradeOpen(false)} onConfirm={() => { setDowngradeOpen(false); beginReview(); }} />
      )}
    </div>
  );
}
