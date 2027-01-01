import React, { useEffect, useState } from 'react';
import { Spin } from 'antd';
import { AboutWorkbenchHero } from './AboutWorkbenchHero';
import { AboutPolicyCards } from './AboutPolicyCards';
import { AboutProjectHubCard } from './AboutProjectHubCard';
import { AboutSponsorsCard } from './AboutSponsorsCard';
import { AboutReleaseNotesInspector } from './AboutReleaseNotesInspector';
import { resolveAboutWorkbenchViewModel } from './aboutWorkbenchState';
import type { DownloadSourceId } from '../../utils/driverManagerTab';
import type { AppUpdateAndDiagnosticsApi } from '../../appShell/hooks/useAppUpdateAndDiagnostics';
import type { ReleaseNotesTranslateFn } from '../updateReleaseNotes/ReleaseNotesContentBlocks';

export interface AboutGoNaviWorkbenchProps {
  t: ReleaseNotesTranslateFn;
  darkMode: boolean;
  aboutLoading: boolean;
  aboutDisplayVersion: string;
  aboutInfo: AppUpdateAndDiagnosticsApi['aboutInfo'];
  lastUpdateInfo: AppUpdateAndDiagnosticsApi['lastUpdateInfo'];
  updateChannel: string;
  isUpdateChannelLoading: boolean;
  isUpdateChannelSaving: boolean;
  changeUpdateChannel: (channel: string) => Promise<void> | void;
  autoCheckForUpdates: boolean;
  setAutoCheckForUpdates: (checked: boolean) => void;
  autoCheckForUpdatesIntervalMinutes: number;
  setAutoCheckForUpdatesIntervalMinutes: (minutes: number) => void;
  downloadSource: DownloadSourceId | string;
  downloadSourceSaving: boolean;
  handleDownloadSourceChange: (source: DownloadSourceId) => void | Promise<void>;
  installMode: AppUpdateAndDiagnosticsApi['installMode'];
  isCheckingForUpdates: boolean;
  isBackgroundProgressForLatestUpdate: boolean;
  isLatestUpdateDownloaded: boolean;
  updateDownloadProgress: AppUpdateAndDiagnosticsApi['updateDownloadProgress'];
  updateDownloadActionLabel: string;
  updateInstallActionLabel: string;
  hasUnreadReleaseNotes: boolean;
  onMarkReleaseNotesRead?: () => void;
  checkForUpdates: AppUpdateAndDiagnosticsApi['checkForUpdates'];
  muteLatestUpdate: () => void;
  showUpdateDownloadProgress: () => void;
  handleDownloadUpdateWithNotes: () => void;
  openDownloadedUpdateDirectory: () => void;
  handleInstallUpdateRequest: () => Promise<void> | void;
}

export const AboutGoNaviWorkbench: React.FC<AboutGoNaviWorkbenchProps> = (props) => {
  const {
    t, darkMode, aboutLoading, aboutDisplayVersion, aboutInfo, lastUpdateInfo, updateChannel,
    isUpdateChannelLoading, isUpdateChannelSaving, changeUpdateChannel, autoCheckForUpdates,
    setAutoCheckForUpdates, autoCheckForUpdatesIntervalMinutes,
    setAutoCheckForUpdatesIntervalMinutes, downloadSource, downloadSourceSaving,
    handleDownloadSourceChange, installMode, isCheckingForUpdates,
    isBackgroundProgressForLatestUpdate, isLatestUpdateDownloaded, updateDownloadProgress,
    updateDownloadActionLabel, updateInstallActionLabel, hasUnreadReleaseNotes,
    onMarkReleaseNotesRead, checkForUpdates, muteLatestUpdate, showUpdateDownloadProgress,
    handleDownloadUpdateWithNotes, openDownloadedUpdateDirectory, handleInstallUpdateRequest,
  } = props;

  const [stableUpdateSnapshot, setStableUpdateSnapshot] = useState<{
    channel: string;
    info: AppUpdateAndDiagnosticsApi['lastUpdateInfo'];
  }>(() => ({ channel: updateChannel, info: lastUpdateInfo }));

  const isManualCheckLoading = isCheckingForUpdates && !isUpdateChannelSaving;
  const isRefreshingUpdate = isUpdateChannelSaving || (isCheckingForUpdates && !lastUpdateInfo);

  useEffect(() => {
    if (lastUpdateInfo) {
      const nextChannel = lastUpdateInfo.channel || updateChannel;
      setStableUpdateSnapshot((current) => (
        current.channel === nextChannel && current.info === lastUpdateInfo
          ? current
          : { channel: nextChannel, info: lastUpdateInfo }
      ));
      return;
    }
    if (!isRefreshingUpdate) {
      setStableUpdateSnapshot((current) => (
        current.channel === updateChannel && current.info === null
          ? current
          : { channel: updateChannel, info: null }
      ));
    }
  }, [isRefreshingUpdate, lastUpdateInfo, updateChannel]);

  const canReuseStableSnapshot = isUpdateChannelSaving
    || (isCheckingForUpdates && stableUpdateSnapshot.channel === updateChannel);
  const displayUpdateInfo = lastUpdateInfo
    ?? (canReuseStableSnapshot ? stableUpdateSnapshot.info : null);

  const viewModel = resolveAboutWorkbenchViewModel({
    t,
    aboutDisplayVersion,
    displayUpdateInfo,
    installMode,
    isUpdateChannelLoading,
    isUpdateChannelSaving,
    updateDownloadProgress,
  });

  useEffect(() => {
    if ((aboutLoading && !aboutInfo) || !hasUnreadReleaseNotes || !lastUpdateInfo || isRefreshingUpdate) {
      return;
    }
    onMarkReleaseNotesRead?.();
  }, [aboutInfo, aboutLoading, hasUnreadReleaseNotes, isRefreshingUpdate, lastUpdateInfo, onMarkReleaseNotesRead]);

  if (aboutLoading && !aboutInfo) {
    return (
      <div className="gn-v2-about-loading">
        <Spin />
      </div>
    );
  }

  return (
    <div className="gonavi-about-pane gn-v2-about-shell">
      <div className="gn-v2-about-main-pane">
        <div className="gn-v2-about-container">
          <AboutWorkbenchHero
            t={t}
            authorName={aboutInfo?.author || t('common.unknown')}
            currentVersionText={viewModel.currentVersionText}
            latestVersionText={viewModel.latestVersionText}
            releaseTimeText={viewModel.releaseTimeText}
            hasUpdate={viewModel.hasUpdate}
            hasUpdateInfo={viewModel.hasUpdateInfo}
            installModeLabel={viewModel.installModeLabel}
            packageTypeLabel={viewModel.packageTypeLabel}
            updateChannel={updateChannel}
            downloadSource={downloadSource}
            isCheckingForUpdates={isManualCheckLoading}
            isRefreshingUpdate={isRefreshingUpdate}
            isBackgroundProgressForLatestUpdate={isBackgroundProgressForLatestUpdate}
            isLatestUpdateDownloaded={isLatestUpdateDownloaded}
            updateDownloadProgress={updateDownloadProgress}
            updateDownloadActionLabel={updateDownloadActionLabel}
            updateInstallActionLabel={updateInstallActionLabel}
            onMuteLatestUpdate={muteLatestUpdate}
            onCheckUpdates={() => { void checkForUpdates(false, false); }}
            onShowDownloadProgress={showUpdateDownloadProgress}
            onDownloadUpdateWithNotes={handleDownloadUpdateWithNotes}
            onOpenInstallDirectory={openDownloadedUpdateDirectory}
            onInstallUpdateRequest={() => { void handleInstallUpdateRequest(); }}
          />
          <AboutPolicyCards
            t={t}
            darkMode={darkMode}
            updateChannel={updateChannel}
            channelDisabled={viewModel.channelDisabled}
            onChangeUpdateChannel={(value) => { void changeUpdateChannel(value); }}
            downloadSource={downloadSource}
            downloadSourceSaving={downloadSourceSaving}
            handleDownloadSourceChange={handleDownloadSourceChange}
            autoCheckForUpdates={autoCheckForUpdates}
            onChangeAutoCheckForUpdates={setAutoCheckForUpdates}
            autoCheckForUpdatesIntervalMinutes={autoCheckForUpdatesIntervalMinutes}
            onChangeAutoCheckInterval={setAutoCheckForUpdatesIntervalMinutes}
          />
          <AboutProjectHubCard
            t={t}
            repoUrl={aboutInfo?.repoUrl}
            issueUrl={aboutInfo?.issueUrl}
            releasesUrl={displayUpdateInfo?.releaseNotesUrl || aboutInfo?.releaseUrl}
          />
          <AboutSponsorsCard t={t} />
        </div>
      </div>

      <AboutReleaseNotesInspector
        t={t}
        currentVersion={viewModel.currentVersionText}
        latestVersion={displayUpdateInfo?.latestVersion}
        channel={displayUpdateInfo?.channel || updateChannel}
        releasePublishedAt={displayUpdateInfo?.releasePublishedAt}
        releaseNotes={displayUpdateInfo?.releaseNotes}
        releaseNotesUrl={displayUpdateInfo?.releaseNotesUrl || aboutInfo?.releaseUrl}
        hasUpdate={viewModel.hasUpdate}
        hasUpdateInfo={viewModel.hasUpdateInfo}
        hasUnreadReleaseNotes={hasUnreadReleaseNotes}
        packageTypeLabel={viewModel.packageTypeLabel}
        onCheckUpdates={() => { void checkForUpdates(false, false); }}
        isCheckingForUpdates={isManualCheckLoading}
        isRefreshing={isRefreshingUpdate}
      />
    </div>
  );
};
