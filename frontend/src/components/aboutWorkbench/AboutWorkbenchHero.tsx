import React from 'react';
import { Button } from 'antd';
import {
  CloudDownloadOutlined,
  DownloadOutlined,
  SyncOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { resolveDownloadSourceMeta } from '../DownloadSourceSelect';
import { useDownloadSourceLatencies } from '../../hooks/useDownloadSourceLatencies';
import { resolveReleaseChannelBadge, type ReleaseNotesTranslateFn } from '../updateReleaseNotes/ReleaseNotesContentBlocks';
import type { DownloadSourceId } from '../../utils/driverManagerTab';
import type { AppUpdateAndDiagnosticsApi } from '../../appShell/hooks/useAppUpdateAndDiagnostics';
import { AboutHeroPipeline, AboutHeroStatusBanner } from './AboutWorkbenchHeroParts';

export type MirrorLatencyTier = 'fast' | 'medium' | 'slow' | 'probing';

export const resolveMirrorLatencyTier = (
  info?: { reachable: boolean; latencyMs: number },
): MirrorLatencyTier => {
  if (!info) return 'probing';
  if (!info.reachable || info.latencyMs <= 0) return 'slow';
  if (info.latencyMs <= 500) return 'fast';
  if (info.latencyMs <= 1200) return 'medium';
  return 'slow';
};

export interface AboutWorkbenchHeroProps {
  t: ReleaseNotesTranslateFn;
  authorName: string;
  currentVersionText: string;
  latestVersionText: string;
  releaseTimeText: string;
  hasUpdate: boolean;
  hasUpdateInfo: boolean;
  installModeLabel: string;
  packageTypeLabel: string;
  updateChannel: string;
  downloadSource: DownloadSourceId | string;
  isCheckingForUpdates: boolean;
  isRefreshingUpdate?: boolean;
  isBackgroundProgressForLatestUpdate: boolean;
  isLatestUpdateDownloaded: boolean;
  updateDownloadProgress: AppUpdateAndDiagnosticsApi['updateDownloadProgress'];
  updateDownloadActionLabel: string;
  updateInstallActionLabel: string;
  onMuteLatestUpdate: () => void;
  onCheckUpdates: () => void;
  onShowDownloadProgress: () => void;
  onDownloadUpdateWithNotes: () => void;
  onOpenInstallDirectory: () => void;
  onInstallUpdateRequest: () => void;
}

const resolveHeroBannerState = ({
  t, isLatestUpdateDownloaded, isDownloading, hasUpdate, hasUpdateInfo, latestVersionText, downloadPercent,
}: {
  t: ReleaseNotesTranslateFn;
  isLatestUpdateDownloaded: boolean;
  isDownloading: boolean;
  hasUpdate: boolean;
  hasUpdateInfo: boolean;
  latestVersionText: string;
  downloadPercent: number;
}): { tone: 'is-ready' | 'is-ok' | 'is-idle'; text: string } => {
  if (isLatestUpdateDownloaded) {
    return { tone: 'is-ready', text: t('app.about.workbench.banner_downloaded', { version: latestVersionText }) };
  }
  if (isDownloading) {
    return {
      tone: 'is-ready',
      text: t('app.about.workbench.banner_downloading', { version: latestVersionText, percent: downloadPercent }),
    };
  }
  if (hasUpdate) {
    return { tone: 'is-ready', text: t('app.about.workbench.banner_ready', { version: latestVersionText }) };
  }
  if (hasUpdateInfo) {
    return { tone: 'is-ok', text: t('app.about.workbench.banner_latest', { version: latestVersionText }) };
  }
  return { tone: 'is-idle', text: t('app.about.workbench.banner_unchecked') };
};

export const AboutWorkbenchHero: React.FC<AboutWorkbenchHeroProps> = ({
  t, authorName, currentVersionText, latestVersionText, releaseTimeText, hasUpdate, hasUpdateInfo,
  installModeLabel, packageTypeLabel, updateChannel, downloadSource, isCheckingForUpdates,
  isRefreshingUpdate = false, isBackgroundProgressForLatestUpdate, isLatestUpdateDownloaded,
  updateDownloadProgress, updateDownloadActionLabel, updateInstallActionLabel,
  onMuteLatestUpdate, onCheckUpdates, onShowDownloadProgress, onDownloadUpdateWithNotes,
  onOpenInstallDirectory, onInstallUpdateRequest,
}) => {
  const { latencies, probing } = useDownloadSourceLatencies(true);
  const sourceMeta = resolveDownloadSourceMeta(downloadSource);
  const sourceLabel = t(sourceMeta.labelKey);
  const sourceLatency = latencies[sourceMeta.id];
  const latencyMs = sourceLatency?.reachable && sourceLatency.latencyMs > 0 ? sourceLatency.latencyMs : null;
  const isTimeout = Boolean(sourceLatency && !sourceLatency.reachable);
  const latencyTier = resolveMirrorLatencyTier(sourceLatency);
  const channelBadge = resolveReleaseChannelBadge(updateChannel, t);

  const localDetail = installModeLabel
    ? `${currentVersionText} · ${installModeLabel}`
    : `${currentVersionText} · ${t('app.about.workbench.local_running')}`;
  const mirrorTooltip = latencyMs !== null
    ? `${sourceLabel} · ${latencyMs}ms`
    : (isTimeout ? `${sourceLabel} · ${t('app.download_source.latency.timeout')}` : sourceLabel);
  const targetVersionDisplay = hasUpdateInfo ? latestVersionText : t('app.about.update_status.not_checked');
  const targetDetail = hasUpdate && packageTypeLabel
    ? `${targetVersionDisplay} · ${packageTypeLabel}`
    : targetVersionDisplay;

  const isDownloading = isBackgroundProgressForLatestUpdate && !isLatestUpdateDownloaded;
  const downloadPercent = Math.round(updateDownloadProgress?.percent || 0);
  const banner = resolveHeroBannerState({
    t, isLatestUpdateDownloaded, isDownloading, hasUpdate, hasUpdateInfo, latestVersionText, downloadPercent,
  });

  return (
    <section
      className="gn-v2-about-hero gn-v2-about-stagger"
      style={{ '--gn-stagger-idx': 0 } as React.CSSProperties}
      aria-label={t('app.about.version_update.title')}
    >
      <div className="gn-v2-about-hero-top">
        <section className="gonavi-about-identity" aria-label="GoNavi">
          <h2 className="gn-v2-about-brand-title">GoNavi</h2>
          <span className="gn-v2-about-author-pill">
            <UserOutlined aria-hidden="true" />
            <span>{authorName}</span>
          </span>
          {channelBadge ? (
            <span className={`gn-v2-about-channel-pill${channelBadge.isDev ? ' is-dev' : ''}`}>
              {channelBadge.label}
            </span>
          ) : null}
        </section>

        <div className="gn-v2-about-hero-actions">
          {isDownloading ? (
            <Button icon={<DownloadOutlined />} onClick={onShowDownloadProgress}>
              {t('app.about.action.download_progress')}
            </Button>
          ) : null}
          {hasUpdate && !isLatestUpdateDownloaded && !isDownloading ? (
            <Button className="gn-v2-about-mute-btn" disabled={isRefreshingUpdate} onClick={onMuteLatestUpdate}>
              {t('app.about.action.mute_this_version')}
            </Button>
          ) : null}
          <Button icon={<CloudDownloadOutlined />} loading={isCheckingForUpdates} onClick={onCheckUpdates}>
            {t('app.about.action.check_updates')}
          </Button>
          {hasUpdate && !isLatestUpdateDownloaded && !isDownloading ? (
            <Button type="primary" icon={<DownloadOutlined />} disabled={isRefreshingUpdate} onClick={onDownloadUpdateWithNotes}>
              {updateDownloadActionLabel}
            </Button>
          ) : null}
          {isLatestUpdateDownloaded ? (
            <Button onClick={onOpenInstallDirectory}>{t('app.about.action.open_install_directory')}</Button>
          ) : null}
          {isLatestUpdateDownloaded ? (
            <Button type="primary" icon={<SyncOutlined />} onClick={onInstallUpdateRequest}>
              {updateInstallActionLabel}
            </Button>
          ) : null}
        </div>
      </div>

      <AboutHeroPipeline
        t={t}
        localDetail={localDetail}
        sourceLabel={sourceLabel}
        mirrorTooltip={mirrorTooltip}
        latencyMs={latencyMs}
        isTimeout={isTimeout}
        probing={probing}
        latencyTier={latencyTier}
        hasUpdate={hasUpdate}
        hasUpdateInfo={hasUpdateInfo}
        targetDetail={targetDetail}
      />
      <AboutHeroStatusBanner
        bannerTone={banner.tone}
        bannerText={banner.text}
        releaseTimeText={releaseTimeText}
        isDownloading={isDownloading}
        downloadPercent={downloadPercent}
      />
    </section>
  );
};
