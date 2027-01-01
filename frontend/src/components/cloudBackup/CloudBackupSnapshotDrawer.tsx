import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Spin, Tooltip, message } from 'antd';
import CloudBackupRemotePreview from '../CloudBackupRemotePreview';
import type { CloudBackupRestorePreview } from '../CloudBackupRestoreDialog';
import MonacoEditor from '../MonacoEditor';
import {
  GnCloseIcon,
  GnCloudIcon,
  GnCopyIcon,
  GnHistoryIcon,
  GnImportIcon,
  GnRefreshIcon,
} from '../icons/gnIcons';
import {
  fallbackText,
  formatSyncTimestamp,
  type CloudBackupConfig,
  type CloudBackupPreviewItemResult,
  type CloudBackupTranslate,
} from './cloudBackupTypes';
import type { CloudBackupActiveAction } from './useCloudBackupController';

interface CloudBackupSnapshotDrawerProps {
  config: CloudBackupConfig;
  preview: CloudBackupRestorePreview | null;
  selectedItem: CloudBackupPreviewItemResult | null;
  loadingItemKey: string | null;
  itemError: string;
  providerLabel: string;
  activeAction: CloudBackupActiveAction;
  autoLoadingPreview?: boolean;
  remoteOperationsDisabled: boolean;
  hasUnsavedChanges: boolean;
  t: CloudBackupTranslate;
  onRefresh: () => void;
  onSelectItem: (category: string, itemKey: string) => void;
  onClearSelectedItem: () => void;
  onRestore: () => void;
}

const resolvePreviewLanguage = (format?: string): string => {
  switch (String(format || '').toLowerCase()) {
    case 'sql':
      return 'sql';
    case 'json':
      return 'json';
    default:
      return 'plaintext';
  }
};

const PREVIEW_MONACO_OPTIONS = {
  readOnly: true,
  domReadOnly: true,
  minimap: { enabled: false },
  scrollBeyondLastLine: false,
  wordWrap: 'on' as const,
  lineNumbers: 'on' as const,
  lineNumbersMinChars: 3,
  glyphMargin: false,
  folding: true,
  renderLineHighlight: 'none' as const,
  overviewRulerLanes: 0,
  hideCursorInOverviewRuler: true,
  overviewRulerBorder: false,
  automaticLayout: true,
  padding: { top: 8, bottom: 8 },
  scrollbar: {
    verticalScrollbarSize: 6,
    horizontalScrollbarSize: 6,
  },
};

const DEFAULT_PREVIEW_HEIGHT = 250;
const MIN_PREVIEW_HEIGHT = 140;

export const CloudBackupSnapshotDrawer: React.FC<CloudBackupSnapshotDrawerProps> = ({
  config,
  preview,
  selectedItem,
  loadingItemKey,
  itemError,
  providerLabel,
  activeAction,
  autoLoadingPreview = false,
  remoteOperationsDisabled,
  hasUnsavedChanges,
  t,
  onRefresh,
  onSelectItem,
  onClearSelectedItem,
  onRestore,
}) => {
  const asideRef = useRef<HTMLElement | null>(null);
  const previewRef = useRef<HTMLElement | null>(null);
  const dragCleanupRef = useRef<((skipStateUpdate?: boolean) => void) | null>(null);
  const [previewHeight, setPreviewHeight] = useState(DEFAULT_PREVIEW_HEIGHT);
  const [resizingPreview, setResizingPreview] = useState(false);
  const hasItemPreview = Boolean(selectedItem || loadingItemKey || itemError);

  useEffect(() => () => {
    dragCleanupRef.current?.(true);
  }, []);

  useEffect(() => {
    if (!hasItemPreview) {
      dragCleanupRef.current?.(false);
    }
  }, [hasItemPreview]);

  const handleResizePointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    dragCleanupRef.current?.(false);
    const startY = event.clientY;
    const startHeight = previewRef.current?.getBoundingClientRect().height || previewHeight;
    const asideHeight = asideRef.current?.getBoundingClientRect().height || 640;
    const maxHeight = Math.max(240, Math.round(asideHeight * 0.72));
    const canRaf = typeof window.requestAnimationFrame === 'function';
    let latestHeight = startHeight;
    let appliedHeight = startHeight;
    let rafId: number | null = null;
    let active = true;

    const applyPreviewHeight = (height: number) => {
      appliedHeight = height;
      if (previewRef.current) {
        previewRef.current.style.setProperty('--gn-cb-preview-height', `${height}px`);
      }
    };

    const setResizingHostAttr = (isActive: boolean) => {
      const host = asideRef.current;
      if (!host) return;
      if (isActive) {
        host.setAttribute('data-cb-preview-resizing', 'true');
      } else {
        host.removeAttribute('data-cb-preview-resizing');
      }
    };

    const cancelPendingFrame = () => {
      if (rafId !== null && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(rafId);
      }
      rafId = null;
    };

    setResizingHostAttr(true);
    setResizingPreview(true);

    const onPointerMove = (moveEvent: PointerEvent) => {
      if (!active) return;
      const deltaY = startY - moveEvent.clientY;
      latestHeight = Math.min(maxHeight, Math.max(MIN_PREVIEW_HEIGHT, Math.round(startHeight + deltaY)));
      if (!canRaf) {
        applyPreviewHeight(latestHeight);
        return;
      }
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        if (!active) return;
        applyPreviewHeight(latestHeight);
      });
    };

    const teardown = (commit: boolean, skipStateUpdate = false) => {
      if (!active) return;
      active = false;
      cancelPendingFrame();
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', finishDrag);
      window.removeEventListener('pointercancel', finishDrag);
      window.removeEventListener('blur', finishDrag);
      if (dragCleanupRef.current === abortDrag) {
        dragCleanupRef.current = null;
      }
      setResizingHostAttr(false);
      if (commit && latestHeight !== appliedHeight) {
        applyPreviewHeight(latestHeight);
      }
      if (!skipStateUpdate) {
        if (commit) {
          setPreviewHeight(latestHeight);
        }
        setResizingPreview(false);
      }
    };

    const abortDrag = (skipStateUpdate = false) => teardown(false, skipStateUpdate);
    const finishDrag = () => teardown(true, false);

    dragCleanupRef.current = abortDrag;
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', finishDrag);
    window.addEventListener('blur', finishDrag);
  }, [previewHeight]);

  const handleResetPreviewHeight = useCallback(() => {
    setPreviewHeight(DEFAULT_PREVIEW_HEIGHT);
    if (previewRef.current) {
      previewRef.current.style.setProperty('--gn-cb-preview-height', `${DEFAULT_PREVIEW_HEIGHT}px`);
    }
  }, []);
  const isChecking = autoLoadingPreview
    || activeAction === 'check-hero'
    || activeAction === 'check-card'
    || activeAction === 'check-drawer';
  const isS3 = config.provider === 's3';
  const remoteUpdatedAt = isS3 ? config.s3RemoteUpdatedAt : config.webdavRemoteUpdatedAt;
  const activeItemKey = selectedItem ? `${selectedItem.category}:${selectedItem.itemKey}` : null;

  const handleCopyContent = async () => {
    if (!selectedItem?.content || typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(selectedItem.content);
      message.success(fallbackText(t, 'common.copied', 'Copied'));
    } catch {
      // Ignore clipboard failure in restricted contexts.
    }
  };

  return (
    <aside
      ref={asideRef}
      className="gn-v2-cb-inspector-pane"
      data-cb-preview-resizing={resizingPreview ? 'true' : undefined}
      aria-label={fallbackText(t, 'app.cloud_backup.preview.title', 'Remote backup contents')}
    >
      <header className="gn-v2-cb-inspector-header">
        <div className="gn-v2-cb-card-heading">
          <span className="gn-v2-cb-card-icon" aria-hidden="true">
            <GnHistoryIcon />
          </span>
          <h3 className="gn-v2-cb-card-title">
            {fallbackText(t, 'app.cloud_backup.preview.title', 'Remote backup contents')}
          </h3>
          <span className="gn-v2-cb-pill is-neutral is-mono">{providerLabel}</span>
        </div>

        <div className="gn-v2-cb-inspector-actions">
          <Button
            size="small"
            type="text"
            icon={<GnRefreshIcon />}
            title={fallbackText(t, 'app.cloud_backup.action.check', 'Check remote')}
            aria-label={fallbackText(t, 'app.cloud_backup.action.check', 'Check remote')}
            loading={activeAction === 'check-drawer'}
            disabled={remoteOperationsDisabled || (activeAction !== 'idle' && activeAction !== 'check-drawer')}
            onClick={onRefresh}
          />
        </div>
      </header>

      <div className="gn-v2-cb-inspector-body">
        {isChecking && !preview ? (
          <div className="gn-v2-cb-inspector-state">
            <Spin />
            <span className="gn-v2-cb-snapshot-empty-meta">
              {fallbackText(t, 'app.cloud_backup.snapshot.loading', 'Fetching and decrypting remote backup contents...')}
            </span>
          </div>
        ) : preview ? (
          <CloudBackupRemotePreview
            preview={preview}
            providerLabel={providerLabel}
            t={t}
            embedded
            activeItemKey={activeItemKey}
            loadingItemKey={loadingItemKey}
            onSelectItem={onSelectItem}
          />
        ) : (
          <div className="gn-v2-cb-inspector-state">
            <span className="gn-v2-cb-snapshot-empty-icon" aria-hidden="true">
              <GnCloudIcon />
            </span>
            <div className="gn-v2-cb-snapshot-empty-title">
              {fallbackText(t, 'app.cloud_backup.snapshot.empty_title', 'No remote snapshot inspected yet')}
            </div>
            {remoteUpdatedAt ? (
              <div className="gn-v2-cb-snapshot-empty-meta is-mono">
                {formatSyncTimestamp(remoteUpdatedAt)}
              </div>
            ) : null}
            {hasUnsavedChanges ? (
              <div className="gn-v2-cb-snapshot-unsaved-tip">
                {fallbackText(
                  t,
                  'app.cloud_backup.snapshot.save_first',
                  'Save your changes before checking or restoring the remote backup.',
                )}
              </div>
            ) : null}
          </div>
        )}
      </div>

      {(selectedItem || loadingItemKey || itemError) ? (
        <section
          ref={previewRef}
          className="gn-v2-cb-item-preview"
          style={{ '--gn-cb-preview-height': `${previewHeight}px` } as React.CSSProperties}
          aria-label={selectedItem?.title || 'Item preview'}
          data-gonavi-editor-find-scope="true"
        >
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label={fallbackText(t, 'app.cloud_backup.preview.title', 'Remote backup contents')}
            className="gn-v2-cb-item-preview-resizer"
            onPointerDown={handleResizePointerDown}
            onDoubleClick={handleResetPreviewHeight}
          >
            <span className="gn-v2-cb-item-preview-resizer-grip" aria-hidden="true" />
          </div>
          <header className="gn-v2-cb-item-preview-header">
            <div className="gn-v2-cb-item-preview-title-wrap">
              <span className="gn-v2-cb-item-preview-title is-mono">
                {selectedItem?.title || (
                  loadingItemKey
                    ? fallbackText(t, 'app.cloud_backup.preview.item_loading', 'Loading preview...')
                    : fallbackText(t, 'app.cloud_backup.preview.title', 'Remote backup contents')
                )}
              </span>
              {selectedItem?.redacted ? (
                <span className="gn-v2-cb-pill is-neutral">
                  {fallbackText(t, 'app.cloud_backup.preview.item_redacted', 'Secrets redacted')}
                </span>
              ) : null}
              {selectedItem?.truncated ? (
                <span className="gn-v2-cb-pill is-warn">
                  {fallbackText(t, 'app.cloud_backup.preview.item_truncated', 'Truncated')}
                </span>
              ) : null}
            </div>
            <div className="gn-v2-cb-inspector-actions">
              {selectedItem?.content ? (
                <Button
                  size="small"
                  type="text"
                  icon={<GnCopyIcon />}
                  aria-label={fallbackText(t, 'common.copy', 'Copy')}
                  onClick={() => void handleCopyContent()}
                />
              ) : null}
              <Button
                size="small"
                type="text"
                icon={<GnCloseIcon />}
                aria-label={fallbackText(t, 'common.close', 'Close')}
                onClick={onClearSelectedItem}
              />
            </div>
          </header>
          <div className={`gn-v2-cb-item-preview-body${!loadingItemKey && !itemError && selectedItem ? ' is-editor' : ''}`}>
            {loadingItemKey ? (
              <div className="gn-v2-cb-item-preview-loading"><Spin size="small" /></div>
            ) : itemError ? (
              <div className="gn-v2-cb-item-preview-error">{itemError}</div>
            ) : selectedItem ? (
              <MonacoEditor
                height="100%"
                gonaviTypography={selectedItem.format === 'sql' ? 'sql' : 'code'}
                language={resolvePreviewLanguage(selectedItem.format)}
                value={selectedItem.content}
                options={PREVIEW_MONACO_OPTIONS}
                loading={<div className="gn-v2-cb-item-preview-loading"><Spin size="small" /></div>}
              />
            ) : null}
          </div>
        </section>
      ) : null}

      <footer className="gn-v2-cb-inspector-footer">
        <span className="gn-v2-cb-danger-caption">
          {fallbackText(
            t,
            'app.cloud_backup.restore.footer_warning',
            'Applies the cloud snapshot: merges connections & queries by ID (cloud overwrites matching IDs) and replaces other selected settings.',
          )}
        </span>
        <Tooltip
          title={fallbackText(
            t,
            'app.cloud_backup.action.restore_tooltip',
            'Choose categories to restore from the cloud snapshot (cloud overwrites matching IDs for connections/queries and replaces other selected settings).',
          )}
          mouseEnterDelay={0.25}
        >
          <Button
            danger
            icon={<GnImportIcon />}
            loading={activeAction === 'restore'}
            disabled={!preview || remoteOperationsDisabled || (activeAction !== 'idle' && activeAction !== 'restore')}
            onClick={onRestore}
          >
            {fallbackText(t, 'app.cloud_backup.action.restore', 'Restore from cloud')}
          </Button>
        </Tooltip>
      </footer>
    </aside>
  );
};
