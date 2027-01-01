import {
  SkinOutlined,
  BgColorsOutlined,
  AppstoreOutlined,
} from '@ant-design/icons';
import React from 'react';
import { AboutGoNaviWorkbench } from '../../components/aboutWorkbench/AboutGoNaviWorkbench';
import type { AppUpdateAndDiagnosticsApi } from './useAppUpdateAndDiagnostics';
import type { AppCoreStateApi } from './useAppCoreState';
import type { AppSettingsPanesRenderApi } from './useAppSettingsPanesRender';
import type { AppQuitAndUpdateApi } from './useAppQuitAndUpdate';
import type { AppSecurityUpdateApi } from './useAppSecurityUpdate';
import type { AppShellStateApi } from './useAppShellState';
import type { AppBootstrapEffectsApi } from './useAppBootstrapEffects';

export interface UseAppAboutSettingsRenderInput {
  isBackgroundProgressForLatestUpdate: AppUpdateAndDiagnosticsApi['isBackgroundProgressForLatestUpdate'];
  isLatestUpdateDownloaded: AppUpdateAndDiagnosticsApi['isLatestUpdateDownloaded'];
  showUpdateDownloadProgress: AppUpdateAndDiagnosticsApi['showUpdateDownloadProgress'];
  lastUpdateInfo: AppUpdateAndDiagnosticsApi['lastUpdateInfo'];
  muteLatestUpdate: AppUpdateAndDiagnosticsApi['muteLatestUpdate'];
  isCheckingForUpdates: AppUpdateAndDiagnosticsApi['isCheckingForUpdates'];
  checkForUpdates: AppUpdateAndDiagnosticsApi['checkForUpdates'];
  openDownloadedUpdateDirectory: AppUpdateAndDiagnosticsApi['openDownloadedUpdateDirectory'];
  t: AppCoreStateApi['t'];
  handleDownloadUpdateWithNotes: AppUpdateAndDiagnosticsApi['handleDownloadUpdateWithNotes'];
  updateDownloadActionLabel: AppSettingsPanesRenderApi['updateDownloadActionLabel'];
  handleInstallUpdateRequest: AppQuitAndUpdateApi['handleInstallUpdateRequest'];
  updateInstallActionLabel: AppSettingsPanesRenderApi['updateInstallActionLabel'];
  aboutLoading: AppUpdateAndDiagnosticsApi['aboutLoading'];
  aboutDisplayVersion: AppUpdateAndDiagnosticsApi['aboutDisplayVersion'];
  aboutInfo: AppUpdateAndDiagnosticsApi['aboutInfo'];
  aboutUpdateStatus: AppUpdateAndDiagnosticsApi['aboutUpdateStatus'];
  updateChannel: AppUpdateAndDiagnosticsApi['updateChannel'];
  changeUpdateChannel: AppUpdateAndDiagnosticsApi['changeUpdateChannel'];
  isUpdateChannelLoading: AppUpdateAndDiagnosticsApi['isUpdateChannelLoading'];
  isUpdateChannelSaving: AppUpdateAndDiagnosticsApi['isUpdateChannelSaving'];
  updateDownloadProgress: AppUpdateAndDiagnosticsApi['updateDownloadProgress'];
  utilityPanelStyle: AppSecurityUpdateApi['utilityPanelStyle'];
  utilityMutedTextStyle: AppSecurityUpdateApi['utilityMutedTextStyle'];
  darkMode: AppCoreStateApi['darkMode'];
  overlayTheme: AppSecurityUpdateApi['overlayTheme'];
  installMode: AppUpdateAndDiagnosticsApi['installMode'];
  onMarkReleaseNotesRead: AppUpdateAndDiagnosticsApi['handleReleaseNotesModalOpen'];
  hasUnreadReleaseNotes: AppUpdateAndDiagnosticsApi['hasUnreadReleaseNotes'];
  autoCheckForUpdates: AppCoreStateApi['autoCheckForUpdates'];
  setAutoCheckForUpdates: AppCoreStateApi['setAutoCheckForUpdates'];
  autoCheckForUpdatesIntervalMinutes: AppCoreStateApi['autoCheckForUpdatesIntervalMinutes'];
  setAutoCheckForUpdatesIntervalMinutes: AppCoreStateApi['setAutoCheckForUpdatesIntervalMinutes'];
  downloadSource: AppShellStateApi['downloadSource'];
  downloadSourceSaving: AppShellStateApi['downloadSourceSaving'];
  handleDownloadSourceChange: AppBootstrapEffectsApi['handleDownloadSourceChange'];
}

export const useAppAboutSettingsRender = ({
  isBackgroundProgressForLatestUpdate, isLatestUpdateDownloaded, showUpdateDownloadProgress,
  lastUpdateInfo, muteLatestUpdate, isCheckingForUpdates, checkForUpdates,
  openDownloadedUpdateDirectory, t, handleDownloadUpdateWithNotes, updateDownloadActionLabel,
  handleInstallUpdateRequest, updateInstallActionLabel, aboutLoading, aboutDisplayVersion,
  aboutInfo, updateChannel, changeUpdateChannel, isUpdateChannelLoading,
  isUpdateChannelSaving, updateDownloadProgress, darkMode, installMode,
  onMarkReleaseNotesRead, hasUnreadReleaseNotes, autoCheckForUpdates,
  setAutoCheckForUpdates, autoCheckForUpdatesIntervalMinutes, setAutoCheckForUpdatesIntervalMinutes,
  downloadSource, downloadSourceSaving, handleDownloadSourceChange,
}: UseAppAboutSettingsRenderInput) => {
  const renderSettingsCenterAboutPane = () => (
      <AboutGoNaviWorkbench
        t={t}
        darkMode={darkMode}
        aboutLoading={aboutLoading}
        aboutDisplayVersion={aboutDisplayVersion}
        aboutInfo={aboutInfo}
        lastUpdateInfo={lastUpdateInfo}
        updateChannel={updateChannel}
        isUpdateChannelLoading={isUpdateChannelLoading}
        isUpdateChannelSaving={isUpdateChannelSaving}
        changeUpdateChannel={changeUpdateChannel}
        autoCheckForUpdates={autoCheckForUpdates}
        setAutoCheckForUpdates={setAutoCheckForUpdates}
        autoCheckForUpdatesIntervalMinutes={autoCheckForUpdatesIntervalMinutes}
        setAutoCheckForUpdatesIntervalMinutes={setAutoCheckForUpdatesIntervalMinutes}
        downloadSource={downloadSource}
        downloadSourceSaving={downloadSourceSaving}
        handleDownloadSourceChange={handleDownloadSourceChange}
        installMode={installMode}
        isCheckingForUpdates={isCheckingForUpdates}
        isBackgroundProgressForLatestUpdate={isBackgroundProgressForLatestUpdate}
        isLatestUpdateDownloaded={isLatestUpdateDownloaded}
        updateDownloadProgress={updateDownloadProgress}
        updateDownloadActionLabel={updateDownloadActionLabel}
        updateInstallActionLabel={updateInstallActionLabel}
        hasUnreadReleaseNotes={hasUnreadReleaseNotes}
        onMarkReleaseNotesRead={onMarkReleaseNotesRead}
        checkForUpdates={checkForUpdates}
        muteLatestUpdate={muteLatestUpdate}
        showUpdateDownloadProgress={showUpdateDownloadProgress}
        handleDownloadUpdateWithNotes={handleDownloadUpdateWithNotes}
        openDownloadedUpdateDirectory={openDownloadedUpdateDirectory}
        handleInstallUpdateRequest={handleInstallUpdateRequest}
      />
  );

  const renderThemeSettingsSection = (title: React.ReactNode, children: React.ReactNode, hint?: React.ReactNode) => (
      <section className="gonavi-settings-section">
          {title ? <div className="gonavi-settings-section-title">{title}</div> : null}
          {hint ? <div className="gonavi-settings-section-hint">{hint}</div> : null}
          <div>{children}</div>
      </section>
  );

  const renderThemeSettingsRow = ({
      label,
      hint,
      control,
      stacked = false,
      controlOnly = false,
  }: {
      label?: React.ReactNode;
      hint?: React.ReactNode;
      control: React.ReactNode;
      stacked?: boolean;
      // Render control only when section heading already conveys purpose.
      controlOnly?: boolean;
  }) => (
      <div className={`gonavi-settings-row${stacked || controlOnly ? ' is-stacked' : ''}${controlOnly ? ' is-control-only' : ''}`}>
          {!controlOnly ? (
              <div>
                  <div className="gonavi-settings-label">{label}</div>
                  {hint ? <div className="gonavi-settings-label-hint">{hint}</div> : null}
              </div>
          ) : null}
          <div className="gonavi-settings-control">{control}</div>
      </div>
  );

  const renderThemeModePreview = (preview: 'light' | 'dark' | 'system') => (
      <div
        aria-hidden
        className={`gonavi-settings-mode-preview${preview === 'system' ? ' is-system' : ''}`}
      >
          {(preview === 'light' || preview === 'system') ? (
              <div className="gonavi-settings-mode-preview-pane is-light">
                  <span className="gonavi-settings-mode-preview-line" />
                  <span className="gonavi-settings-mode-preview-line" />
                  <span className="gonavi-settings-mode-preview-line" />
              </div>
          ) : null}
          {(preview === 'dark' || preview === 'system') ? (
              <div className="gonavi-settings-mode-preview-pane is-dark">
                  <span className="gonavi-settings-mode-preview-line" />
                  <span className="gonavi-settings-mode-preview-line" />
                  <span className="gonavi-settings-mode-preview-line" />
              </div>
          ) : null}
      </div>
  );

  const themeSettingsSections = [
      { value: 'theme' as const, label: t('app.theme.nav.theme.title'), icon: <SkinOutlined /> },
      { value: 'appearance' as const, label: t('app.theme.nav.appearance.title'), icon: <BgColorsOutlined /> },
      { value: 'workspace' as const, label: t('app.theme.nav.workspace.title'), icon: <AppstoreOutlined /> },
  ];
  return {
    renderSettingsCenterAboutPane, renderThemeSettingsSection,
    renderThemeSettingsRow, renderThemeModePreview, themeSettingsSections,
  };
};

export type AppAboutSettingsRenderApi = ReturnType<typeof useAppAboutSettingsRender>;
