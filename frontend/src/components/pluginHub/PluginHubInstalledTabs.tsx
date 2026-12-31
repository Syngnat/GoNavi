import { useRef } from 'react';
import { Button, Popconfirm, Tag, Tooltip } from 'antd';
import {
  CloudUploadOutlined,
  DeleteOutlined,
  PoweroffOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import { useI18n } from '../../i18n/provider';
import { GonaviSlidingActivePill } from '../../ui-kit/primitives/SlidingActivePill';
import type { PluginStatus } from '../../plugins/types';
import { pluginStateTag } from '../../plugins/pluginStateTag';
import { pluginPermissionText } from '../../plugins/permissionLabel';
import type { InstalledPluginUpdate } from '../../pluginMarket/installedPluginUpdates';
import { PluginLogo } from '../pluginManager/PluginLogo';
import { SENSITIVE_HOST_PERMISSIONS } from '../pluginManager/PluginInspectorPane';
import { PluginDataSourceSummary } from '../pluginManager/PluginDataSourceSummary';
import { PluginAIProviderSummary } from '../pluginManager/PluginAIProviderSummary';
import { PluginExporterSummary } from '../pluginManager/PluginExporterSummary';
import { PluginSkillSummary } from '../pluginManager/PluginSkillSummary';
import { PluginPageList } from '../pluginManager/PluginPageList';
import { stripUrlScheme } from './pluginHubTypes';

export type InstalledDetailTab = 'overview' | 'security' | 'commands';

const ISOLATION_BOUNDARIES: readonly string[] = [
  'host.connections.credentials',
  'host.schema.write',
  'ui.html-panel',
  'ui.editor-actions',
  'ui.datagrid-renderers',
  'system.open-external',
  'host.files',
];

export interface InstalledDetailHeaderProps {
  plugin: PluginStatus;
  logoSources?: string[];
  update?: InstalledPluginUpdate;
  updateDisabled: boolean;
  enabled: boolean;
  busy: boolean;
  allowed: boolean;
  restarting: boolean;
  toggleDisabled: boolean;
  showSmoothRestart: boolean;
  canSmoothRestart: boolean;
  activeTab: InstalledDetailTab;
  capabilitiesCount: number;
  permissionsCount: number;
  onStartUpgrade: (candidate: InstalledPluginUpdate) => void;
  onToggleEnabled: () => void;
  onSmoothRestart: () => void;
  onRemove: () => void;
  onSelectTab: (tab: InstalledDetailTab) => void;
}

export function InstalledDetailHeader({
  plugin,
  logoSources,
  update,
  updateDisabled,
  enabled,
  busy,
  allowed,
  restarting,
  toggleDisabled,
  showSmoothRestart,
  canSmoothRestart,
  activeTab,
  capabilitiesCount,
  permissionsCount,
  onStartUpgrade,
  onToggleEnabled,
  onSmoothRestart,
  onRemove,
  onSelectTab,
}: InstalledDetailHeaderProps) {
  const { t } = useI18n();
  const tabRef = useRef<HTMLDivElement>(null);
  const id = plugin.manifest.id;
  const stateTag = pluginStateTag(plugin.state, plugin.desiredEnabled);
  const tabs: readonly { key: InstalledDetailTab; label: string; count?: number }[] = [
    { key: 'overview', label: t('plugin.hub.tab.capabilities'), count: capabilitiesCount || undefined },
    { key: 'security', label: t('plugin.hub.tab.security'), count: permissionsCount },
    { key: 'commands', label: t('plugin.hub.tab.commands') },
  ];

  return (
    <header className="gn-plugin-hub-detail-header">
      <div className="gn-plugin-hub-hero-row">
        <div className="gn-plugin-hub-hero-left">
          <div className="gn-plugin-hub-detail-icon">
            <PluginLogo pluginId={id} name={plugin.manifest.name} version={plugin.manifest.version} installed remoteSources={logoSources} />
          </div>
          <div className="gn-plugin-hub-hero-info">
            <div className="gn-plugin-hub-hero-title-row">
              <h1 title={plugin.manifest.name}>{plugin.manifest.name}</h1>
              <span className="gn-plugin-hub-live-pill" data-state={stateTag.key}>
                <span className="gn-plugin-hub-status-dot" data-state={stateTag.key} aria-hidden="true" />
                <span>{t(`plugin.state.${stateTag.key}`)}</span>
              </span>
            </div>
            <div className="gn-plugin-hub-hero-sub">
              <code title={id}>{id}</code>
              <span className="gn-plugin-hub-dot-sep">·</span>
              <span className="gn-plugin-hub-version-chip">v{plugin.manifest.version}</span>
              {(plugin.generation ?? 0) > 0 && (
                <>
                  <span className="gn-plugin-hub-dot-sep">·</span>
                  <span className="gn-plugin-hub-version-chip">#{plugin.generation}</span>
                </>
              )}
              {plugin.digest && (
                <>
                  <span className="gn-plugin-hub-dot-sep">·</span>
                  <Tooltip title={plugin.digest}>
                    <code className="gn-plugin-hub-version-chip">{plugin.digest.slice(0, 10)}</code>
                  </Tooltip>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="gn-plugin-hub-hero-actions">
          {update && (
            <Button type="primary" icon={<CloudUploadOutlined aria-hidden />} disabled={updateDisabled} data-testid="plugin-hub-installed-upgrade" onClick={() => onStartUpgrade(update)}>
              {t('plugin.update.action', { version: update.plugin.version })}
            </Button>
          )}
          <Button icon={<PoweroffOutlined aria-hidden />} disabled={toggleDisabled} loading={busy && !restarting} data-testid="plugin-hub-installed-toggle" onClick={onToggleEnabled}>
            {t(enabled || restarting ? 'plugin.action.disable' : 'plugin.action.enable')}
          </Button>
          {showSmoothRestart && (
            <Button icon={<ReloadOutlined aria-hidden />} disabled={!canSmoothRestart || restarting} loading={restarting} data-testid="plugin-hub-installed-restart" onClick={onSmoothRestart}>
              {t('plugin.action.smooth_restart')}
            </Button>
          )}
          <span className="gn-plugin-hub-action-divider" aria-hidden="true" />
          <Popconfirm title={t('plugin.remove.confirm')} description={t('plugin.remove.keep_data')} okText={t('plugin.action.remove')} cancelText={t('common.cancel')} okButtonProps={{ danger: true }} disabled={!allowed} onConfirm={onRemove}>
            <Button danger type="text" icon={<DeleteOutlined aria-hidden />} disabled={!allowed}>
              {t('plugin.action.remove')}
            </Button>
          </Popconfirm>
        </div>
      </div>

      <nav ref={tabRef} className="gn-plugin-hub-detail-tabs" role="tablist">
        <GonaviSlidingActivePill
          containerRef={tabRef}
          activeSelector='.gn-plugin-hub-detail-tab[data-active="true"]'
          deps={[activeTab, capabilitiesCount, permissionsCount]}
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

export function InstalledOverviewTab({
  plugin,
  update,
  active,
  allowed,
  webRuntime,
  hasPages,
}: {
  plugin: PluginStatus;
  update?: InstalledPluginUpdate;
  active: boolean;
  allowed: boolean;
  webRuntime: boolean;
  hasPages: boolean;
}) {
  const { t } = useI18n();
  const id = plugin.manifest.id;
  const stateTag = pluginStateTag(plugin.state, plugin.desiredEnabled);

  return (
    <div className="gn-plugin-hub-overview-grid">
      <div className="gn-plugin-hub-overview-main">
        <section className="gn-plugin-hub-card">
          <div className="gn-plugin-hub-card-head">
            <h3 className="gn-plugin-hub-card-title">{t('plugin.market.detail_about')}</h3>
            {update && (
              <Tag color="warning">{t('plugin.update.available', { version: update.plugin.version })}</Tag>
            )}
          </div>
          <p className="gn-plugin-hub-description-text">
            {plugin.manifest.description || t('plugin.market.detail_not_provided')}
          </p>
          <div className="gn-plugin-hub-contributes-stack">
            <PluginDataSourceSummary manifest={plugin.manifest} />
            <PluginAIProviderSummary manifest={plugin.manifest} />
            <PluginExporterSummary manifest={plugin.manifest} />
            <PluginSkillSummary manifest={plugin.manifest} />
          </div>
        </section>

        {hasPages && (
          <section className="gn-plugin-hub-card">
            <div className="gn-plugin-hub-card-head">
              <h3 className="gn-plugin-hub-card-title">{t('plugin.inspector.cap.pages')}</h3>
            </div>
            <PluginPageList plugin={plugin} active={active} managementAllowed={allowed} webRuntime={webRuntime} />
          </section>
        )}
      </div>

      <aside className="gn-plugin-hub-meta-aside">
        <section className="gn-plugin-hub-card gn-plugin-hub-meta-card">
          <h3 className="gn-plugin-hub-card-title">{t('plugin.hub.meta.title')}</h3>
          <dl className="gn-plugin-hub-meta-list">
            <div className="gn-plugin-hub-meta-item">
              <dt>{t('plugin.label.id')}</dt>
              <dd><code title={id}>{id}</code></dd>
            </div>
            <div className="gn-plugin-hub-meta-row">
              <dt>{t('plugin.label.version')}</dt>
              <dd><code>v{plugin.manifest.version}</code></dd>
            </div>
            <div className="gn-plugin-hub-meta-row">
              <dt>{t('plugin.state.switch')}</dt>
              <dd>{t(`plugin.state.${stateTag.key}`)}</dd>
            </div>
            {update && (
              <div className="gn-plugin-hub-meta-item">
                <dt>{t('plugin.hub.meta.market')}</dt>
                <dd><code title={update.source.baseUrl}>{stripUrlScheme(update.source.baseUrl)}</code></dd>
              </div>
            )}
            {plugin.digest && (
              <div className="gn-plugin-hub-meta-item">
                <dt>SHA-256</dt>
                <dd><code title={plugin.digest}>{plugin.digest.slice(0, 16)}…</code></dd>
              </div>
            )}
          </dl>
        </section>
      </aside>
    </div>
  );
}

export function InstalledSecurityTab({
  plugin,
  isQuarantined,
}: {
  plugin: PluginStatus;
  isQuarantined: boolean;
}) {
  const { t } = useI18n();
  const permissions = plugin.manifest.permissions ?? [];
  const grantedSet = new Set(permissions);
  const isolated = isQuarantined
    ? Array.from(new Set([...ISOLATION_BOUNDARIES, ...permissions]))
    : ISOLATION_BOUNDARIES.filter((item) => !grantedSet.has(item));

  return (
    <div className="gn-plugin-hub-single-col">
      <section className="gn-plugin-hub-card">
        <div className="gn-plugin-hub-card-head">
          <h3 className="gn-plugin-hub-card-title">
            {t('plugin.inspector.permissions_granted', { count: isQuarantined ? 0 : permissions.length })}
          </h3>
        </div>
        {!isQuarantined && permissions.length > 0 ? (
          <div className="gn-plugin-hub-diff-list">
            {permissions.map((perm) => {
              const sensitive = SENSITIVE_HOST_PERMISSIONS.has(perm);
              return (
                <div key={perm} className={`gn-plugin-hub-diff-row${sensitive ? ' is-added is-sensitive' : ' is-unchanged'}`}>
                  <span className="gn-plugin-hub-diff-sign">{sensitive ? '!' : '✓'}</span>
                  <div className="gn-plugin-hub-diff-main">
                    <code>{perm}</code>
                    <span>{pluginPermissionText(perm, t, plugin.manifest.permissionNotes?.[perm])}</span>
                  </div>
                  {sensitive && (
                    <span className="gn-plugin-hub-diff-tag is-danger">
                      {t('plugin.market.perm_diff.sensitive_badge')}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <span className="gn-plugin-hub-muted-text">{t('plugin.install.no_permissions')}</span>
        )}
      </section>

      <section className="gn-plugin-hub-card">
        <div className="gn-plugin-hub-card-head">
          <h3 className="gn-plugin-hub-card-title">
            {t('plugin.inspector.permissions_isolated', { count: isolated.length })}
          </h3>
        </div>
        <div className="gn-plugin-hub-perm-chips">
          {isolated.map((boundary) => (
            <code key={boundary} className="gn-plugin-hub-perm-chip is-isolated">{boundary}</code>
          ))}
        </div>
      </section>
    </div>
  );
}
