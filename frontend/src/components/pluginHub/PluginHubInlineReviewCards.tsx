import { Button, Checkbox, Input, Spin, Typography } from 'antd';
import {
  ArrowLeftOutlined,
  CheckCircleFilled,
  CheckCircleOutlined,
  CloudUploadOutlined,
  CopyOutlined,
  ExclamationCircleFilled,
  SafetyCertificateOutlined,
  WarningFilled,
} from '@ant-design/icons';
import { useI18n } from '../../i18n/provider';
import { formatBytes } from '../../utils/byteSize';
import { pluginPermissionText } from '../../plugins/permissionLabel';
import type { PluginManifest } from '../../plugins/types';
import {
  SENSITIVE_MARKET_PERMISSIONS,
  type MarketPermissionDiff,
} from '../../pluginMarket/MarketPermissionDiffAlert';
import { PluginDataSourceSummary } from '../pluginManager/PluginDataSourceSummary';
import { PluginAIProviderSummary } from '../pluginManager/PluginAIProviderSummary';
import { PluginExporterSummary } from '../pluginManager/PluginExporterSummary';
import { PluginSkillSummary } from '../pluginManager/PluginSkillSummary';
import { stripUrlScheme } from './pluginHubTypes';

export function ReviewTopBar({
  originLabel,
  pluginName,
  reviewTitle,
  hasQuote,
  realSize,
  onClose,
}: {
  originLabel: string;
  pluginName: string;
  reviewTitle: string;
  hasQuote: boolean;
  realSize: number;
  onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <header className="gn-plugin-hub-review-topbar">
      <div className="gn-plugin-hub-breadcrumb">
        <button type="button" className="gn-plugin-hub-crumb-btn" onClick={onClose}>
          <ArrowLeftOutlined aria-hidden />
          <span>{originLabel}</span>
        </button>
        <span className="gn-plugin-hub-crumb-sep">/</span>
        <span className="gn-plugin-hub-crumb-item">{pluginName}</span>
        <span className="gn-plugin-hub-crumb-sep">/</span>
        <span className="gn-plugin-hub-crumb-current">{reviewTitle}</span>
      </div>
      {hasQuote ? (
        <span className="gn-plugin-hub-verified-pill" data-testid="plugin-hub-sha-verified">
          <CheckCircleOutlined aria-hidden />
          <span>{t('plugin.hub.review.sha_verified', { size: formatBytes(realSize) })}</span>
        </span>
      ) : (
        <span className="gn-plugin-hub-checking-pill">
          <Spin size="small" />
          <span>{t('plugin.market.inspect_title')}</span>
        </span>
      )}
    </header>
  );
}

export function ReviewIntegrityCard({
  digest,
  repository,
  copiedField,
  onCopy,
}: {
  digest: string;
  repository: string;
  copiedField: 'sha' | 'repo' | null;
  onCopy: (field: 'sha' | 'repo', value: string) => void;
}) {
  const { t } = useI18n();
  return (
    <section className="gn-plugin-hub-card">
      <div className="gn-plugin-hub-card-head">
        <div className="gn-plugin-hub-card-title">
          <SafetyCertificateOutlined aria-hidden />
          <span>{t('plugin.hub.review.integrity_title')}</span>
        </div>
        <span className="gn-plugin-hub-card-hint">{t('plugin.hub.review.integrity_verified')}</span>
      </div>
      <div className="gn-plugin-hub-kv-rows">
        <div className="gn-plugin-hub-kv-row">
          <span className="gn-plugin-hub-kv-key">SHA-256</span>
          <code className="gn-plugin-hub-kv-val" title={digest}>{digest}</code>
          <Button size="small" type="text" icon={copiedField === 'sha' ? <CheckCircleFilled /> : <CopyOutlined />} onClick={() => onCopy('sha', digest)}>
            {copiedField === 'sha' ? t('plugin.market.install_copied') : t('plugin.market.install_copy')}
          </Button>
        </div>
        <div className="gn-plugin-hub-kv-row">
          <span className="gn-plugin-hub-kv-key">{t('plugin.market.install_repository')}</span>
          <code className="gn-plugin-hub-kv-val" title={repository}>{repository}</code>
          <Button size="small" type="text" icon={copiedField === 'repo' ? <CheckCircleFilled /> : <CopyOutlined />} onClick={() => onCopy('repo', repository)}>
            {copiedField === 'repo' ? t('plugin.market.install_copied') : t('plugin.market.install_copy')}
          </Button>
        </div>
      </div>
    </section>
  );
}

function ReviewPermissionDiffBody({
  diff,
  permissionNotes,
}: {
  diff: MarketPermissionDiff;
  permissionNotes?: Record<string, string>;
}) {
  const { t } = useI18n();
  return (
    <>
      {diff.sensitiveAdded.length > 0 ? (
        <div className="gn-plugin-hub-diff-banner is-danger">
          <ExclamationCircleFilled aria-hidden />
          <span>{t('plugin.market.perm_diff.sensitive_warning')}</span>
        </div>
      ) : diff.added.length > 0 ? (
        <div className="gn-plugin-hub-diff-banner is-warn">
          <WarningFilled aria-hidden />
          <span>{t('plugin.hub.review.added_banner', { count: diff.added.length })}</span>
        </div>
      ) : (
        <div className="gn-plugin-hub-diff-banner is-safe">
          <CheckCircleOutlined aria-hidden />
          <span>{t('plugin.hub.review.safe_banner')}</span>
        </div>
      )}
      <div className="gn-plugin-hub-diff-list">
        {diff.added.map((perm) => {
          const sensitive = SENSITIVE_MARKET_PERMISSIONS.has(perm);
          return (
            <div key={`add:${perm}`} className={`gn-plugin-hub-diff-row is-added${sensitive ? ' is-sensitive' : ''}`}>
              <span className="gn-plugin-hub-diff-sign">+</span>
              <div className="gn-plugin-hub-diff-main">
                <code>{perm}</code>
                <span>{pluginPermissionText(perm, t, permissionNotes?.[perm])}</span>
              </div>
              <span className={`gn-plugin-hub-diff-tag ${sensitive ? 'is-danger' : 'is-warn'}`}>
                {sensitive ? t('plugin.market.perm_diff.sensitive_badge') : t('plugin.hub.review.status_added')}
              </span>
            </div>
          );
        })}
        {diff.unchanged.map((perm) => (
          <div key={`same:${perm}`} className="gn-plugin-hub-diff-row is-unchanged">
            <span className="gn-plugin-hub-diff-sign">=</span>
            <div className="gn-plugin-hub-diff-main">
              <code>{perm}</code>
              <span>{pluginPermissionText(perm, t, permissionNotes?.[perm])}</span>
            </div>
            <span className="gn-plugin-hub-diff-tag">{t('plugin.hub.review.status_unchanged')}</span>
          </div>
        ))}
        {diff.removed.map((perm) => (
          <div key={`rem:${perm}`} className="gn-plugin-hub-diff-row is-removed">
            <span className="gn-plugin-hub-diff-sign">-</span>
            <div className="gn-plugin-hub-diff-main">
              <code>{perm}</code>
              <span>{pluginPermissionText(perm, t)}</span>
            </div>
            <span className="gn-plugin-hub-diff-tag is-safe">{t('plugin.hub.review.status_removed')}</span>
          </div>
        ))}
        {diff.added.length === 0 && diff.unchanged.length === 0 && diff.removed.length === 0 && (
          <div className="gn-plugin-hub-diff-empty">{t('plugin.install.no_permissions')}</div>
        )}
      </div>
    </>
  );
}

function ReviewFreshPermissionsBody({
  permissions,
  manifest,
}: {
  permissions: readonly string[];
  manifest?: PluginManifest;
}) {
  const { t } = useI18n();
  return (
    <>
      <div className="gn-plugin-hub-diff-banner is-warn">
        <WarningFilled aria-hidden />
        <span>{t('plugin.install.warning')}</span>
      </div>
      <div className="gn-plugin-hub-diff-list">
        {permissions.length === 0 ? (
          <div className="gn-plugin-hub-diff-empty">{t('plugin.install.no_permissions')}</div>
        ) : (
          permissions.map((perm) => {
            const sensitive = SENSITIVE_MARKET_PERMISSIONS.has(perm);
            return (
              <div key={perm} className={`gn-plugin-hub-diff-row${sensitive ? ' is-added is-sensitive' : ' is-unchanged'}`}>
                <span className="gn-plugin-hub-diff-sign">{sensitive ? '!' : '·'}</span>
                <div className="gn-plugin-hub-diff-main">
                  <code>{perm}</code>
                  <span>{pluginPermissionText(perm, t, manifest?.permissionNotes?.[perm])}</span>
                </div>
                {sensitive && (
                  <span className="gn-plugin-hub-diff-tag is-danger">{t('plugin.market.perm_diff.sensitive_badge')}</span>
                )}
              </div>
            );
          })
        )}
      </div>
      {manifest && (
        <div className="gn-plugin-hub-review-contributes">
          <PluginDataSourceSummary manifest={manifest} />
          <PluginAIProviderSummary manifest={manifest} />
          <PluginExporterSummary manifest={manifest} />
          <PluginSkillSummary manifest={manifest} />
        </div>
      )}
    </>
  );
}

export function ReviewPermissionCard({
  diff,
  nextPermissions,
  manifest,
}: {
  diff: MarketPermissionDiff | null;
  nextPermissions: readonly string[];
  manifest?: PluginManifest;
}) {
  const { t } = useI18n();
  return (
    <section className="gn-plugin-hub-card" data-testid="plugin-hub-permission-diff-card">
      <div className="gn-plugin-hub-card-head">
        <div className="gn-plugin-hub-card-title">
          <span>{diff ? t('plugin.market.perm_diff.title') : t('plugin.install.permissions')}</span>
        </div>
        {diff ? (
          <span className="gn-plugin-hub-card-hint gn-tabular">
            {t('plugin.hub.review.diff_summary', { added: diff.added.length, removed: diff.removed.length, unchanged: diff.unchanged.length })}
          </span>
        ) : (
          <span className="gn-plugin-hub-card-hint">
            {t('plugin.market.install_permission_total', { count: nextPermissions.length })}
          </span>
        )}
      </div>
      {diff ? (
        <ReviewPermissionDiffBody diff={diff} permissionNotes={manifest?.permissionNotes} />
      ) : (
        <ReviewFreshPermissionsBody permissions={nextPermissions} manifest={manifest} />
      )}
    </section>
  );
}

export function ReviewThirdPartyVerifyCard({
  typedRepo,
  repoMatched,
  pasteFailed,
  onChangeRepo,
  onPaste,
}: {
  typedRepo: string;
  repoMatched: boolean;
  pasteFailed: boolean;
  onChangeRepo: (next: string) => void;
  onPaste: () => void;
}) {
  const { t } = useI18n();
  return (
    <section className="gn-plugin-hub-card" data-testid="plugin-hub-thirdparty-verify">
      <div className="gn-plugin-hub-card-head">
        <div className="gn-plugin-hub-card-title">
          <span>{t('plugin.market.install_typed_title')}</span>
        </div>
        {repoMatched && (
          <span className="gn-plugin-hub-verified-inline">
            <CheckCircleFilled /> {t('plugin.market.install_repository_match')}
          </span>
        )}
      </div>
      <p className="gn-plugin-hub-card-sub">{t('plugin.market.install_typed_hint')}</p>
      <div className="gn-plugin-hub-verify-input-row">
        <Input
          value={typedRepo}
          maxLength={2048}
          autoComplete="off"
          spellCheck={false}
          placeholder={t('plugin.market.install_repository_placeholder')}
          onChange={(event) => onChangeRepo(event.target.value)}
          aria-label={t('plugin.market.install_repository')}
        />
        <Button size="small" onClick={onPaste}>{t('plugin.market.install_paste')}</Button>
      </div>
      {pasteFailed && <Typography.Text type="danger">{t('plugin.market.install_paste_failed')}</Typography.Text>}
      {typedRepo.trim().length > 0 && !repoMatched && (
        <Typography.Text type="danger">{t('plugin.market.install_mismatch')}</Typography.Text>
      )}
    </section>
  );
}

export function ReviewFooter({
  isUpgrade,
  repository,
  trusted,
  hasQuote,
  installing,
  canConfirm,
  targetVersion,
  onTrustedChange,
  onClose,
  onCommit,
}: {
  isUpgrade: boolean;
  repository: string;
  trusted: boolean;
  hasQuote: boolean;
  installing: boolean;
  canConfirm: boolean;
  targetVersion: string;
  onTrustedChange: (checked: boolean) => void;
  onClose: () => void;
  onCommit: () => void;
}) {
  const { t } = useI18n();
  return (
    <footer className="gn-plugin-hub-review-footer">
      <div className="gn-plugin-hub-review-footer-note">
        <span>{t(isUpgrade ? 'plugin.install.replace_hint' : 'plugin.market.inspection_verified')}</span>
        <span className="gn-plugin-hub-review-footer-source" title={repository}>{stripUrlScheme(repository)}</span>
      </div>
      <div className="gn-plugin-hub-review-footer-actions">
        <Checkbox checked={trusted} disabled={!hasQuote || installing} onChange={(event) => onTrustedChange(event.target.checked)}>
          {t(isUpgrade ? 'plugin.hub.review.trust_upgrade' : 'plugin.hub.review.trust_confirm')}
        </Checkbox>
        <div className="gn-plugin-hub-review-footer-btns">
          <Button onClick={onClose} disabled={installing}>{t('plugin.hub.action.back_to_list')}</Button>
          <Button type="primary" icon={<CloudUploadOutlined aria-hidden />} loading={installing} disabled={!canConfirm} data-testid="plugin-hub-review-confirm" onClick={onCommit}>
            {isUpgrade ? t('plugin.hub.review.confirm_upgrade', { version: targetVersion }) : t('plugin.hub.review.confirm_install', { version: targetVersion })}
          </Button>
        </div>
      </div>
    </footer>
  );
}
