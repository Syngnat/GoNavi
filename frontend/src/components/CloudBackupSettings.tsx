import React, { useMemo } from 'react';
import { Alert, Spin } from 'antd';
import { CloudBackupRestoreModal } from './CloudBackupRestoreDialog';
import { CloudBackupCredentialsCard } from './cloudBackup/CloudBackupCredentialsCard';
import { CloudBackupPipelineHero } from './cloudBackup/CloudBackupPipelineHero';
import { CloudBackupScopeCard } from './cloudBackup/CloudBackupScopeCard';
import { CloudBackupSnapshotDrawer } from './cloudBackup/CloudBackupSnapshotDrawer';
import { CloudBackupStorageCard } from './cloudBackup/CloudBackupStorageCard';
import {
  fallbackText,
  getActiveRemoteObjectLabel,
  type CloudBackupTranslate,
} from './cloudBackup/cloudBackupTypes';
import { useCloudBackupController } from './cloudBackup/useCloudBackupController';
import { useI18n } from '../i18n/provider';
import { useStore } from '../store';

type Props = {
  t?: CloudBackupTranslate;
};

export default function CloudBackupSettings({ t: tProp }: Props = {}) {
  const { t: tFromI18n } = useI18n();
  const t: CloudBackupTranslate = useMemo(
    () => tProp ?? ((key, params) => tFromI18n(key, params)),
    [tProp, tFromI18n],
  );
  const localConnectionCount = useStore((state) => state.connections.length);
  const ctrl = useCloudBackupController(t);

  if (ctrl.loading) {
    return (
      <div className="gn-v2-cb-loading">
        <Spin />
      </div>
    );
  }

  const providerLabel = ctrl.config.provider === 's3'
    ? fallbackText(t, 'app.cloud_backup.provider.s3', 'S3')
    : fallbackText(t, 'app.cloud_backup.provider.webdav', 'WebDAV');
  const remoteObjectName = getActiveRemoteObjectLabel(ctrl.config);

  return (
    <div className="gonavi-cloud-backup-settings gn-v2-cb-shell has-inspector">
      <div className="gn-v2-cb-main-pane">
        <div className={`gn-v2-cb-container${ctrl.unavailable ? ' is-unavailable' : ''}`}>
          {ctrl.unavailable ? (
            <Alert
              type="info"
              showIcon
              message={fallbackText(
                t,
                'app.cloud_backup.unavailable',
                'Cloud backup is unavailable in this runtime. Restart with the Wails desktop runtime.',
              )}
            />
          ) : null}

          <CloudBackupPipelineHero
            config={ctrl.config}
            localConnectionCount={localConnectionCount}
            hasUnsavedChanges={ctrl.hasUnsavedChanges}
            unavailable={ctrl.unavailable}
            saving={ctrl.saving}
            activeAction={ctrl.activeAction}
            testing={ctrl.testing}
            remoteOperationsDisabled={ctrl.remoteOperationsDisabled}
            testResult={ctrl.testResult}
            error={ctrl.error}
            t={t}
            onToggleEnabled={(enabled) => ctrl.patchConfig({ enabled })}
            onTestConnection={() => void ctrl.runTestConnection()}
            onCheckRemote={() => void ctrl.handleCheckRemote('hero')}
            onSyncNow={() => void ctrl.handleSyncNow()}
            onSave={() => void ctrl.persistConfig(ctrl.config)}
            onQuickSwitchDirect={ctrl.handleQuickSwitchDirect}
            onClearError={() => ctrl.setError('')}
          />

          <div className="gn-v2-cb-bento-grid">
            <CloudBackupStorageCard
              config={ctrl.config}
              unavailable={ctrl.unavailable}
              t={t}
              onPatchConfig={ctrl.patchConfig}
            />

            <CloudBackupCredentialsCard
              config={ctrl.config}
              secrets={ctrl.secrets}
              revealedSecrets={ctrl.revealedSecrets}
              revealingField={ctrl.revealingField}
              secretResetVersion={ctrl.secretResetVersion}
              unavailable={ctrl.unavailable}
              saving={ctrl.saving}
              t={t}
              onPatchSecrets={ctrl.patchSecrets}
              onRevealSecret={ctrl.handleRevealSecret}
              onHideSecret={ctrl.handleHideSecret}
              onClearProviderCredential={() => void ctrl.persistConfig(
                ctrl.config,
                ctrl.config.provider === 's3'
                  ? { clearS3Credential: true }
                  : { clearWebdavCredential: true },
              )}
            />

            <CloudBackupScopeCard
              config={ctrl.config}
              unavailable={ctrl.unavailable}
              t={t}
              onChangeCategories={(backupCategories) => ctrl.patchConfig({ backupCategories })}
              onChangeSchedule={(schedule) => ctrl.patchConfig({ schedule })}
            />
          </div>
        </div>
      </div>

      <CloudBackupSnapshotDrawer
        config={ctrl.config}
        preview={ctrl.preview}
        selectedItem={ctrl.selectedPreviewItem}
        loadingItemKey={ctrl.loadingPreviewItemKey}
        itemError={ctrl.previewItemError}
        providerLabel={providerLabel}
        activeAction={ctrl.activeAction}
        autoLoadingPreview={ctrl.autoLoadingPreview}
        remoteOperationsDisabled={ctrl.remoteOperationsDisabled}
        hasUnsavedChanges={ctrl.hasUnsavedChanges}
        t={t}
        onRefresh={() => void ctrl.handleCheckRemote('drawer')}
        onSelectItem={(category, itemKey) => void ctrl.handleSelectPreviewItem(category, itemKey)}
        onClearSelectedItem={ctrl.handleClearSelectedPreviewItem}
        onRestore={() => void ctrl.handleRestore()}
      />

      <CloudBackupRestoreModal
        open={ctrl.restoreModalOpen}
        preview={ctrl.restoreModalPreview}
        providerLabel={providerLabel}
        remoteObjectName={remoteObjectName}
        restoring={ctrl.activeAction === 'restore'}
        error={ctrl.restoreModalError}
        t={t}
        onConfirm={(categories) => void ctrl.handleConfirmRestore(categories)}
        onCancel={ctrl.handleCloseRestoreModal}
      />
    </div>
  );
}
