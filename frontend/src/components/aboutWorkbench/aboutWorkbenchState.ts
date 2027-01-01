import { formatAboutReleaseTime } from '../../appShell/aboutSettingsFormat';
import type { AppUpdateAndDiagnosticsApi } from '../../appShell/hooks/useAppUpdateAndDiagnostics';
import type { ReleaseNotesTranslateFn } from '../updateReleaseNotes/ReleaseNotesContentBlocks';

export interface AboutWorkbenchViewModelInput {
  t: ReleaseNotesTranslateFn;
  aboutDisplayVersion: string;
  displayUpdateInfo: AppUpdateAndDiagnosticsApi['lastUpdateInfo'];
  installMode: AppUpdateAndDiagnosticsApi['installMode'];
  isUpdateChannelLoading: boolean;
  isUpdateChannelSaving: boolean;
  updateDownloadProgress: AppUpdateAndDiagnosticsApi['updateDownloadProgress'];
}

export interface AboutWorkbenchViewModel {
  hasUpdate: boolean;
  hasUpdateInfo: boolean;
  currentVersionText: string;
  latestVersionText: string;
  releaseTimeText: string;
  packageTypeLabel: string;
  installModeLabel: string;
  channelDisabled: boolean;
}

export const resolveAboutWorkbenchViewModel = ({
  t,
  aboutDisplayVersion,
  displayUpdateInfo,
  installMode,
  isUpdateChannelLoading,
  isUpdateChannelSaving,
  updateDownloadProgress,
}: AboutWorkbenchViewModelInput): AboutWorkbenchViewModel => {
  const hasUpdate = Boolean(displayUpdateInfo?.hasUpdate);
  const hasUpdateInfo = Boolean(displayUpdateInfo);
  const currentVersionText = displayUpdateInfo?.currentVersion || aboutDisplayVersion;
  const latestVersionText = displayUpdateInfo?.latestVersion || t('common.unknown');
  const releaseTimeText = formatAboutReleaseTime(displayUpdateInfo?.releasePublishedAt);
  const rawPackageType = String(displayUpdateInfo?.packageType || '');
  const packageTypeLabel = ['portable', 'msi', 'dmg', 'archive'].includes(rawPackageType)
    ? t(`app.about.package_type.${rawPackageType}`)
    : '';
  const installModeLabel = installMode === 'msi' || installMode === 'portable'
    ? t(`app.about.install_mode.${installMode}`)
    : '';
  const channelDisabled = isUpdateChannelLoading
    || isUpdateChannelSaving
    || updateDownloadProgress.status === 'start'
    || updateDownloadProgress.status === 'downloading';

  return {
    hasUpdate,
    hasUpdateInfo,
    currentVersionText,
    latestVersionText,
    releaseTimeText,
    packageTypeLabel,
    installModeLabel,
    channelDisabled,
  };
};

export const resolveInspectorFooterCaption = ({
  t,
  hasUpdate,
  hasUpdateInfo,
  packageTypeLabel,
  latestVersionText,
}: {
  t: ReleaseNotesTranslateFn;
  hasUpdate: boolean;
  hasUpdateInfo: boolean;
  packageTypeLabel: string;
  latestVersionText?: string;
}): string => {
  if (!hasUpdateInfo) {
    return t('app.about.update_status.not_checked');
  }
  if (hasUpdate) {
    if (packageTypeLabel) {
      return t('app.about.workbench.inspector.footer_ready', { package: packageTypeLabel });
    }
    return t('app.about.workbench.banner_ready', {
      version: latestVersionText || t('common.unknown'),
    });
  }
  return t('app.about.workbench.inspector.footer_latest');
};
