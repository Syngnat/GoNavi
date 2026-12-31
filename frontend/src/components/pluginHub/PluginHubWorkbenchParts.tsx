import { useRef } from 'react';
import { Alert, Button, Empty } from 'antd';
import {
  AppstoreOutlined,
  ArrowLeftOutlined,
  CodeOutlined,
  FolderOpenOutlined,
  ShopOutlined,
} from '@ant-design/icons';
import { useI18n } from '../../i18n/provider';
import { GonaviSlidingActivePill } from '../../ui-kit/primitives/SlidingActivePill';
import { RollingNumber } from '../common/RollingNumber';
import type { PluginManifest, PluginStatus } from '../../plugins/types';
import type { PluginManagerState } from '../../plugins/usePluginManager';
import type { InstalledPluginUpdate } from '../../pluginMarket/installedPluginUpdates';
import type { MarketInspectionRequest, MarketPlugin } from '../../pluginMarket/types';
import { LocalInstallPanel } from '../pluginManager/LocalInstallPanel';
import { PluginHubMarketDetail } from './PluginHubMarketDetail';
import { PluginHubInstalledDetail } from './PluginHubInstalledDetail';
import { PluginHubInlineReview } from './PluginHubInlineReview';
import type {
  MarketPluginSelection,
  PluginHubMode,
  PluginHubReviewSession,
} from './pluginHubTypes';

export function buildUpgradeReviewSession(
  candidate: InstalledPluginUpdate,
  installedPermissions: readonly string[] | undefined,
): PluginHubReviewSession | null {
  if (!candidate.plugin.artifact) return null;
  return {
    request: {
      id: candidate.plugin.id,
      version: candidate.plugin.version,
      artifactDigest: candidate.plugin.artifact.sha256,
      sourceId: candidate.source.sourceId,
      sizeBytes: candidate.plugin.artifact.sizeBytes,
    },
    plugin: candidate.plugin,
    source: candidate.source,
    installedVersion: candidate.installedVersion,
    installedPermissions,
    returnTo: 'installed',
  };
}

export function PluginHubRailModeSwitch({
  mode,
  installedCount,
  updateCount,
  onSelectMode,
}: {
  mode: PluginHubMode;
  installedCount: number;
  updateCount: number;
  onSelectMode: (next: PluginHubMode) => void;
}) {
  const { t } = useI18n();
  const modeSwitchRef = useRef<HTMLDivElement>(null);

  return (
    <div className="gn-plugin-hub-rail-top">
      <div ref={modeSwitchRef} className="gn-plugin-hub-mode-switch" role="tablist">
        <GonaviSlidingActivePill
          containerRef={modeSwitchRef}
          activeSelector='.gn-plugin-hub-mode-btn[data-active="true"]'
          deps={[mode, installedCount]}
          className="gn-plugin-hub-mode-pill"
        />
        <button
          type="button"
          role="tab"
          className="gn-plugin-hub-mode-btn"
          data-mode="market"
          data-active={mode === 'market' ? 'true' : undefined}
          aria-selected={mode === 'market'}
          onClick={() => onSelectMode('market')}
        >
          <span>{t('plugin.market.title')}</span>
        </button>
        <button
          type="button"
          role="tab"
          className="gn-plugin-hub-mode-btn"
          data-mode="installed"
          data-active={mode === 'installed' ? 'true' : undefined}
          aria-selected={mode === 'installed'}
          onClick={() => onSelectMode('installed')}
        >
          <span>{t('plugin.manager.installed')}</span>
          <span className="gn-plugin-hub-mode-count">
            <RollingNumber value={installedCount} />
          </span>
          {updateCount > 0 && <span className="gn-plugin-hub-mode-dot" aria-hidden="true" />}
        </button>
      </div>
    </div>
  );
}

export function PluginHubRailFooter({
  mode,
  localInstallOpen,
  sourcesLoading,
  enabledSourceCount,
  webRuntime,
  onOpenLocalInstall,
  onOpenSources,
}: {
  mode: PluginHubMode;
  localInstallOpen: boolean;
  sourcesLoading: boolean;
  enabledSourceCount: number;
  webRuntime: boolean;
  onOpenLocalInstall: () => void;
  onOpenSources: () => void;
}) {
  const { t } = useI18n();
  return (
    <footer className="gn-plugin-hub-rail-footer">
      <button
        type="button"
        className={`gn-plugin-hub-footer-btn${localInstallOpen ? ' is-active' : ''}`}
        data-testid="plugin-hub-open-local"
        onClick={onOpenLocalInstall}
      >
        <FolderOpenOutlined aria-hidden />
        <span>{t('plugin.hub.action.local_install')}</span>
      </button>
      {mode === 'market' ? (
        <button
          type="button"
          className="gn-plugin-hub-footer-btn"
          data-testid="plugin-hub-open-sources"
          disabled={sourcesLoading}
          onClick={onOpenSources}
        >
          <ShopOutlined aria-hidden />
          <span>{t('plugin.hub.action.sources_count', { count: enabledSourceCount })}</span>
        </button>
      ) : !webRuntime ? (
        <button
          type="button"
          className={`gn-plugin-hub-footer-btn${localInstallOpen ? ' is-active' : ''}`}
          onClick={onOpenLocalInstall}
        >
          <CodeOutlined aria-hidden />
          <span>{t('plugin.hub.action.dev_watch')}</span>
        </button>
      ) : null}
    </footer>
  );
}

function PluginHubLocalInstallStage({
  allowed,
  installedIds,
  onBack,
  onInstalled,
}: {
  allowed: boolean;
  installedIds: ReadonlySet<string>;
  onBack: () => void;
  onInstalled: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="gn-plugin-hub-local-stage" data-testid="plugin-hub-local-stage">
      <header className="gn-plugin-hub-review-topbar">
        <div className="gn-plugin-hub-breadcrumb">
          <button type="button" className="gn-plugin-hub-crumb-btn" onClick={onBack}>
            <ArrowLeftOutlined aria-hidden />
            <span>{t('plugin.hub.action.back_to_detail')}</span>
          </button>
          <span className="gn-plugin-hub-crumb-sep">/</span>
          <span className="gn-plugin-hub-crumb-current">{t('plugin.install.local')}</span>
        </div>
      </header>
      <div className="gn-plugin-hub-local-stage-body">
        <LocalInstallPanel allowed={allowed} onInstalled={onInstalled} installedIds={installedIds} />
      </div>
    </div>
  );
}

export interface PluginHubStageContentProps {
  mode: PluginHubMode;
  manager: PluginManagerState;
  reviewSession: PluginHubReviewSession | null;
  localInstallOpen: boolean;
  marketSelection: MarketPluginSelection | null;
  selectedInstalledPlugin: PluginStatus | null;
  installedIds: ReadonlySet<string>;
  installedVersionMap: ReadonlyMap<string, string>;
  installedPermissionsMap: ReadonlyMap<string, readonly string[]>;
  installedManifestMap: ReadonlyMap<string, PluginManifest>;
  marketLogos: ReadonlyMap<string, string[]>;
  updatesMap: ReadonlyMap<string, InstalledPluginUpdate>;
  updatesLoading: boolean;
  onCancelReview: () => void;
  onCloseLocalInstall: () => void;
  onInstalledChanged: () => void;
  onStartMarketReview: (request: MarketInspectionRequest, plugin: MarketPlugin) => void;
  onManageInstalled: (pluginId: string) => void;
  onStartUpgradeCandidate: (candidate: InstalledPluginUpdate) => void;
  onOpenMarket: () => void;
}

export function PluginHubStageContent({
  mode,
  manager,
  reviewSession,
  localInstallOpen,
  marketSelection,
  selectedInstalledPlugin,
  installedIds,
  installedVersionMap,
  installedPermissionsMap,
  installedManifestMap,
  marketLogos,
  updatesMap,
  updatesLoading,
  onCancelReview,
  onCloseLocalInstall,
  onInstalledChanged,
  onStartMarketReview,
  onManageInstalled,
  onStartUpgradeCandidate,
  onOpenMarket,
}: PluginHubStageContentProps) {
  const { t } = useI18n();
  return (
    <section className="gn-plugin-hub-stage" aria-label={t('plugin.market.detail_title')}>
      {manager.runtime.safeMode && (
        <div className="gn-plugin-hub-runtime-banner">
          <Alert showIcon type="warning" message={t('plugin.manager.safe_mode')} />
        </div>
      )}
      {!manager.loading && !manager.error && !manager.runtime.managementAllowed && (
        <div className="gn-plugin-hub-runtime-banner">
          <Alert showIcon type="info" message={t(manager.runtime.webRuntime === true ? 'plugin.manager.read_only_web' : 'plugin.manager.read_only')} />
        </div>
      )}

      {reviewSession ? (
        <PluginHubInlineReview
          key={`${reviewSession.request.sourceId}:${reviewSession.request.id}:${reviewSession.request.version}:${reviewSession.request.artifactDigest}`}
          session={reviewSession}
          allowed={manager.runtime.managementAllowed}
          onCancel={onCancelReview}
          onInstalled={onInstalledChanged}
        />
      ) : localInstallOpen ? (
        <PluginHubLocalInstallStage
          allowed={manager.runtime.managementAllowed}
          installedIds={installedIds}
          onBack={onCloseLocalInstall}
          onInstalled={onInstalledChanged}
        />
      ) : mode === 'market' ? (
        marketSelection ? (
          <PluginHubMarketDetail
            id={marketSelection.id}
            source={marketSelection.source}
            preview={marketSelection.preview}
            installedVersion={installedVersionMap.get(marketSelection.id)}
            installedPermissions={installedPermissionsMap.get(marketSelection.id)}
            installedManifest={installedManifestMap.get(marketSelection.id)}
            allowed={manager.runtime.managementAllowed}
            onStartReview={onStartMarketReview}
            onManageInstalled={() => onManageInstalled(marketSelection.id)}
          />
        ) : (
          <div className="gn-plugin-hub-stage-center">
            <Empty image={<AppstoreOutlined className="gn-plugin-hub-empty-icon" />} description={t('plugin.hub.empty.select_plugin')} />
          </div>
        )
      ) : selectedInstalledPlugin ? (
        <PluginHubInstalledDetail
          plugin={selectedInstalledPlugin}
          manager={manager}
          logoSources={marketLogos.get(selectedInstalledPlugin.manifest.id)}
          update={updatesMap.get(selectedInstalledPlugin.manifest.id)}
          updateDisabled={!manager.runtime.managementAllowed || Boolean(manager.busy[selectedInstalledPlugin.manifest.id]) || updatesLoading}
          onStartUpgrade={onStartUpgradeCandidate}
        />
      ) : (
        <div className="gn-plugin-hub-stage-center">
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('plugin.manager.empty')}>
            <Button type="primary" onClick={onOpenMarket}>{t('plugin.market.title')}</Button>
          </Empty>
        </div>
      )}
    </section>
  );
}
