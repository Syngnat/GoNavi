import React from 'react';
import { message } from 'antd';
import { useStore } from '../../store';
import { refreshActiveConnectionSidebarLayout } from '../../utils/connectionSidebarLayoutCoordinator';
import {
  countCloudBackupPulledItems,
  formatCloudBackupPulledSummary,
} from './cloudBackupRestoreSummary';
import {
  fallbackText,
  formatSyncTimestamp,
  getCloudBackupBindings,
  type CloudBackupConfig,
  type CloudBackupSyncStatus,
  type CloudBackupTranslate,
} from './cloudBackupTypes';

export const showCloudBackupSuccessFeedback = (
  key: string,
  title: string,
  description: string,
): void => {
  void message.success({
    key,
    duration: 4,
    content: React.createElement(
      'span',
      { className: 'gonavi-cloud-backup-feedback' },
      React.createElement('span', { className: 'gonavi-cloud-backup-feedback__title' }, title),
      React.createElement('span', { className: 'gonavi-cloud-backup-feedback__description' }, description),
    ),
  });
};

export const extractCloudBackupErrorMessage = (err: unknown): string => {
  if (err instanceof Error && err.message) return err.message;
  if (err && typeof err === 'object' && 'message' in err) {
    return String((err as { message?: unknown }).message || err);
  }
  return String(err);
};

export async function refreshRestoredCloudBackupStoreState(): Promise<void> {
  const bindings = getCloudBackupBindings();
  const state = useStore.getState();
  if (typeof bindings?.GetSavedConnections === 'function') {
    try {
      const connections = await bindings.GetSavedConnections();
      if (Array.isArray(connections)) state.replaceConnections(connections);
    } catch {
      // Keep existing store state as fallback.
    }
  }
  try {
    const refreshedViaCoordinator = await refreshActiveConnectionSidebarLayout();
    if (!refreshedViaCoordinator && typeof bindings?.LoadConnectionSidebarLayout === 'function') {
      const layout = await bindings.LoadConnectionSidebarLayout();
      if (layout?.initialized) {
        state.replaceConnectionSidebarLayout({
          connectionTags: Array.isArray(layout.connectionTags) ? layout.connectionTags : [],
          sidebarRootOrder: Array.isArray(layout.sidebarRootOrder) ? layout.sidebarRootOrder : [],
          rootSortMode: layout.rootSortMode,
          rootConnectionSortMode: layout.rootConnectionSortMode,
        });
      }
    }
  } catch {
    // Keep existing sidebar layout state as fallback.
  }
  if (typeof bindings?.GetSavedQueries === 'function') {
    try {
      const queries = await bindings.GetSavedQueries();
      if (Array.isArray(queries)) state.replaceSavedQueries(queries);
    } catch {
      // Keep existing store state as fallback.
    }
  }
  if (typeof bindings?.GetSavedQueryGroups === 'function') {
    try {
      const groups = await bindings.GetSavedQueryGroups();
      if (Array.isArray(groups)) state.replaceSavedQueryGroups(groups);
    } catch {
      // Keep existing saved query groups as fallback.
    }
  }
}

export const notifyCloudBackupSyncResult = (
  t: CloudBackupTranslate,
  config: CloudBackupConfig,
  syncStatus?: CloudBackupSyncStatus | null,
): void => {
  const providerLabel = config.provider === 's3'
    ? fallbackText(t, 'app.cloud_backup.provider.s3', 'S3')
    : fallbackText(t, 'app.cloud_backup.provider.webdav', 'WebDAV');
  const syncedAt = formatSyncTimestamp(syncStatus?.lastSyncAt) || formatSyncTimestamp(new Date().toISOString());
  const pulledTotal = countCloudBackupPulledItems(syncStatus);

  if (pulledTotal > 0) {
    const pulledSummary = formatCloudBackupPulledSummary(t, syncStatus);
    showCloudBackupSuccessFeedback(
      'cloud-backup-sync-complete',
      fallbackText(t, 'app.cloud_backup.feedback.synced.title', 'Cloud backup synced'),
      fallbackText(
        t,
        'app.cloud_backup.feedback.synced_bidirectional.description',
        `Encrypted and synced ${config.backupCategories.length} local categories to ${providerLabel}, and pulled missing items from cloud (${pulledSummary}) at ${syncedAt}.`,
        {
          provider: providerLabel,
          count: config.backupCategories.length,
          pulled: pulledSummary,
          time: syncedAt,
        },
      ),
    );
    if (syncStatus?.restartRequired) {
      message.warning(fallbackText(
        t,
        'app.cloud_backup.feedback.synced_restart_required',
        'Pulled missing app settings or credentials from the cloud. Restart GoNavi to apply them fully.',
      ));
    }
    return;
  }

  showCloudBackupSuccessFeedback(
    'cloud-backup-sync-complete',
    fallbackText(t, 'app.cloud_backup.feedback.synced.title', 'Cloud backup synced'),
    fallbackText(
      t,
      'app.cloud_backup.feedback.synced.description',
      `Encrypted and synced ${config.backupCategories.length} local categories to ${providerLabel} (no remote-only items to pull) at ${syncedAt}.`,
      { provider: providerLabel, count: config.backupCategories.length, time: syncedAt },
    ),
  );
};
