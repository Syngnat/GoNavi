import {
  DeleteOutlined,
  DownOutlined,
  DownloadOutlined,
  ExportOutlined,
  FolderOpenOutlined,
  ImportOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import { Button, Dropdown, Tooltip, type MenuProps } from 'antd';
import type { ReactNode } from 'react';
import { t } from '../../i18n';
import DownloadSourceSelect from '../DownloadSourceSelect';
import type { DriverManagerModalProps } from '../DriverManagerModal';
import type { DriverManagerNetworkSummaryApi } from './driverManagerNetworkSummary';
import type { DriverManagerBatchApi } from './useDriverManagerBatch';
import type { DriverManagerInstallApi } from './useDriverManagerInstall';
import type { DriverManagerRemovalApi } from './useDriverManagerRemoval';
import type { DriverManagerRowsApi } from './useDriverManagerRows';
import type { DriverManagerStateApi } from './useDriverManagerState';
import type { DriverManagerStatusLoadingApi } from './useDriverManagerStatusLoading';

export interface DriverManagerHeaderProps {
  initialStatusLoading: DriverManagerRowsApi['initialStatusLoading'];
  headerMirrorControl?: ReactNode;
  onChangeDownloadSource: DriverManagerModalProps['onChangeDownloadSource'];
  downloadSource: DriverManagerModalProps['downloadSource'];
  downloadSourceSwitching: Exclude<DriverManagerModalProps['downloadSourceSwitching'], undefined>;
  darkMode: DriverManagerStateApi['darkMode'];
  networkTooltipTitle: DriverManagerNetworkSummaryApi['networkTooltipTitle'];
  networkDotTone: DriverManagerNetworkSummaryApi['networkDotTone'];
  networkChecking: DriverManagerStateApi['networkChecking'];
  checkNetworkStatus: DriverManagerStatusLoadingApi['checkNetworkStatus'];
  refreshStatus: DriverManagerStatusLoadingApi['refreshStatus'];
  loading: DriverManagerStateApi['loading'];
  driverBatchOperationBusy: DriverManagerInstallApi['driverBatchOperationBusy'];
  batchAction: DriverManagerStateApi['batchAction'];
  installableRows: DriverManagerRowsApi['installableRows'];
  reinstallableRows: DriverManagerRowsApi['reinstallableRows'];
  removableRows: DriverManagerRowsApi['removableRows'];
  installAllDrivers: DriverManagerBatchApi['installAllDrivers'];
  reinstallNeededDrivers: DriverManagerBatchApi['reinstallNeededDrivers'];
  removeAllDrivers: DriverManagerBatchApi['removeAllDrivers'];
  openDriverDirectory: DriverManagerRemovalApi['openDriverDirectory'];
  batchDirectoryImporting: DriverManagerStateApi['batchDirectoryImporting'];
  requestInstallDriversFromDirectory: DriverManagerInstallApi['requestInstallDriversFromDirectory'];
  driverPackageExporting: DriverManagerInstallApi['driverPackageExporting'];
  packageTransferDisabled: DriverManagerInstallApi['packageTransferDisabled'];
  installedDriverCount: DriverManagerInstallApi['installedDriverCount'];
  requestExportDriverPackage: DriverManagerInstallApi['requestExportDriverPackage'];
  driverPackageInspecting: DriverManagerInstallApi['driverPackageInspecting'];
  requestImportDriverPackage: DriverManagerInstallApi['requestImportDriverPackage'];
}

const NetworkSignalGlyph = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M2.2 6.2C5.4 3.4 10.6 3.4 13.8 6.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    <path d="M4.5 8.8C6.5 7 9.5 7 11.5 8.8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    <circle cx="8" cy="11.6" r="1.25" fill="currentColor" />
  </svg>
);

export const DriverManagerHeader = ({
  initialStatusLoading,
  headerMirrorControl,
  onChangeDownloadSource,
  downloadSource,
  downloadSourceSwitching,
  darkMode,
  networkTooltipTitle,
  networkDotTone,
  networkChecking,
  checkNetworkStatus,
  refreshStatus,
  loading,
  driverBatchOperationBusy,
  batchAction,
  installableRows,
  reinstallableRows,
  removableRows,
  installAllDrivers,
  reinstallNeededDrivers,
  removeAllDrivers,
  openDriverDirectory,
  batchDirectoryImporting,
  requestInstallDriversFromDirectory,
  driverPackageExporting,
  packageTransferDisabled,
  installedDriverCount,
  requestExportDriverPackage,
  driverPackageInspecting,
  requestImportDriverPackage,
}: DriverManagerHeaderProps) => {
  const hasReinstallTargets = reinstallableRows.length > 0;

  const secondaryMenuItems: MenuProps['items'] = [
    {
      key: 'group-offline',
      type: 'group',
      label: t('driver_manager.menu.group_offline'),
      children: [
        {
          key: 'import-zip',
          icon: <ImportOutlined />,
          label: t('driver_manager.menu.import_zip_batch'),
          disabled: packageTransferDisabled || driverPackageInspecting,
          onClick: () => { void requestImportDriverPackage(); },
        },
        {
          key: 'export-zip',
          icon: <ExportOutlined />,
          label: t('driver_manager.menu.export_zip_batch'),
          disabled: packageTransferDisabled || installedDriverCount === 0 || driverPackageExporting,
          onClick: () => { void requestExportDriverPackage(); },
        },
        {
          key: 'import-dir',
          icon: <ImportOutlined />,
          label: t('driver_manager.menu.import_dir_batch'),
          disabled: batchDirectoryImporting,
          onClick: () => requestInstallDriversFromDirectory({ forceOverwrite: false }),
        },
        {
          key: 'import-dir-overwrite',
          icon: <ImportOutlined />,
          label: t('driver_manager.menu.import_dir_overwrite'),
          disabled: batchDirectoryImporting,
          onClick: () => requestInstallDriversFromDirectory({ forceOverwrite: true }),
        },
      ],
    },
    { type: 'divider' },
    {
      key: 'group-batch',
      type: 'group',
      label: t('driver_manager.menu.group_batch'),
      children: [
        {
          key: 'open-dir',
          icon: <FolderOpenOutlined />,
          label: t('driver.modal.toolbar.openDirectory'),
          onClick: () => { void openDriverDirectory(); },
        },
        ...(hasReinstallTargets ? [{
          key: 'install-all',
          icon: <DownloadOutlined />,
          label: t('driver.modal.toolbar.installAll'),
          disabled: driverBatchOperationBusy || (!initialStatusLoading && installableRows.length === 0),
          onClick: () => { void installAllDrivers(); },
        }] : []),
        {
          key: 'remove-all',
          icon: <DeleteOutlined />,
          danger: true,
          label: t('driver.modal.toolbar.removeAll'),
          disabled: driverBatchOperationBusy || (!initialStatusLoading && removableRows.length === 0),
          onClick: () => { void removeAllDrivers(); },
        },
      ],
    },
  ];

  const mirrorSelectorNode = headerMirrorControl ?? (onChangeDownloadSource ? (
    <DownloadSourceSelect
      className="preview-settings-source-select"
      value={downloadSource || 'aliyun'}
      darkMode={darkMode}
      saving={downloadSourceSwitching}
      onChange={onChangeDownloadSource}
      size="small"
    />
  ) : null);

  return (
    <header className="driver-manager-a-header">
      <div className="driver-manager-a-header-left">
        <div className="driver-manager-a-brand">
          <h1 className="driver-manager-a-title" id="driver-manager-workbench-title">
            {t('driver_manager.title')}
          </h1>
        </div>
      </div>

      <div
        className="driver-manager-a-header-right"
        role="toolbar"
        aria-label={t('driver_manager.title')}
      >
        {mirrorSelectorNode ? (
          <div className="driver-manager-a-mirror-slot">
            {mirrorSelectorNode}
          </div>
        ) : null}

        <Tooltip title={networkTooltipTitle} placement="bottomRight">
          <Button
            className="driver-manager-a-icon-btn driver-manager-network-check-btn"
            aria-label={t('driver.modal.footer.networkCheck')}
            loading={networkChecking}
            onClick={() => checkNetworkStatus(true)}
            icon={(
              <span className="driver-manager-a-net-icon-wrap">
                <NetworkSignalGlyph />
                <span
                  className={`driver-manager-a-net-corner-dot driver-manager-net-dot-${networkDotTone}`}
                  aria-hidden="true"
                />
              </span>
            )}
          />
        </Tooltip>

        <Tooltip title={t('driver_manager.action.refresh_hint')} placement="bottomRight">
          <Button
            className="driver-manager-a-icon-btn"
            aria-label={t('driver.modal.footer.refresh')}
            icon={<ReloadOutlined />}
            loading={loading}
            onClick={() => refreshStatus(true)}
          />
        </Tooltip>

        <Dropdown
          menu={{ items: secondaryMenuItems }}
          trigger={['click']}
          placement="bottomRight"
        >
          <Button
            className="driver-manager-a-menu-btn"
            loading={batchDirectoryImporting || driverPackageExporting || driverPackageInspecting}
          >
            <span>{t('driver_manager.toolbar.offline_menu')}</span>
            <DownOutlined className="driver-manager-a-menu-caret" />
          </Button>
        </Dropdown>

        {hasReinstallTargets ? (
          <Button
            type="primary"
            className="driver-manager-a-primary-cta"
            icon={<DownloadOutlined />}
            disabled={driverBatchOperationBusy}
            loading={batchAction === 'reinstall-updates' || initialStatusLoading}
            onClick={() => { void reinstallNeededDrivers(); }}
          >
            {t('driver_manager.toolbar.reinstall_updates_count', { count: reinstallableRows.length })}
          </Button>
        ) : (
          <Button
            type="primary"
            className="driver-manager-a-primary-cta"
            icon={<DownloadOutlined />}
            disabled={driverBatchOperationBusy || (!initialStatusLoading && installableRows.length === 0)}
            loading={batchAction === 'install-all' || initialStatusLoading}
            onClick={() => { void installAllDrivers(); }}
          >
            {t('driver.modal.toolbar.installAll')}
          </Button>
        )}
      </div>
    </header>
  );
};
