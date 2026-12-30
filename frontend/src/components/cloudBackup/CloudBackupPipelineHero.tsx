import React from 'react';
import { Button, Switch, Tooltip } from 'antd';
import {
  ArrowRightOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  SwapOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import {
  GnBoltIcon,
  GnCloudIcon,
  GnDatabaseIcon,
  GnGlobeIcon,
  GnLockIcon,
  GnRefreshIcon,
  GnSaveIcon,
} from '../icons/gnIcons';
import { RollingNumber } from '../common/RollingNumber';
import { RedisOverflowTooltip } from '../redisViewer/RedisInspectorControls';
import {
  countKeyringReadySlots,
  fallbackText,
  formatByteSize,
  formatSyncTimestamp,
  getActiveRemoteObjectLabel,
  resolveCloudBackupHintText,
  type CloudBackupConfig,
  type CloudBackupTestResult,
  type CloudBackupTranslate,
} from './cloudBackupTypes';
import type { CloudBackupActiveAction } from './useCloudBackupController';

interface PipelineStripProps {
  config: CloudBackupConfig;
  localConnectionCount: number;
  providerLabel: string;
  proxyLabel: string;
  routeState: string;
  testing: boolean;
  testResult: CloudBackupTestResult | null;
  remoteAvailable: boolean;
  remoteObjectName: string;
  remoteDetailText: string;
  remoteTooltipText: string;
  routeDetailText: string;
  keyringAllReady: boolean;
  t: CloudBackupTranslate;
}

const CloudBackupPipelineStrip: React.FC<PipelineStripProps> = ({
  config,
  localConnectionCount,
  providerLabel,
  proxyLabel,
  routeState,
  testing,
  testResult,
  remoteAvailable,
  remoteObjectName,
  remoteDetailText,
  remoteTooltipText,
  routeDetailText,
  keyringAllReady,
  t,
}) => {
  const localDetailText = fallbackText(
    t,
    'app.cloud_backup.pipeline.local_summary',
    `${config.backupCategories.length} categories · ${localConnectionCount} connections`,
    { categories: config.backupCategories.length, connections: localConnectionCount },
  );
  const encryptDetailText = keyringAllReady
    ? fallbackText(t, 'app.cloud_backup.pipeline.encrypt_ready', 'AES-256-GCM · Keyring ready')
    : fallbackText(t, 'app.cloud_backup.pipeline.encrypt_pending', 'AES-256-GCM · Needs key');

  return (
    <div className="gn-v2-cb-pipeline" role="status" aria-live="polite">
      <div className="gn-v2-cb-pipe-node">
        <span className="gn-v2-cb-pipe-icon" aria-hidden="true">
          <GnDatabaseIcon />
        </span>
        <div className="gn-v2-cb-pipe-copy">
          <span className="gn-v2-cb-pipe-label">
            {fallbackText(t, 'app.cloud_backup.pipeline.local', 'Local workspace')}
          </span>
          <RedisOverflowTooltip text={localDetailText} monospace>
            <span className="gn-v2-cb-pipe-value gn-v2-cb-pipe-value-inline is-mono">
              <RollingNumber value={`${config.backupCategories.length} / 6`} />
              <span className="gn-v2-cb-pipe-inline-text">·</span>
              <RollingNumber value={localConnectionCount} />
              <span className="gn-v2-cb-pipe-inline-text">
                {fallbackText(t, 'app.cloud_backup.pipeline.conn_unit', 'conns')}
              </span>
            </span>
          </RedisOverflowTooltip>
        </div>
      </div>

      <span className="gn-v2-cb-pipe-arrow" aria-hidden="true">
        <ArrowRightOutlined />
      </span>

      <div className={`gn-v2-cb-pipe-node ${keyringAllReady ? 'is-ok' : 'is-warn'}`}>
        <span className="gn-v2-cb-pipe-icon" aria-hidden="true">
          <GnLockIcon />
        </span>
        <div className="gn-v2-cb-pipe-copy">
          <span className="gn-v2-cb-pipe-label">
            {fallbackText(t, 'app.cloud_backup.pipeline.encrypt', 'Local encryption')}
          </span>
          <RedisOverflowTooltip text={encryptDetailText} monospace>
            <span className="gn-v2-cb-pipe-value is-mono">{encryptDetailText}</span>
          </RedisOverflowTooltip>
        </div>
      </div>

      <span className="gn-v2-cb-pipe-arrow" aria-hidden="true">
        <ArrowRightOutlined />
      </span>

      <div className={`gn-v2-cb-pipe-node ${routeState}`}>
        <span className="gn-v2-cb-pipe-icon" aria-hidden="true">
          <GnGlobeIcon />
        </span>
        <div className="gn-v2-cb-pipe-copy">
          <span className="gn-v2-cb-pipe-label">
            <span>{fallbackText(t, 'app.cloud_backup.pipeline.route', 'Network route')}</span>
            <span className={`gn-v2-cb-status-dot ${routeState}`} aria-hidden="true" />
          </span>
          <RedisOverflowTooltip text={routeDetailText} monospace>
            <span className="gn-v2-cb-pipe-value gn-v2-cb-pipe-value-inline is-mono">
              {testResult && !testing ? (
                <>
                  <span className="gn-v2-cb-pipe-inline-text">{proxyLabel} ·</span>
                  <RollingNumber value={testResult.latencyMs} />
                  <span className="gn-v2-cb-pipe-inline-text">ms</span>
                </>
              ) : routeDetailText}
            </span>
          </RedisOverflowTooltip>
        </div>
      </div>

      <span className="gn-v2-cb-pipe-arrow" aria-hidden="true">
        <ArrowRightOutlined />
      </span>

      <div className={`gn-v2-cb-pipe-node ${remoteAvailable || testResult?.remoteExists ? 'is-ok' : ''}`}>
        <span className="gn-v2-cb-pipe-icon" aria-hidden="true">
          <GnCloudIcon />
        </span>
        <div className="gn-v2-cb-pipe-copy">
          <span className="gn-v2-cb-pipe-label gn-v2-cb-pipe-label-split">
            <span className="gn-v2-cb-pipe-label-main">
              {fallbackText(
                t,
                'app.cloud_backup.pipeline.remote',
                `${providerLabel} remote`,
                { provider: providerLabel },
              )}
            </span>
            <RedisOverflowTooltip text={remoteObjectName} monospace>
              <span className="gn-v2-cb-pipe-sublabel is-mono">{remoteObjectName}</span>
            </RedisOverflowTooltip>
          </span>
          <RedisOverflowTooltip text={remoteTooltipText} monospace>
            <span className="gn-v2-cb-pipe-value is-mono">{remoteDetailText}</span>
          </RedisOverflowTooltip>
        </div>
      </div>
    </div>
  );
};

interface DiagnosticBannerProps {
  config: CloudBackupConfig;
  testResult: CloudBackupTestResult | null;
  error: string;
  remoteObjectName: string;
  remoteSizeText: string;
  remoteTimeText: string;
  t: CloudBackupTranslate;
  onQuickSwitchDirect: () => void;
  onClearError: () => void;
}

const CloudBackupDiagnosticAlert: React.FC<DiagnosticBannerProps> = ({
  config,
  testResult,
  error,
  remoteObjectName,
  remoteSizeText,
  remoteTimeText,
  t,
  onQuickSwitchDirect,
  onClearError,
}) => {
  const diagnosticHint = testResult && !testResult.success
    ? resolveCloudBackupHintText(t, testResult.hint)
    : '';
  const showDirectQuickFix = Boolean(
    testResult && !testResult.success && testResult.hint === 'proxy_reset' && config.proxyMode === 'global',
  );

  return (
    <>
      {testResult ? (
        <div
          className={`gn-v2-cb-diag-banner ${testResult.success ? 'is-ok' : 'is-error'}`}
          role="status"
          aria-live="polite"
        >
          <span className="gn-v2-cb-diag-icon" aria-hidden="true">
            {testResult.success ? <CheckCircleOutlined /> : <CloseCircleOutlined />}
          </span>
          <div className="gn-v2-cb-diag-copy">
            <div className="gn-v2-cb-diag-title">
              <span>
                {testResult.success
                  ? (testResult.remoteExists
                    ? fallbackText(t, 'app.cloud_backup.test.ok_found', 'Connection verified · Remote backup found')
                    : fallbackText(t, 'app.cloud_backup.test.ok_empty', 'Connection verified · Ready for first backup'))
                  : fallbackText(t, 'app.cloud_backup.test.failed', 'Connection test failed')}
              </span>
              <span className="gn-v2-cb-diag-latency is-mono">
                <RollingNumber value={testResult.latencyMs} /> ms
              </span>
            </div>
            {testResult.success && (remoteSizeText || remoteTimeText) ? (
              <div className="gn-v2-cb-diag-detail is-mono">
                {[remoteObjectName, remoteSizeText, remoteTimeText].filter(Boolean).join(' · ')}
              </div>
            ) : null}
            {!testResult.success && diagnosticHint ? (
              <div className="gn-v2-cb-diag-hint">{diagnosticHint}</div>
            ) : null}
            {!testResult.success && testResult.message ? (
              <div className="gn-v2-cb-diag-detail is-mono">{testResult.message}</div>
            ) : null}
          </div>
          {showDirectQuickFix ? (
            <Button size="small" type="primary" onClick={onQuickSwitchDirect}>
              {fallbackText(t, 'app.cloud_backup.action.switch_direct', 'Switch to Direct')}
            </Button>
          ) : null}
        </div>
      ) : null}

      {error && (!testResult || testResult.message !== error) ? (
        <div className="gn-v2-cb-diag-banner is-error" role="alert">
          <span className="gn-v2-cb-diag-icon" aria-hidden="true">
            <WarningOutlined />
          </span>
          <div className="gn-v2-cb-diag-copy">
            <div className="gn-v2-cb-diag-detail is-mono">{error}</div>
          </div>
          <Button size="small" type="text" onClick={onClearError}>
            {fallbackText(t, 'common.close', 'Close')}
          </Button>
        </div>
      ) : null}
    </>
  );
};

export interface CloudBackupPipelineHeroProps {
  config: CloudBackupConfig;
  localConnectionCount: number;
  hasUnsavedChanges: boolean;
  unavailable: boolean;
  saving: boolean;
  activeAction: CloudBackupActiveAction;
  testing: boolean;
  remoteOperationsDisabled: boolean;
  testResult: CloudBackupTestResult | null;
  error: string;
  t: CloudBackupTranslate;
  onToggleEnabled: (enabled: boolean) => void;
  onTestConnection: () => void;
  onCheckRemote: () => void;
  onSyncNow: () => void;
  onSave: () => void;
  onQuickSwitchDirect: () => void;
  onClearError: () => void;
}

export const CloudBackupPipelineHero: React.FC<CloudBackupPipelineHeroProps> = ({
  config,
  localConnectionCount,
  hasUnsavedChanges,
  unavailable,
  saving,
  activeAction,
  testing,
  remoteOperationsDisabled,
  testResult,
  error,
  t,
  onToggleEnabled,
  onTestConnection,
  onCheckRemote,
  onSyncNow,
  onSave,
  onQuickSwitchDirect,
  onClearError,
}) => {
  const isS3 = config.provider === 's3';
  const providerLabel = isS3
    ? fallbackText(t, 'app.cloud_backup.provider.s3', 'S3')
    : fallbackText(t, 'app.cloud_backup.provider.webdav', 'WebDAV');
  const lastSyncAt = isS3 ? config.s3LastSyncAt : config.webdavLastSyncAt;
  const lastSyncSuccess = isS3 ? config.s3LastSyncSuccess : config.webdavLastSyncSuccess;
  const lastSyncError = isS3 ? config.s3LastSyncError : config.webdavLastSyncError;
  const remoteAvailable = isS3 ? config.s3RemoteAvailable : config.webdavRemoteAvailable;
  const remoteUpdatedAt = isS3 ? config.s3RemoteUpdatedAt : config.webdavRemoteUpdatedAt;

  const keyringSlots = countKeyringReadySlots(config);
  const proxyLabel = config.proxyMode === 'global'
    ? fallbackText(t, 'app.cloud_backup.proxy.global', 'Global proxy')
    : fallbackText(t, 'app.cloud_backup.proxy.direct', 'Direct');
  const remoteObjectName = getActiveRemoteObjectLabel(config);
  const remoteSizeText = formatByteSize(testResult?.remoteSize);
  const remoteTimeText = formatSyncTimestamp(
    testResult?.remoteUpdatedAt || remoteUpdatedAt || lastSyncAt,
  );
  const routeState = testing
    ? 'is-testing'
    : testResult
      ? (testResult.success ? 'is-ok' : 'is-error')
      : (lastSyncError ? 'is-error' : lastSyncSuccess ? 'is-ok' : 'is-idle');
  const routeDetailText = testing
    ? fallbackText(t, 'app.cloud_backup.test.running', 'Probing remote endpoint...')
    : testResult
      ? `${proxyLabel} · ${testResult.latencyMs} ms`
      : `${proxyLabel}${config.allowInsecureHttp ? ' · LAN HTTP' : ' · TLS'}`;
  const remoteDetailText = testResult?.success
    ? (testResult.remoteExists
      ? (remoteTimeText || remoteSizeText || remoteObjectName)
      : fallbackText(t, 'app.cloud_backup.test.remote_empty', 'No backup file yet'))
    : remoteAvailable
      ? (remoteTimeText || remoteObjectName)
      : fallbackText(t, 'app.cloud_backup.status.no_remote', 'No remote backup found');
  const remoteTooltipText = [remoteObjectName, remoteSizeText, remoteTimeText].filter(Boolean).join(' · ') || remoteDetailText;

  return (
    <section
      className="gn-v2-cb-hero gn-v2-cb-stagger"
      style={{ '--gn-stagger-idx': 0 } as React.CSSProperties}
      aria-label={fallbackText(t, 'app.cloud_backup.title', 'Cloud backup')}
    >
      <div className="gn-v2-cb-hero-top">
        <div className="gn-v2-cb-hero-identity">
          <div className="gn-v2-cb-hero-titles">
            <div className="gn-v2-cb-hero-title-row">
              <h2 className="gn-v2-cb-hero-title">
                {fallbackText(t, 'app.cloud_backup.title', 'Cloud backup')}
              </h2>
              <label className="gn-v2-cb-master-switch">
                <span className="gn-v2-cb-master-switch-label">
                  {fallbackText(t, 'app.cloud_backup.enabled', 'Enable cloud backup')}
                </span>
                <Switch
                  size="small"
                  checked={config.enabled}
                  disabled={unavailable}
                  onChange={onToggleEnabled}
                />
              </label>
              {hasUnsavedChanges ? (
                <span className="gn-v2-cb-pill is-warn">
                  {fallbackText(t, 'app.cloud_backup.status.unsaved', 'Unsaved changes')}
                </span>
              ) : null}
            </div>
            <p className="gn-v2-cb-hero-desc">
              {fallbackText(
                t,
                'app.cloud_backup.description',
                'Encrypt GoNavi connections and settings to WebDAV or S3. Sync now merges bidirectionally (local-first); Restore from cloud applies the remote snapshot.',
              )}
            </p>
          </div>
        </div>

        <div className="gn-v2-cb-hero-actions">
          <Button icon={<GnBoltIcon />} loading={testing} disabled={unavailable} onClick={onTestConnection}>
            {fallbackText(t, 'app.cloud_backup.action.test', 'Test connection')}
          </Button>
          <Button
            icon={<GnRefreshIcon />}
            loading={activeAction === 'check-hero'}
            disabled={remoteOperationsDisabled || (activeAction !== 'idle' && activeAction !== 'check-hero')}
            onClick={onCheckRemote}
          >
            {fallbackText(t, 'app.cloud_backup.action.check', 'Check remote')}
          </Button>
          <Tooltip
            title={fallbackText(
              t,
              'app.cloud_backup.action.sync_tooltip',
              'Bidirectional sync (local-first): uploads your local data encrypted to the cloud and pulls remote-only items missing locally without overwriting existing local items.',
            )}
            mouseEnterDelay={0.25}
          >
            <Button
              icon={<SwapOutlined />}
              loading={activeAction === 'sync'}
              disabled={remoteOperationsDisabled || (activeAction !== 'idle' && activeAction !== 'sync')}
              onClick={onSyncNow}
            >
              {fallbackText(t, 'app.cloud_backup.action.sync', 'Sync now')}
            </Button>
          </Tooltip>
          <Button type="primary" icon={<GnSaveIcon />} loading={saving} disabled={unavailable} onClick={onSave}>
            {fallbackText(t, 'app.cloud_backup.action.save_config', 'Save settings')}
          </Button>
        </div>
      </div>

      <CloudBackupPipelineStrip
        config={config}
        localConnectionCount={localConnectionCount}
        providerLabel={providerLabel}
        proxyLabel={proxyLabel}
        routeState={routeState}
        testing={testing}
        testResult={testResult}
        remoteAvailable={remoteAvailable}
        remoteObjectName={remoteSizeText ? `${remoteObjectName} · ${remoteSizeText}` : remoteObjectName}
        remoteDetailText={remoteDetailText}
        remoteTooltipText={remoteTooltipText}
        routeDetailText={routeDetailText}
        keyringAllReady={keyringSlots.ready === keyringSlots.total}
        t={t}
      />

      <CloudBackupDiagnosticAlert
        config={config}
        testResult={testResult}
        error={error}
        remoteObjectName={remoteObjectName}
        remoteSizeText={remoteSizeText}
        remoteTimeText={remoteTimeText}
        t={t}
        onQuickSwitchDirect={onQuickSwitchDirect}
        onClearError={onClearError}
      />
    </section>
  );
};
