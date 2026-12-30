import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from 'antd';
import { WarningOutlined } from '@ant-design/icons';

import { getCurrentLanguage, t as translate, type I18nParams } from '../i18n';
import type { ConnectionSidebarLayout } from '../types';
import CloudBackupCategorySelector, {
  getCloudBackupCategoryCountLabel,
} from './CloudBackupCategorySelector';
import { summarizeCloudBackupRestoreSelection } from './cloudBackup/cloudBackupRestoreSummary';
import { formatSyncTimestamp } from './cloudBackup/cloudBackupTypes';
import Modal from './common/ResizableDraggableModal';
import {
  GnClockIcon,
  GnCloudIcon,
  GnConfigFileIcon,
  GnDatabaseIcon,
  GnImportIcon,
  GnRefreshIcon,
} from './icons/gnIcons';
import { RedisOverflowTooltip } from './redisViewer/RedisInspectorControls';

export type CloudBackupRestoreConnectionSummary = {
  id: string;
  name: string;
  type?: string;
  iconType?: string;
  iconColor?: string;
  host?: string;
};

export type CloudBackupRestoreCategory = {
  id: string;
  itemCount: number;
  files?: string[];
  connections?: CloudBackupRestoreConnectionSummary[];
  restartRequired?: boolean;
};

export type CloudBackupRestorePreview = {
  createdAt: string;
  connectionCount: number;
  fileCount: number;
  files: string[];
  restartRequired?: boolean;
  categories: CloudBackupRestoreCategory[];
  connectionSidebarLayout?: ConnectionSidebarLayout | null;
  confirmationToken?: string;
};

export type CloudBackupRestoreResult = Omit<CloudBackupRestorePreview, 'confirmationToken'>;

type CloudBackupRestoreBindings = {
  CloudBackupPreviewRestore?: () => Promise<CloudBackupRestorePreview>;
  CloudBackupRestore?: (request: { confirmationToken: string; categories: string[] }) => Promise<CloudBackupRestoreResult>;
};

type Translate = (key: string, params?: I18nParams) => string;

type ShowCloudBackupRestoreDialogOptions = {
  bindings?: CloudBackupRestoreBindings | null;
  preview?: CloudBackupRestorePreview | null;
  providerLabel?: string;
  remoteObjectName?: string;
  t?: Translate;
};

export type CloudBackupRestoreDialogOutcome = {
  cancelled: boolean;
  result?: CloudBackupRestoreResult;
};

export type CloudBackupRestoreModalProps = {
  open: boolean;
  preview: CloudBackupRestorePreview | null;
  providerLabel?: string;
  remoteObjectName?: string;
  restoring?: boolean;
  error?: string;
  t?: Translate;
  onConfirm: (categories: string[]) => void | Promise<void>;
  onCancel: () => void;
};

const getBindings = (): CloudBackupRestoreBindings | null => {
  if (typeof window === 'undefined') return null;
  const goWindow = window as unknown as {
    go?: { app?: { App?: CloudBackupRestoreBindings } };
  };
  return goWindow.go?.app?.App || null;
};

const fallback = (t: Translate, key: string, value: string, params?: I18nParams): string => {
  const translated = t(key, params);
  return translated === key ? value : translated;
};

const defaultTranslate: Translate = (key, params) => translate(key, params, getCurrentLanguage());

type RestoreSummaryBarProps = {
  preview: CloudBackupRestorePreview;
  providerLabel: string;
  remoteObjectName?: string;
  t: Translate;
};

const RestoreSummaryBar: React.FC<RestoreSummaryBarProps> = ({
  preview,
  providerLabel,
  remoteObjectName,
  t,
}) => {
  const backupTime = formatSyncTimestamp(preview.createdAt);
  const connectionCountLabel = getCloudBackupCategoryCountLabel(t, {
    id: 'connections',
    itemCount: preview.connectionCount,
  });
  const fileCountLabel = getCloudBackupCategoryCountLabel(t, {
    id: 'saved_queries',
    itemCount: preview.fileCount,
  });
  const trimmedObject = String(remoteObjectName || '').trim();

  return (
    <div className="gn-v2-cb-restore-summary-bar">
      <div className="gn-v2-cb-restore-summary-item is-source">
        <span className="gn-v2-cb-restore-summary-icon" aria-hidden="true">
          <GnCloudIcon />
        </span>
        <div className="gn-v2-cb-restore-summary-copy">
          <span className="gn-v2-cb-restore-summary-label">
            {fallback(t, 'app.cloud_backup.restore.source_label', 'Cloud source')}
          </span>
          <span className="gn-v2-cb-restore-summary-value">
            <span className="gn-v2-cb-restore-provider-pill">{providerLabel}</span>
            {trimmedObject ? (
              <RedisOverflowTooltip text={trimmedObject} monospace>
                <span className="gn-v2-cb-restore-object-name is-mono">{trimmedObject}</span>
              </RedisOverflowTooltip>
            ) : null}
          </span>
        </div>
      </div>

      <div className="gn-v2-cb-restore-summary-divider" aria-hidden="true" />

      <div className="gn-v2-cb-restore-summary-item">
        <span className="gn-v2-cb-restore-summary-icon" aria-hidden="true">
          <GnClockIcon />
        </span>
        <div className="gn-v2-cb-restore-summary-copy">
          <span className="gn-v2-cb-restore-summary-label">
            {fallback(t, 'app.cloud_backup.restore.time_label', 'Snapshot time')}
          </span>
          <RedisOverflowTooltip text={backupTime} monospace>
            <span className="gn-v2-cb-restore-summary-value is-mono">
              {backupTime || '—'}
            </span>
          </RedisOverflowTooltip>
        </div>
      </div>

      <div className="gn-v2-cb-restore-summary-metrics is-mono">
        <span className="gn-v2-cb-restore-metric-chip">
          <GnDatabaseIcon aria-hidden="true" />
          <span>{connectionCountLabel}</span>
        </span>
        <span className="gn-v2-cb-restore-metric-chip">
          <GnConfigFileIcon aria-hidden="true" />
          <span>{fileCountLabel}</span>
        </span>
      </div>
    </div>
  );
};

type RestoreFooterProps = {
  categories: CloudBackupRestoreCategory[];
  selection: string[];
  restoring: boolean;
  t: Translate;
  onCancel: () => void;
  onConfirm: () => void;
};

const RestoreFooterBar: React.FC<RestoreFooterProps> = ({
  categories,
  selection,
  restoring,
  t,
  onCancel,
  onConfirm,
}) => {
  const summary = useMemo(
    () => summarizeCloudBackupRestoreSelection(categories, selection),
    [categories, selection],
  );
  const canConfirm = categories.length > 0 && summary.selectedCount > 0;

  return (
    <div className="gn-v2-cb-restore-footer">
      <div className="gn-v2-cb-restore-footer-summary" aria-live="polite">
        {categories.length === 0 ? (
          <span className="gn-v2-cb-restore-footer-muted">
            {fallback(t, 'app.cloud_backup.preview.empty', 'This backup does not contain restorable content.')}
          </span>
        ) : summary.selectedCount === 0 ? (
          <span className="gn-v2-cb-restore-footer-error">
            {fallback(t, 'app.cloud_backup.restore.selection_required', 'Select at least one category to restore.')}
          </span>
        ) : (
          <>
            <span className="gn-v2-cb-restore-footer-text">
              {fallback(
                t,
                'app.cloud_backup.restore.footer_summary',
                `Selected ${summary.selectedCount}/${summary.totalCount} categories (${summary.mergeCategoryCount} merge · ${summary.replaceCategoryCount} replace)`,
                {
                  selected: summary.selectedCount,
                  total: summary.totalCount,
                  merge: summary.mergeCategoryCount,
                  replace: summary.replaceCategoryCount,
                },
              )}
            </span>
            {summary.restartRequired ? (
              <span className="gn-v2-cb-restore-badge is-restart">
                <GnRefreshIcon aria-hidden="true" />
                <span>{fallback(t, 'app.cloud_backup.restore.footer_restart', 'Restart required after restore')}</span>
              </span>
            ) : (
              <span className="gn-v2-cb-restore-badge is-instant">
                {fallback(t, 'app.cloud_backup.restore.footer_instant', 'Applies immediately')}
              </span>
            )}
          </>
        )}
      </div>

      <div className="gn-v2-cb-restore-footer-actions">
        <Button disabled={restoring} onClick={onCancel}>
          {fallback(t, 'common.cancel', 'Cancel')}
        </Button>
        <Button
          type="primary"
          danger
          icon={<GnImportIcon />}
          loading={restoring}
          disabled={!canConfirm}
          onClick={onConfirm}
        >
          {fallback(t, 'app.cloud_backup.restore.confirm', 'Restore from cloud')}
        </Button>
      </div>
    </div>
  );
};

export const CloudBackupRestoreModal: React.FC<CloudBackupRestoreModalProps> = ({
  open,
  preview,
  providerLabel,
  remoteObjectName,
  restoring = false,
  error = '',
  t = defaultTranslate,
  onConfirm,
  onCancel,
}) => {
  const categories = useMemo(
    () => (Array.isArray(preview?.categories) ? preview.categories : []),
    [preview?.categories],
  );
  const categorySignature = categories.map((category) => category.id).join(',');
  const resetKey = open ? `${preview?.confirmationToken || ''}|${categorySignature}` : '';
  const lastResetKeyRef = useRef<string>(resetKey);
  const [selection, setSelection] = useState<string[]>(() => categories.map((category) => category.id));

  useEffect(() => {
    if (!open) {
      lastResetKeyRef.current = '';
      return;
    }
    if (lastResetKeyRef.current !== resetKey) {
      lastResetKeyRef.current = resetKey;
      setSelection(categories.map((category) => category.id));
    }
  }, [open, resetKey, categories]);

  const resolvedProvider = providerLabel || fallback(t, 'app.cloud_backup.provider.webdav', 'WebDAV');

  return (
    <Modal
      open={open && Boolean(preview)}
      centered
      width={760}
      minResizableWidth={540}
      minResizableHeight={340}
      destroyOnHidden
      maskClosable={!restoring}
      keyboard={!restoring}
      closable={!restoring}
      className="gn-v2-cb-restore-modal"
      title={(
        <span className="gn-v2-cb-restore-modal-title">
          <span className="gn-v2-cb-restore-modal-title-icon" aria-hidden="true">
            <GnImportIcon />
          </span>
          <span>{fallback(t, 'app.cloud_backup.restore.title', 'Restore from cloud backup')}</span>
        </span>
      )}
      onCancel={() => {
        if (!restoring) onCancel();
      }}
      footer={preview ? (
        <RestoreFooterBar
          categories={categories}
          selection={selection}
          restoring={restoring}
          t={t}
          onCancel={onCancel}
          onConfirm={() => void onConfirm(selection)}
        />
      ) : null}
    >
      {preview ? (
        <div className="gn-v2-cb-restore-body">
          <RestoreSummaryBar
            preview={preview}
            providerLabel={resolvedProvider}
            remoteObjectName={remoteObjectName}
            t={t}
          />

          {categories.length === 0 ? (
            <div className="gn-v2-cb-restore-empty">
              {fallback(t, 'app.cloud_backup.preview.empty', 'This backup does not contain restorable content.')}
            </div>
          ) : (
            <CloudBackupCategorySelector
              categories={categories}
              selected={selection}
              title={fallback(t, 'app.cloud_backup.restore.choose', 'Choose what to restore')}
              t={t}
              disabled={restoring}
              showCounts
              showRestoreBadges
              staggerEntrance
              variant="bento"
              onChange={setSelection}
            />
          )}

          {error ? (
            <div className="gn-v2-cb-diag-banner is-error" role="alert">
              <span className="gn-v2-cb-diag-icon" aria-hidden="true">
                <WarningOutlined />
              </span>
              <div className="gn-v2-cb-diag-copy">
                <div className="gn-v2-cb-diag-detail is-mono">{error}</div>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </Modal>
  );
};

type ImperativeRestoreDialogContentProps = {
  preview: CloudBackupRestorePreview;
  providerLabel: string;
  remoteObjectName?: string;
  t: Translate;
  onConfirm: (categories: string[]) => Promise<void>;
  onCancel: () => void;
};

const ImperativeRestoreDialogContent: React.FC<ImperativeRestoreDialogContentProps> = ({
  preview,
  providerLabel,
  remoteObjectName,
  t,
  onConfirm,
  onCancel,
}) => {
  const categories = useMemo(
    () => (Array.isArray(preview.categories) ? preview.categories : []),
    [preview.categories],
  );
  const [selection, setSelection] = useState<string[]>(() => categories.map((category) => category.id));
  const [restoring, setRestoring] = useState(false);

  const handleConfirm = async () => {
    if (selection.length === 0 || restoring) return;
    setRestoring(true);
    try {
      await onConfirm(selection);
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="gn-v2-cb-restore-imperative">
      <div className="gn-v2-cb-restore-imperative-header ant-modal-confirm-title">
        <span className="gn-v2-cb-restore-modal-title">
          <span className="gn-v2-cb-restore-modal-title-icon" aria-hidden="true">
            <GnImportIcon />
          </span>
          <span>{fallback(t, 'app.cloud_backup.restore.title', 'Restore from cloud backup')}</span>
        </span>
      </div>

      <div className="gn-v2-cb-restore-body">
        <RestoreSummaryBar
          preview={preview}
          providerLabel={providerLabel}
          remoteObjectName={remoteObjectName}
          t={t}
        />

        {categories.length === 0 ? (
          <div className="gn-v2-cb-restore-empty">
            {fallback(t, 'app.cloud_backup.preview.empty', 'This backup does not contain restorable content.')}
          </div>
        ) : (
          <CloudBackupCategorySelector
            categories={categories}
            selected={selection}
            title={fallback(t, 'app.cloud_backup.restore.choose', 'Choose what to restore')}
            t={t}
            disabled={restoring}
            showCounts
            showRestoreBadges
            staggerEntrance
            variant="bento"
            onChange={setSelection}
          />
        )}
      </div>

      <div className="gn-v2-cb-restore-imperative-footer">
        <RestoreFooterBar
          categories={categories}
          selection={selection}
          restoring={restoring}
          t={t}
          onCancel={onCancel}
          onConfirm={() => void handleConfirm()}
        />
      </div>
    </div>
  );
};

export async function showCloudBackupRestoreDialog({
  bindings = getBindings(),
  preview: providedPreview,
  providerLabel,
  remoteObjectName,
  t = defaultTranslate,
}: ShowCloudBackupRestoreDialogOptions = {}): Promise<CloudBackupRestoreDialogOutcome> {
  if (!bindings?.CloudBackupPreviewRestore || !bindings.CloudBackupRestore) {
    throw new Error(fallback(t, 'app.cloud_backup.unavailable', 'Cloud backup is unavailable in this runtime.'));
  }
  const preview = providedPreview || await bindings.CloudBackupPreviewRestore();
  const confirmationToken = String(preview.confirmationToken || '').trim();
  if (!confirmationToken) {
    throw new Error(fallback(t, 'app.cloud_backup.restore.preview_expired', 'The restore preview is no longer valid. Check the remote backup again.'));
  }
  const resolvedProvider = providerLabel || fallback(t, 'app.cloud_backup.provider.webdav', 'WebDAV');

  return new Promise<CloudBackupRestoreDialogOutcome>((resolve, reject) => {
    let settled = false;
    let isRestoring = false;
    let modalRef: ReturnType<typeof Modal.confirm> | null = null;

    const finish = (outcome: CloudBackupRestoreDialogOutcome) => {
      if (settled) return;
      settled = true;
      modalRef?.destroy();
      resolve(outcome);
    };

    const handleCancelAttempt = () => {
      if (isRestoring) return;
      finish({ cancelled: true });
    };

    modalRef = Modal.confirm({
      icon: null,
      title: null,
      footer: null,
      closable: true,
      keyboard: true,
      maskClosable: false,
      centered: true,
      width: 760,
      className: 'gn-v2-cb-restore-modal is-imperative',
      content: (
        <ImperativeRestoreDialogContent
          preview={preview}
          providerLabel={resolvedProvider}
          remoteObjectName={remoteObjectName}
          t={t}
          onCancel={handleCancelAttempt}
          onConfirm={async (selection) => {
            if (isRestoring) return;
            isRestoring = true;
            modalRef?.update({ closable: false, keyboard: false, maskClosable: false });
            try {
              const result = await bindings.CloudBackupRestore!({ confirmationToken, categories: selection });
              finish({ cancelled: false, result });
            } catch (error) {
              isRestoring = false;
              if (!settled) {
                settled = true;
                reject(error);
              }
              modalRef?.destroy();
            }
          }}
        />
      ),
      onCancel: handleCancelAttempt,
    });
  });
}
