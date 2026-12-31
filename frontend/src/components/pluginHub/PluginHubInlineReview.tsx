import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Spin, Tag, Typography } from 'antd';
import { SafetyCertificateOutlined } from '@ant-design/icons';
import { useI18n } from '../../i18n/provider';
import { formatBytes } from '../../utils/byteSize';
import { pluginErrorText } from '../../plugins/apiResult';
import { useMarketInspection } from '../../pluginMarket/useMarketInspection';
import { MarketInspectionNotices } from '../../pluginMarket/MarketInspectionNotices';
import { computeMarketPermissionDiff } from '../../pluginMarket/MarketPermissionDiffAlert';
import {
  marketInstallConfirmationMatches,
  marketInstallIdentity,
} from '../../pluginMarket/installIdentity';
import { PluginLogo } from '../pluginManager/PluginLogo';
import { useMarketPluginIcon } from '../../pluginMarket/useMarketPluginIcon';
import { formatMarketTimestamp } from '../../pluginMarket/MarketRatingsPanel';
import type { PluginManifest } from '../../plugins/types';
import type { MarketPlugin } from '../../pluginMarket/types';
import type { PluginHubReviewSession } from './pluginHubTypes';
import {
  ReviewFooter,
  ReviewIntegrityCard,
  ReviewPermissionCard,
  ReviewThirdPartyVerifyCard,
  ReviewTopBar,
} from './PluginHubInlineReviewCards';

interface Props {
  session: PluginHubReviewSession;
  allowed: boolean;
  onCancel: () => void;
  onInstalled: () => void;
}

async function copyClipboardText(value: string): Promise<boolean> {
  try {
    if (!navigator.clipboard?.writeText) return false;
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    return false;
  }
}

function ReviewHero({
  manifest,
  plugin,
  installedVersion,
  remoteIcon,
  isOfficial,
  isUpgrade,
}: {
  manifest: PluginManifest;
  plugin: MarketPlugin;
  installedVersion?: string;
  remoteIcon: string[];
  isOfficial: boolean;
  isUpgrade: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className="gn-plugin-hub-review-hero">
      <div className="gn-plugin-hub-review-hero-left">
        <div className="gn-plugin-hub-detail-icon">
          <PluginLogo
            pluginId={manifest.id}
            name={manifest.name || plugin.name}
            version={installedVersion ?? manifest.version}
            installed={installedVersion !== undefined}
            remoteSources={remoteIcon}
          />
        </div>
        <div className="gn-plugin-hub-review-hero-text">
          <div className="gn-plugin-hub-hero-title-row">
            <h2>{manifest.name || plugin.name}</h2>
            {isOfficial && (
              <Tag color="blue" icon={<SafetyCertificateOutlined aria-hidden />}>
                {t('plugin.market.official')}
              </Tag>
            )}
          </div>
          <p>
            {isUpgrade && installedVersion
              ? t('plugin.hub.review.upgrade_subtitle', { from: installedVersion, to: manifest.version })
              : t('plugin.hub.review.install_subtitle', { version: manifest.version })}
          </p>
        </div>
      </div>
      {plugin.updatedAt && (
        <div className="gn-plugin-hub-review-hero-meta">
          <span className="gn-plugin-hub-meta-label">{t('plugin.market.sort_updated')}</span>
          <code title={plugin.updatedAt}>{formatMarketTimestamp(plugin.updatedAt)}</code>
        </div>
      )}
    </div>
  );
}

export function PluginHubInlineReview({ session, allowed, onCancel, onInstalled }: Props) {
  const { t } = useI18n();
  const { request, plugin, source, installedVersion, installedPermissions, returnTo } = session;
  const inspection = useMarketInspection(request, allowed);
  const remoteIcon = useMarketPluginIcon(plugin, source.sourceId, installedVersion === undefined);
  const isOfficial = Boolean(source.trustedOfficial && plugin.official);
  const isUpgrade = Boolean(installedVersion);
  const expected = marketInstallIdentity(plugin, source.baseUrl);

  const [trusted, setTrusted] = useState(false);
  const [typedRepo, setTypedRepo] = useState('');
  const [copiedField, setCopiedField] = useState<'sha' | 'repo' | null>(null);
  const [pasteFailed, setPasteFailed] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const copyTimerRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);

  const clearCopyTimer = useCallback(() => {
    if (copyTimerRef.current !== null) {
      globalThis.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    clearCopyTimer();
    setCopiedField(null);
    setTrusted(false);
    setTypedRepo('');
    setSubmitError('');
    return clearCopyTimer;
  }, [clearCopyTimer, inspection.quoteRevision, request.id, request.version, request.artifactDigest, request.sourceId]);

  const handleClose = () => { inspection.cancel(); onCancel(); };
  const handleCopy = async (field: 'sha' | 'repo', value: string) => {
    if (await copyClipboardText(value)) {
      clearCopyTimer();
      setCopiedField(field);
      copyTimerRef.current = globalThis.setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedField((prev) => (prev === field ? null : prev));
      }, 1800);
    }
  };
  const handlePaste = async () => {
    setPasteFailed(false);
    try {
      if (!navigator.clipboard?.readText) throw new Error('unavailable');
      const value = (await navigator.clipboard.readText()).trim();
      if (!value) throw new Error('empty');
      setTypedRepo(value);
    } catch { setPasteFailed(true); }
  };

  const repoMatched = isOfficial || marketInstallConfirmationMatches(expected, typedRepo);
  const canConfirm = Boolean(inspection.quote && inspection.canInstall && trusted && repoMatched);
  const handleCommit = async () => {
    if (!canConfirm) return;
    setSubmitError('');
    try { await inspection.commit(); onInstalled(); }
    catch (cause) { setSubmitError(pluginErrorText(cause)); onInstalled(); }
  };

  const realManifest = inspection.quote?.inspection.manifest;
  const realDigest = inspection.quote?.inspection.digest ?? '';
  const realSize = inspection.quote?.inspection.sizeBytes ?? request.sizeBytes ?? 0;
  const nextPermissions = realManifest?.permissions ?? [];
  const diff = isUpgrade && installedPermissions !== undefined
    ? computeMarketPermissionDiff(installedPermissions, nextPermissions)
    : null;
  const reviewTitle = isUpgrade && installedVersion
    ? t('plugin.hub.review.upgrade_title', { from: installedVersion, to: request.version })
    : t('plugin.hub.review.install_title', { version: request.version });

  return (
    <div className="gn-plugin-hub-review" data-testid="plugin-hub-inline-review">
      <ReviewTopBar
        originLabel={returnTo === 'installed' ? t('plugin.manager.installed') : t('plugin.market.title')}
        pluginName={plugin.name}
        reviewTitle={reviewTitle}
        hasQuote={Boolean(inspection.quote)}
        realSize={realSize}
        onClose={handleClose}
      />
      <div className="gn-plugin-hub-review-body">
        {!inspection.quote ? (
          <div className="gn-plugin-hub-review-loading">
            {inspection.loading && <Spin size="large" />}
            <Typography.Text strong>{t('plugin.market.inspect_title')}</Typography.Text>
            <Typography.Text type="secondary">{t('plugin.market.inspect_description')}</Typography.Text>
            {request.sizeBytes ? <span className="gn-plugin-hub-version-chip">{formatBytes(request.sizeBytes)}</span> : null}
            {inspection.error && <Alert showIcon type="error" message={inspection.error} />}
          </div>
        ) : (
          <div className="gn-plugin-hub-review-content">
            <ReviewHero manifest={realManifest!} plugin={plugin} installedVersion={installedVersion} remoteIcon={remoteIcon} isOfficial={isOfficial} isUpgrade={isUpgrade} />
            <MarketInspectionNotices error={submitError || inspection.error} consumed={inspection.consumed} installing={inspection.installing} />
            <ReviewIntegrityCard digest={realDigest} repository={expected.repository} copiedField={copiedField} onCopy={(field, value) => void handleCopy(field, value)} />
            <ReviewPermissionCard diff={diff} nextPermissions={nextPermissions} manifest={realManifest} />
            {!isOfficial && (
              <ReviewThirdPartyVerifyCard typedRepo={typedRepo} repoMatched={repoMatched} pasteFailed={pasteFailed} onChangeRepo={setTypedRepo} onPaste={() => void handlePaste()} />
            )}
          </div>
        )}
      </div>
      <ReviewFooter
        isUpgrade={isUpgrade}
        repository={expected.repository}
        trusted={trusted}
        hasQuote={Boolean(inspection.quote)}
        installing={inspection.installing}
        canConfirm={canConfirm}
        targetVersion={realManifest?.version ?? request.version}
        onTrustedChange={setTrusted}
        onClose={handleClose}
        onCommit={() => void handleCommit()}
      />
    </div>
  );
}
