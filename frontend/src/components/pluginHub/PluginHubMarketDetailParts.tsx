import { useRef } from 'react';
import { Alert, Button, Select, Tag } from 'antd';
import {
  ApiOutlined,
  AppstoreOutlined,
  DownloadOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SettingOutlined,
  StarFilled,
} from '@ant-design/icons';
import { useI18n } from '../../i18n/provider';
import { GonaviSlidingActivePill } from '../../ui-kit/primitives/SlidingActivePill';
import { RollingNumber } from '../common/RollingNumber';
import { PluginLogo } from '../pluginManager/PluginLogo';
import { MarketInstallPermissions } from '../../pluginMarket/MarketInstallPermissions';
import { MarketVersionSelector } from '../../pluginMarket/MarketVersionSelector';
import { MarketRatingsPanel } from '../../pluginMarket/MarketRatingsPanel';
import { isPrerelease } from '../../pluginMarket/versionChoices';
import type { MarketVersionChoice } from '../../pluginMarket/versionsApi';
import { marketPluginWebsiteURL } from '../../pluginMarket/marketWebsite';
import type { MarketPlugin, MarketRating, MarketSource } from '../../pluginMarket/types';
import { MarketDetailOverviewTab } from './PluginHubMarketOverviewTab';

export type MarketDetailTab = 'overview' | 'permissions' | 'versions' | 'ratings';

interface HeaderProps {
  plugin: MarketPlugin;
  installedVersion?: string;
  remoteIcon: string[];
  isOfficial: boolean;
  sameVersionInstalled: boolean;
  primaryLabel: string;
  primaryDisabled: boolean;
  detailLoading: boolean;
  versions: MarketVersionChoice[];
  selectedVersion?: string;
  versionsLoading: boolean;
  activeTab: MarketDetailTab;
  manifestPending: boolean;
  permissionCount: number;
  ratingsCount: number;
  onChooseVersion: (version: string) => void;
  onRefresh: () => void;
  onPrimaryAction: () => void;
  onSelectTab: (tab: MarketDetailTab) => void;
}

export function MarketDetailHeader({
  plugin,
  installedVersion,
  remoteIcon,
  isOfficial,
  sameVersionInstalled,
  primaryLabel,
  primaryDisabled,
  detailLoading,
  versions,
  selectedVersion,
  versionsLoading,
  activeTab,
  manifestPending,
  permissionCount,
  ratingsCount,
  onChooseVersion,
  onRefresh,
  onPrimaryAction,
  onSelectTab,
}: HeaderProps) {
  const { t } = useI18n();
  const tabRef = useRef<HTMLDivElement>(null);
  const tabs: readonly { key: MarketDetailTab; label: string; count?: number }[] = [
    { key: 'overview', label: t('plugin.hub.tab.overview') },
    { key: 'permissions', label: t('plugin.hub.tab.permissions'), count: manifestPending ? undefined : permissionCount },
    { key: 'versions', label: t('plugin.hub.tab.versions'), count: versions.length || undefined },
    { key: 'ratings', label: t('plugin.hub.tab.ratings'), count: ratingsCount },
  ];

  return (
    <header className="gn-plugin-hub-detail-header">
      <div className="gn-plugin-hub-hero-row">
        <div className="gn-plugin-hub-hero-left">
          <div className="gn-plugin-hub-detail-icon">
            <PluginLogo pluginId={plugin.id} name={plugin.name} version={installedVersion ?? plugin.version} installed={installedVersion !== undefined} remoteSources={remoteIcon} fallback={<AppstoreOutlined aria-hidden />} />
          </div>
          <div className="gn-plugin-hub-hero-info">
            <div className="gn-plugin-hub-hero-title-row">
              <h1 title={plugin.name}>{plugin.name}</h1>
              {isOfficial && <Tag color="blue" icon={<SafetyCertificateOutlined aria-hidden />}>{t('plugin.market.official')}</Tag>}
              {installedVersion && <Tag color="success">{t('plugin.market.installed_version', { version: installedVersion })}</Tag>}
            </div>
            <div className="gn-plugin-hub-hero-sub">
              <span>{plugin.author || t('plugin.market.detail_not_provided')}</span>
              <span className="gn-plugin-hub-dot-sep">·</span>
              {versions.length > 1 ? (
                <Select<string>
                  size="small"
                  variant="filled"
                  className="gn-plugin-hub-inline-version"
                  aria-label={t('plugin.market.versions.select')}
                  value={selectedVersion ?? plugin.version}
                  loading={versionsLoading}
                  onChange={onChooseVersion}
                  options={versions.map((choice) => ({
                    value: choice.plugin.version,
                    disabled: !choice.compatible,
                    label: `v${choice.plugin.version}${choice.plugin.version === installedVersion ? ` (${t('plugin.market.versions.installed')})` : ''}${isPrerelease(choice.plugin.version) ? ' pre' : ''}`,
                  }))}
                />
              ) : (
                <span className="gn-plugin-hub-version-chip">v{plugin.version}</span>
              )}
              <span className="gn-plugin-hub-dot-sep">·</span>
              <span className="gn-plugin-hub-metric-inline">
                <DownloadOutlined aria-hidden />
                <RollingNumber value={plugin.downloadCount.toLocaleString()} />
              </span>
              {plugin.ratingCount > 0 && (
                <>
                  <span className="gn-plugin-hub-dot-sep">·</span>
                  <span className="gn-plugin-hub-metric-inline is-star">
                    <StarFilled aria-hidden />
                    {plugin.ratingAverage.toFixed(1)} ({plugin.ratingCount})
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="gn-plugin-hub-hero-actions">
          <Button icon={<ReloadOutlined spin={detailLoading} aria-hidden />} onClick={onRefresh}>
            {t('plugin.action.refresh')}
          </Button>
          <Button type={sameVersionInstalled ? 'default' : 'primary'} icon={sameVersionInstalled ? <SettingOutlined aria-hidden /> : <SafetyCertificateOutlined aria-hidden />} disabled={primaryDisabled} data-testid="plugin-hub-primary-install" onClick={onPrimaryAction}>
            {primaryLabel}
          </Button>
        </div>
      </div>

      <nav ref={tabRef} className="gn-plugin-hub-detail-tabs" role="tablist">
        <GonaviSlidingActivePill
          containerRef={tabRef}
          activeSelector='.gn-plugin-hub-detail-tab[data-active="true"]'
          deps={[activeTab, permissionCount, versions.length, ratingsCount]}
          className="gn-plugin-hub-detail-tab-pill"
        />
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            className="gn-plugin-hub-detail-tab"
            data-active={activeTab === tab.key ? 'true' : undefined}
            aria-selected={activeTab === tab.key}
            onClick={() => onSelectTab(tab.key)}
          >
            <span>{tab.label}</span>
            {tab.count !== undefined && <span className="gn-plugin-hub-tab-count">({tab.count})</span>}
          </button>
        ))}
      </nav>
    </header>
  );
}

interface TabBodyProps {
  id: string;
  activeTab: MarketDetailTab;
  plugin: MarketPlugin;
  source: MarketSource;
  installedVersion?: string;
  installedPermissions?: readonly string[];
  sameVersionInstalled: boolean;
  manifestPending: boolean;
  allowed: boolean;
  versions: MarketVersionChoice[];
  selectedVersion?: string;
  recommended?: string;
  versionsLoading: boolean;
  versionsError: string;
  versionsWarning: string;
  ratings: MarketRating[];
  ratingsError: string;
  ratingSaving: boolean;
  ratingWriteError: string;
  onSelectTab: (tab: MarketDetailTab) => void;
  onChooseVersion: (version: string) => void;
  onReloadVersions: () => void;
  onSaveRating: (stars: number, body: string) => Promise<boolean>;
}

export function MarketDetailTabBody({
  id,
  activeTab,
  plugin,
  source,
  installedVersion,
  installedPermissions,
  sameVersionInstalled,
  manifestPending,
  allowed,
  versions,
  selectedVersion,
  recommended,
  versionsLoading,
  versionsError,
  versionsWarning,
  ratings,
  ratingsError,
  ratingSaving,
  ratingWriteError,
  onSelectTab,
  onChooseVersion,
  onReloadVersions,
  onSaveRating,
}: TabBodyProps) {
  const { t } = useI18n();
  return (
    <div key={activeTab} className="gn-plugin-hub-tab-stage">
      {activeTab === 'overview' && (
        <MarketDetailOverviewTab
          plugin={plugin}
          source={source}
          installedVersion={installedVersion}
          installedPermissions={installedPermissions}
          sameVersionInstalled={sameVersionInstalled}
          manifestPending={manifestPending}
          onViewPermissions={() => onSelectTab('permissions')}
        />
      )}

      {activeTab === 'permissions' && (
        <div className="gn-plugin-hub-single-col">
          {plugin.manifest ? (
            <section className="gn-plugin-hub-card">
              <MarketInstallPermissions manifest={plugin.manifest} />
            </section>
          ) : (
            <section className="gn-plugin-hub-card">
              <div className="gn-plugin-hub-muted-text">
                <ApiOutlined aria-hidden /> {t('plugin.market.detail_install_hint')}
              </div>
            </section>
          )}
        </div>
      )}

      {activeTab === 'versions' && (
        <div className="gn-plugin-hub-single-col">
          <section className="gn-plugin-hub-card">
            <MarketVersionSelector
              versions={versions}
              selectedVersion={selectedVersion}
              recommended={recommended}
              installedVersion={installedVersion}
              loading={versionsLoading}
              error={versionsError}
              warning={versionsWarning}
              source={source.baseUrl}
              onChange={onChooseVersion}
              onRetry={onReloadVersions}
            />
          </section>
        </div>
      )}

      {activeTab === 'ratings' && (
        <div className="gn-plugin-hub-single-col">
          {ratingsError && (
            <Alert type="warning" showIcon message={t('plugin.market.ratings_unavailable')} description={ratingsError} />
          )}
          <section className="gn-plugin-hub-card">
            <MarketRatingsPanel
              ratings={ratings}
              websiteURL={marketPluginWebsiteURL(source.baseUrl, id)}
              allowed={allowed}
              saving={ratingSaving}
              writeError={ratingWriteError}
              onSubmit={onSaveRating}
            />
          </section>
        </div>
      )}
    </div>
  );
}
