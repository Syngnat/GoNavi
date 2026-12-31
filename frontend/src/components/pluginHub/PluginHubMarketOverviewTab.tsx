import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Tooltip } from 'antd';
import { CheckCircleFilled, CopyOutlined, ExportOutlined } from '@ant-design/icons';
import { BrowserOpenURL } from '../../../wailsjs/runtime';
import { useI18n } from '../../i18n/provider';
import { MarketPermissionDiffAlert } from '../../pluginMarket/MarketPermissionDiffAlert';
import { marketInstallRepository } from '../../pluginMarket/installIdentity';
import { marketPluginWebsiteURL } from '../../pluginMarket/marketWebsite';
import { pluginPermissionText } from '../../plugins/permissionLabel';
import type { MarketPlugin, MarketSource } from '../../pluginMarket/types';
import {
  extractManifestCapabilityItems,
  formatPlatformSummary,
  stripUrlScheme,
} from './pluginHubTypes';

function openExternalUrl(url: string): void {
  if (!url || !/^https?:\/\//i.test(url)) return;
  try {
    BrowserOpenURL(url);
  } catch {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

interface MetaAsideProps {
  plugin: MarketPlugin;
  source: MarketSource;
}

function MarketOverviewMetaAside({ plugin, source }: MetaAsideProps) {
  const { t } = useI18n();
  const [copiedId, setCopiedId] = useState(false);
  const timerRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);
  const repoUrl = marketInstallRepository(plugin, source.baseUrl);
  const platforms = formatPlatformSummary(plugin.platforms);

  const clearCopyTimer = useCallback(() => {
    if (timerRef.current !== null) {
      globalThis.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    clearCopyTimer();
    setCopiedId(false);
    return clearCopyTimer;
  }, [clearCopyTimer, plugin.id]);

  const handleCopyId = async () => {
    try {
      if (!navigator.clipboard?.writeText) return;
      await navigator.clipboard.writeText(plugin.id);
      clearCopyTimer();
      setCopiedId(true);
      timerRef.current = globalThis.setTimeout(() => {
        timerRef.current = null;
        setCopiedId(false);
      }, 1600);
    } catch {
      // Ignore clipboard failures in restricted webviews.
    }
  };

  return (
    <aside className="gn-plugin-hub-meta-aside">
      <section className="gn-plugin-hub-card gn-plugin-hub-meta-card">
        <h3 className="gn-plugin-hub-card-title">{t('plugin.hub.meta.title')}</h3>
        <dl className="gn-plugin-hub-meta-list">
          <div className="gn-plugin-hub-meta-item">
            <dt>{t('plugin.label.id')}</dt>
            <dd className="gn-plugin-hub-meta-copyable">
              <code title={plugin.id}>{plugin.id}</code>
              <button
                type="button"
                className="gn-plugin-hub-mini-copy"
                aria-label={t('plugin.market.install_copy')}
                onClick={() => void handleCopyId()}
              >
                {copiedId ? <CheckCircleFilled /> : <CopyOutlined />}
              </button>
            </dd>
          </div>
          {plugin.minHostVersion && (
            <div className="gn-plugin-hub-meta-row">
              <dt>{t('plugin.market.detail_host')}</dt>
              <dd><code>GoNavi {plugin.minHostVersion}</code></dd>
            </div>
          )}
          <div className="gn-plugin-hub-meta-row">
            <dt>{t('plugin.market.detail_platforms')}</dt>
            <dd title={plugin.platforms.join(', ')}>{platforms || t('plugin.market.detail_not_provided')}</dd>
          </div>
          <div className="gn-plugin-hub-meta-row">
            <dt>{t('plugin.market.detail_author')}</dt>
            <dd>{plugin.author || t('plugin.market.detail_not_provided')}</dd>
          </div>
          <div className="gn-plugin-hub-meta-item">
            <dt>{t('plugin.hub.meta.market')}</dt>
            <dd>
              <button
                type="button"
                className="gn-plugin-hub-meta-link"
                title={source.baseUrl}
                onClick={() => openExternalUrl(marketPluginWebsiteURL(source.baseUrl, plugin.id) || source.baseUrl)}
              >
                <span>{stripUrlScheme(source.baseUrl)}</span>
                <ExportOutlined aria-hidden />
              </button>
            </dd>
          </div>
          <div className="gn-plugin-hub-meta-item">
            <dt>{t('plugin.hub.meta.source_repo')}</dt>
            <dd>
              <button
                type="button"
                className="gn-plugin-hub-meta-link"
                title={repoUrl}
                onClick={() => openExternalUrl(repoUrl)}
              >
                <span>{stripUrlScheme(repoUrl)}</span>
                <ExportOutlined aria-hidden />
              </button>
            </dd>
          </div>
        </dl>
      </section>
    </aside>
  );
}

export interface MarketDetailOverviewTabProps {
  plugin: MarketPlugin;
  source: MarketSource;
  installedVersion?: string;
  installedPermissions?: readonly string[];
  sameVersionInstalled: boolean;
  manifestPending: boolean;
  onViewPermissions: () => void;
}

export function MarketDetailOverviewTab({
  plugin,
  source,
  installedVersion,
  installedPermissions,
  sameVersionInstalled,
  manifestPending,
  onViewPermissions,
}: MarketDetailOverviewTabProps) {
  const { t } = useI18n();
  const capabilities = useMemo(() => extractManifestCapabilityItems(plugin.manifest), [plugin.manifest]);
  const permissions = plugin.manifest?.permissions ?? [];

  return (
    <div className="gn-plugin-hub-overview-grid">
      <div className="gn-plugin-hub-overview-main">
        {installedVersion && installedPermissions && plugin.manifest?.permissions && !sameVersionInstalled && (
          <MarketPermissionDiffAlert
            installedPermissions={installedPermissions}
            nextPermissions={plugin.manifest.permissions}
            nextPermissionNotes={plugin.manifest.permissionNotes}
          />
        )}

        <section className="gn-plugin-hub-card">
          <div className="gn-plugin-hub-card-head">
            <h3 className="gn-plugin-hub-card-title">{t('plugin.market.detail_about')}</h3>
          </div>
          <p className="gn-plugin-hub-description-text">
            {plugin.description || t('plugin.market.detail_not_provided')}
          </p>
        </section>

        {capabilities.length > 0 ? (
          <section className="gn-plugin-hub-card">
            <div className="gn-plugin-hub-card-head">
              <h3 className="gn-plugin-hub-card-title">
                {t('plugin.hub.meta.included_capabilities')} · {capabilities.length}
              </h3>
            </div>
            <div className="gn-plugin-hub-cap-list">
              {capabilities.map((cap) => (
                <div key={cap.key} className="gn-plugin-hub-cap-item">
                  <div className="gn-plugin-hub-cap-text">
                    <strong title={cap.title}>{cap.title}</strong>
                    {cap.subtitle && <code title={cap.subtitle}>{cap.subtitle}</code>}
                  </div>
                </div>
              ))}
            </div>
          </section>
        ) : manifestPending ? (
          <section className="gn-plugin-hub-card" aria-busy="true">
            <div className="gn-plugin-hub-card-head">
              <h3 className="gn-plugin-hub-card-title">{t('plugin.hub.meta.included_capabilities')}</h3>
            </div>
            <div className="gn-plugin-hub-skeleton-stack">
              <span className="gn-plugin-hub-skeleton-bar" style={{ width: '62%' }} />
              <span className="gn-plugin-hub-skeleton-bar" style={{ width: '44%' }} />
            </div>
          </section>
        ) : null}

        <section className="gn-plugin-hub-card">
          <div className="gn-plugin-hub-card-head">
            <h3 className="gn-plugin-hub-card-title">{t('plugin.hub.meta.permissions_preview')}</h3>
            <button type="button" className="gn-plugin-hub-link-btn" onClick={onViewPermissions}>
              {t('plugin.hub.meta.view_all_permissions')}
            </button>
          </div>
          {permissions.length > 0 ? (
            <div className="gn-plugin-hub-perm-chips">
              {permissions.map((perm) => (
                <Tooltip key={perm} title={pluginPermissionText(perm, t, plugin.manifest?.permissionNotes?.[perm])}>
                  <code className="gn-plugin-hub-perm-chip">{perm}</code>
                </Tooltip>
              ))}
            </div>
          ) : manifestPending ? (
            <div className="gn-plugin-hub-skeleton-chips" aria-busy="true">
              <span className="gn-plugin-hub-skeleton-chip" />
              <span className="gn-plugin-hub-skeleton-chip" />
            </div>
          ) : (
            <span className="gn-plugin-hub-muted-text">{t('plugin.install.no_permissions')}</span>
          )}
        </section>
      </div>

      <MarketOverviewMetaAside plugin={plugin} source={source} />
    </div>
  );
}
