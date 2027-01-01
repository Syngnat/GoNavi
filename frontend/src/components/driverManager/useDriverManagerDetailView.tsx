import { Button, Progress } from 'antd';
import { t } from '../../i18n';
import { isDriverDownloadActive } from './driverDownloadCancellation';
import { formatDriverCardStatusMessage } from './driverManagerMessages';
import { type DriverStatusRow, Paragraph, Text } from './driverManagerModel';
import { DriverIconBadge } from './DriverIconBadge';
import { isOptionalUpdateVisible } from './driverOptionalUpdate';
import { DriverPathField } from './DriverPathField';
import type { DriverManagerModalProps } from '../DriverManagerModal';
import type { DriverManagerBatchApi } from './useDriverManagerBatch';
import type { DriverManagerInstallApi } from './useDriverManagerInstall';
import type { DriverManagerProgressApi } from './useDriverManagerProgress';
import type { DriverManagerRemovalApi } from './useDriverManagerRemoval';
import type { DriverManagerRowControlsApi } from './useDriverManagerRowControls';
import type { DriverManagerRowsApi } from './useDriverManagerRows';
import type { DriverManagerStateApi } from './useDriverManagerState';

const TerminalGlyph = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <rect x="2" y="2.75" width="12" height="10.5" rx="2" stroke="currentColor" strokeWidth="1.4" />
    <path d="M5 6.5L7.25 8.25L5 10" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M8.75 10H11" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
  </svg>
);

const CheckCircleGlyph = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.4" />
    <path d="M5.5 8.1L7.15 9.75L10.6 6.25" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export interface UseDriverManagerDetailViewInput {
  selectedRow: DriverManagerRowsApi['selectedRow'];
  progressMap: DriverManagerStateApi['progressMap'];
  resolveDriverProgress: DriverManagerRemovalApi['resolveDriverProgress'];
  resolvePackageSizeText: DriverManagerRemovalApi['resolvePackageSizeText'];
  setSelectedDriverType: DriverManagerStateApi['setSelectedDriverType'];
  resolveDriverListTone: DriverManagerBatchApi['resolveDriverListTone'];
  embedded: Exclude<DriverManagerModalProps['embedded'], undefined>;
  optionalUpdateDismissedRevisions: DriverManagerStateApi['optionalUpdateDismissedRevisions'];
  resolveDriverStatusTag: DriverManagerRemovalApi['resolveDriverStatusTag'];
  cancelDriverDownload: DriverManagerProgressApi['cancelDriverDownload'];
  isDriverVersionSwitchPending: DriverManagerInstallApi['isDriverVersionSwitchPending'];
  requestInstallDriver: DriverManagerInstallApi['requestInstallDriver'];
  renderDriverActions: DriverManagerRowControlsApi['renderDriverActions'];
  renderEmbeddedSummaryActions?: DriverManagerRowControlsApi['renderEmbeddedSummaryActions'];
  dismissOptionalUpdate?: DriverManagerRowControlsApi['dismissOptionalUpdate'];
  renderVersionControl: DriverManagerRowControlsApi['renderVersionControl'];
  openDriverDirectory?: DriverManagerRemovalApi['openDriverDirectory'];
  operationLogMap: DriverManagerStateApi['operationLogMap'];
  onClearOperationLogs?: (driverType: string) => void;
}

const resolveRuntimeStatusSummary = (
  row: DriverStatusRow,
  optionalUpdateDismissedRevisions: string[],
  isDownloading: boolean,
  percent: number,
): { label: string; tone: 'ok' | 'warning' | 'idle' } => {
  if (row.builtIn) {
    return { label: t('driver.modal.card.builtInUsable'), tone: 'ok' };
  }
  if (isDownloading) {
    return { label: t('driver.modal.card.installing', { percent }), tone: 'ok' };
  }
  if (row.needsUpdate || isOptionalUpdateVisible(row, optionalUpdateDismissedRevisions)) {
    return { label: t('driver_manager.detail.status_needs_update'), tone: 'warning' };
  }
  if (row.connectable) {
    return { label: t('driver.modal.card.enabled'), tone: 'ok' };
  }
  if (row.packageInstalled) {
    return { label: t('driver.modal.card.installed'), tone: 'warning' };
  }
  return { label: t('driver.modal.card.notEnabled'), tone: 'idle' };
};

export const useDriverManagerDetailView = ({
  selectedRow,
  progressMap,
  resolveDriverProgress,
  resolvePackageSizeText,
  setSelectedDriverType,
  resolveDriverListTone,
  embedded,
  optionalUpdateDismissedRevisions,
  resolveDriverStatusTag,
  cancelDriverDownload,
  isDriverVersionSwitchPending,
  requestInstallDriver,
  renderDriverActions,
  renderEmbeddedSummaryActions,
  dismissOptionalUpdate,
  renderVersionControl,
  openDriverDirectory,
  operationLogMap,
  onClearOperationLogs,
}: UseDriverManagerDetailViewInput) => {
  const renderDriverListItem = (row: DriverStatusRow) => {
    const selected = selectedRow?.type === row.type;
    const progressState = progressMap[row.type];
    const isDownloading = isDriverDownloadActive(progressState);
    const tone = resolveDriverListTone(row);
    const metaText = row.builtIn
      ? t('driver.modal.card.noInstallNeeded')
      : isDownloading
        ? t('driver.modal.card.installing', { percent: resolveDriverProgress(row).percent })
        : [
          row.installedVersion || row.pinnedVersion,
          resolvePackageSizeText(row),
        ].filter((part) => String(part || '').trim() && part !== '-').join(' · ') || '-';
    return (
      <button
        key={row.type}
        type="button"
        className={`driver-manager-list-item${selected ? ' is-selected' : ''}`}
        onClick={() => setSelectedDriverType(row.type)}
        aria-current={selected ? 'true' : undefined}
      >
        {embedded ? (
          <DriverIconBadge type={row.type} name={row.name} size="sm" tone={tone} />
        ) : null}
        <span className="driver-manager-list-item-main">
          <span className="driver-manager-list-item-name">{row.name}</span>
          <span className="driver-manager-list-item-meta">{metaText}</span>
        </span>
        <span className={`driver-manager-net-dot driver-manager-net-dot-${tone}`} aria-hidden="true" />
      </button>
    );
  };

  const renderEmbeddedDriverDetail = (row: DriverStatusRow) => {
    const progressState = progressMap[row.type];
    const progress = resolveDriverProgress(row);
    const statusMessage = formatDriverCardStatusMessage(row, optionalUpdateDismissedRevisions);
    const affectedText = row.affectedConnections && row.affectedConnections > 0
      ? t('driver.modal.card.affectedConnections', { count: row.affectedConnections })
      : '';
    const isDownloading = isDriverDownloadActive(progressState);
    const isDownloadDone = progressState?.status === 'done';
    const isDownloadError = progressState?.status === 'error';
    const isDownloadCanceled = progressState?.status === 'canceled';
    const showOptionalDismiss = isOptionalUpdateVisible(row, optionalUpdateDismissedRevisions);
    const hasUpdateNotice = Boolean(row.needsUpdate || showOptionalDismiss);
    const tone = resolveDriverListTone(row);
    const runtimeStatus = resolveRuntimeStatusSummary(
      row,
      optionalUpdateDismissedRevisions,
      isDownloading,
      progress.percent,
    );
    const showReadyHint = (isDownloadDone || (row.connectable && !isDownloading))
      && !isDriverVersionSwitchPending(row);
    const hasPaths = !row.builtIn && Boolean(row.installDir || row.executablePath);

    return (
      <div key={row.type} className="driver-manager-detail-body">
        <div className="driver-manager-a-summary">
          <div className="driver-manager-a-summary-left">
            <DriverIconBadge type={row.type} name={row.name} size="lg" tone={tone} />
            <div className="driver-manager-a-summary-copy">
              <div className="driver-manager-title-row">
                <Text strong className="driver-manager-driver-name">{row.name}</Text>
                {resolveDriverStatusTag(row)}
              </div>
              {!row.builtIn || affectedText ? (
                <div className="driver-manager-meta-row">
                  {!row.builtIn ? (
                    <span>{t('driver.modal.card.packageSize', { size: resolvePackageSizeText(row) })}</span>
                  ) : null}
                  {!row.builtIn && affectedText ? (
                    <span className="driver-manager-a-meta-sep" aria-hidden="true">·</span>
                  ) : null}
                  {affectedText ? <span>{affectedText}</span> : null}
                </div>
              ) : null}
            </div>
          </div>
          {!isDownloading && renderEmbeddedSummaryActions ? renderEmbeddedSummaryActions(row) : null}
        </div>

        <div className="driver-manager-a-section">
          <div className="driver-manager-a-spec-grid">
            <div className="driver-manager-a-spec-col">
              <span className="driver-manager-a-field-label">{t('driver.modal.card.versionLabel')}</span>
              {isDownloading ? (
                <div className="driver-manager-control-block driver-manager-card-progress-active">
                  <div className="driver-manager-progress-header">
                    <Text type="secondary" className="driver-manager-control-label">
                      {t('driver_manager.progress.status.downloading')}
                    </Text>
                    <span className="driver-manager-progress-side">
                      <Text className="driver-manager-progress-value">{Math.round(progress.percent)}%</Text>
                      <Button
                        size="small"
                        type="text"
                        danger
                        onClick={() => { void cancelDriverDownload(row.type, row.name); }}
                      >
                        {t('common.action.cancel')}
                      </Button>
                    </span>
                  </div>
                  <Progress
                    className="driver-manager-progress driver-manager-progress-lg"
                    percent={progress.percent}
                    status="active"
                    showInfo={false}
                  />
                </div>
              ) : (
                <>
                  <div className="driver-manager-a-version-inline">
                    {renderVersionControl(row)}
                    {showReadyHint ? (
                      <span className="driver-manager-a-ready-hint">
                        <CheckCircleGlyph />
                        <span>{t('driver_manager.detail.status_ready')}</span>
                      </span>
                    ) : null}
                  </div>
                  {(isDownloadError || isDownloadCanceled) && progressState?.message ? (
                    <Paragraph
                      className="driver-manager-progress-error"
                      type={isDownloadError ? 'danger' : 'warning'}
                      role={isDownloadError ? 'alert' : 'status'}
                      ellipsis={{ rows: 2, expandable: true, symbol: t('driver.modal.card.expand') }}
                      style={{ marginBottom: 0 }}
                    >
                      {progressState.message}
                    </Paragraph>
                  ) : null}
                </>
              )}
            </div>

            <div className="driver-manager-a-spec-col">
              <span className="driver-manager-a-field-label">{t('driver_manager.detail.runtime_status')}</span>
              <div className="driver-manager-a-runtime-inline">
                <span className={`driver-manager-a-runtime-pill is-${runtimeStatus.tone}`}>
                  <span className="driver-manager-a-runtime-dot" aria-hidden="true" />
                  <span>{runtimeStatus.label}</span>
                </span>
                {showOptionalDismiss && dismissOptionalUpdate ? (
                  <Button
                    size="small"
                    type="text"
                    className="driver-manager-a-dismiss-btn"
                    onClick={() => dismissOptionalUpdate(row)}
                  >
                    {t('driver.modal.card.optionalUpdate.dismiss')}
                  </Button>
                ) : null}
              </div>
              {!hasUpdateNotice && statusMessage && (row.connectable || row.runtimeAvailable || row.packageInstalled || String(row.message || '').trim()) ? (
                <Paragraph
                  className="driver-manager-a-status-note"
                  type="secondary"
                  ellipsis={{ rows: 2, expandable: true, symbol: t('driver.modal.card.expand') }}
                >
                  {statusMessage}
                </Paragraph>
              ) : null}
            </div>
          </div>
        </div>

        {hasPaths ? (
          <div className="driver-manager-a-section">
            <h2 className="driver-manager-a-section-heading">
              {t('driver_manager.detail.files_section')}
            </h2>
            <div className="driver-manager-a-paths-grid">
              {row.installDir ? (
                <DriverPathField
                  label={t('driver_manager.detail.install_dir_label')}
                  path={row.installDir}
                  onOpenFolder={openDriverDirectory ? () => { void openDriverDirectory(); } : undefined}
                />
              ) : null}
              {row.executablePath ? (
                <DriverPathField
                  label={t('driver_manager.detail.executable_label')}
                  path={row.executablePath}
                />
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    );
  };

  const renderDriverDetail = (row: DriverStatusRow) => {
    if (embedded) {
      return renderEmbeddedDriverDetail(row);
    }

    const progressState = progressMap[row.type];
    const progress = resolveDriverProgress(row);
    const statusMessage = formatDriverCardStatusMessage(row, optionalUpdateDismissedRevisions);
    const affectedText = row.affectedConnections && row.affectedConnections > 0
      ? t('driver.modal.card.affectedConnections', { count: row.affectedConnections })
      : '';
    const isDownloading = isDriverDownloadActive(progressState);
    const isDownloadDone = progressState?.status === 'done';
    const isDownloadError = progressState?.status === 'error';
    const isDownloadCanceled = progressState?.status === 'canceled';

    return (
      <div key={row.type} className="driver-manager-detail-body">
        <div className="driver-manager-title-row">
          <Text strong className="driver-manager-driver-name">{row.name}</Text>
          {resolveDriverStatusTag(row)}
        </div>
        {!row.builtIn || affectedText ? (
          <div className="driver-manager-meta-row">
            {!row.builtIn ? (
              <Text type="secondary">{t('driver.modal.card.packageSize', { size: resolvePackageSizeText(row) })}</Text>
            ) : null}
            {affectedText ? <Text type="secondary">{affectedText}</Text> : null}
          </div>
        ) : null}
        {(row.needsUpdate || isOptionalUpdateVisible(row, optionalUpdateDismissedRevisions)) && statusMessage ? (
          <div className="driver-manager-update-note">
            <Paragraph
              className="driver-manager-note-text"
              ellipsis={{ rows: 3, expandable: true, symbol: t('driver.modal.card.expandReason') }}
            >
              {statusMessage}
            </Paragraph>
          </div>
        ) : statusMessage && (row.connectable || row.runtimeAvailable || row.packageInstalled || String(row.message || '').trim()) ? (
          <Paragraph
            className="driver-manager-muted-message"
            type="secondary"
            ellipsis={{ rows: 3, expandable: true, symbol: t('driver.modal.card.expand') }}
          >
            {statusMessage}
          </Paragraph>
        ) : null}

        <div className="driver-manager-detail-controls">
          {isDownloading ? (
            <div className="driver-manager-control-block driver-manager-card-progress-active">
              <div className="driver-manager-progress-header">
                <Text type="secondary" className="driver-manager-control-label">
                  {t('driver_manager.progress.status.downloading')}
                </Text>
                <span className="driver-manager-progress-side">
                  <Text className="driver-manager-progress-value">{Math.round(progress.percent)}%</Text>
                  <Button
                    size="small"
                    type="text"
                    danger
                    onClick={() => { void cancelDriverDownload(row.type, row.name); }}
                  >
                    {t('common.action.cancel')}
                  </Button>
                </span>
              </div>
              <Progress
                className="driver-manager-progress driver-manager-progress-lg"
                percent={progress.percent}
                status="active"
                showInfo={false}
              />
            </div>
          ) : isDownloadDone ? (
            <div className="driver-manager-control-block driver-manager-card-progress-done">
              <Text type="success" className="driver-manager-card-ready-text">✓ {t('driver.modal.card.ready')}</Text>
              {isDriverVersionSwitchPending(row) ? (
                <Button
                  size={embedded ? 'small' : undefined}
                  type="primary"
                  onClick={() => requestInstallDriver(row)}
                >
                  {t('driver_manager.action.switch_version')}
                </Button>
              ) : null}
              {renderDriverActions(row)}
            </div>
          ) : (
            <>
              {!row.builtIn ? (
                <div className="driver-manager-control-block driver-manager-version-block">
                  <Text type="secondary" className="driver-manager-control-label">{t('driver.modal.card.versionLabel')}</Text>
                  {renderVersionControl(row)}
                </div>
              ) : null}
              {(isDownloadError || isDownloadCanceled) && progressState?.message ? (
                <Paragraph
                  className="driver-manager-progress-error"
                  type={isDownloadError ? 'danger' : 'warning'}
                  role={isDownloadError ? 'alert' : 'status'}
                  ellipsis={{ rows: 2, expandable: true, symbol: t('driver.modal.card.expand') }}
                  style={{ marginBottom: 0 }}
                >
                  {progressState.message}
                </Paragraph>
              ) : null}
              {renderDriverActions(row)}
            </>
          )}
        </div>

        {!row.builtIn && row.installDir ? (
          <Paragraph
            className="driver-manager-muted-message driver-manager-detail-path"
            type="secondary"
            copyable={{ text: row.installDir }}
          >
            {t('driver_manager.log_modal.install_dir', { path: row.installDir })}
          </Paragraph>
        ) : null}
        {!row.builtIn && row.executablePath ? (
          <Paragraph
            className="driver-manager-muted-message driver-manager-detail-path"
            type="secondary"
            copyable={{ text: row.executablePath }}
          >
            {t('driver_manager.log_modal.executable_path', { path: row.executablePath })}
          </Paragraph>
        ) : null}
      </div>
    );
  };

  const renderDriverLogSection = (row: DriverStatusRow) => {
    const selectedLogEntries = operationLogMap[row.type] || [];
    if (embedded) {
      return (
        <div className="driver-manager-log-section">
          <div className="driver-manager-a-log-header">
            <span className="driver-manager-a-log-title">
              <TerminalGlyph />
              <span>{t('driver_manager.detail.logs_title')}</span>
            </span>
            {onClearOperationLogs ? (
              <button
                type="button"
                className="driver-manager-a-log-clear-btn"
                disabled={selectedLogEntries.length === 0}
                onClick={() => onClearOperationLogs(row.type)}
              >
                {t('driver_manager.detail.clear_logs')}
              </button>
            ) : null}
          </div>
          <div className="driver-manager-a-log-body">
            {selectedLogEntries.length > 0 ? (
              <div className="driver-manager-log-list">
                {selectedLogEntries.map((entry, index) => {
                  const rawText = String(entry.text || '');
                  const isError = rawText.startsWith('[ERROR]');
                  const signatureStatus = entry.signature.startsWith('driver-progress:')
                    ? entry.signature.split(':')[1]
                    : '';
                  const tone = isError || signatureStatus === 'ERROR'
                    ? 'error'
                    : signatureStatus === 'DONE' ? 'done' : '';
                  const displayText = rawText.replace(/^\[[A-Z]+\]\s*/, '');
                  return (
                    <div
                      key={`${entry.signature}:${index}`}
                      className={`driver-manager-log-line${tone ? ` is-${tone}` : ''}`}
                    >
                      <span className="driver-manager-log-time">{entry.time}</span>
                      <span className="driver-manager-log-text">{displayText}</span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <Text type="secondary" className="driver-manager-log-empty">
                {t('driver_manager.log_modal.empty')}
              </Text>
            )}
          </div>
        </div>
      );
    }

    return (
      <div className="driver-manager-log-section">
        <Text type="secondary" className="driver-manager-control-label">
          {t('driver_manager.action.logs')}
        </Text>
        {selectedLogEntries.length > 0 ? (
          <div className="driver-manager-log-list">
            {selectedLogEntries.map((entry, index) => {
              const rawText = String(entry.text || '');
              const isError = rawText.startsWith('[ERROR]');
              const signatureStatus = entry.signature.startsWith('driver-progress:')
                ? entry.signature.split(':')[1]
                : '';
              const tone = isError || signatureStatus === 'ERROR'
                ? 'error'
                : signatureStatus === 'DONE' ? 'done' : '';
              const displayText = rawText.replace(/^\[[A-Z]+\]\s*/, '');
              return (
                <div
                  key={`${entry.signature}:${index}`}
                  className={`driver-manager-log-line${tone ? ` is-${tone}` : ''}`}
                >
                  <span className="driver-manager-log-time">{entry.time}</span>
                  <span className="driver-manager-log-text">{displayText}</span>
                </div>
              );
            })}
          </div>
        ) : (
          <Text type="secondary" className="driver-manager-log-empty">
            {t('driver_manager.log_modal.empty')}
          </Text>
        )}
      </div>
    );
  };

  return { renderDriverListItem, renderDriverDetail, renderDriverLogSection };
};

export type DriverManagerDetailViewApi = ReturnType<typeof useDriverManagerDetailView>;
