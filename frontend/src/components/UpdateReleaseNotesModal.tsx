import React, { useEffect, useMemo } from 'react';
import { Button, Progress } from 'antd';
import Modal from './common/ResizableDraggableModal';
import { t as fallbackTranslate } from '../i18n';
import { useOptionalI18n } from '../i18n/provider';
import {
  formatDisplayVersion,
  parseReleaseNotes,
  type ReleaseNoteItem,
} from './updateReleaseNotes/releaseNotesParser';
import {
  formatReleasePublishedTime,
  openReleaseExternalUrl,
  ReleaseNotesItemsList,
  ReleaseNotesSponsorCallout,
  resolveReleaseChannelBadge,
  type ReleaseNotesTranslateFn,
} from './updateReleaseNotes/ReleaseNotesContentBlocks';

export type UpdateReleaseNotesDownloadProgress = {
  status: 'idle' | 'start' | 'downloading' | 'done' | 'error' | 'canceled';
  percent: number;
  downloaded: number;
  total: number;
  message?: string;
};

export type UpdateReleaseNotesModalProps = {
  open: boolean;
  onClose: () => void;
  // Invoked when the modal opens (e.g. to mark the release notes as read).
  onOpen?: () => void;
  darkMode?: boolean;
  currentVersion?: string;
  version?: string;
  channel?: string;
  releaseName?: string;
  releasePublishedAt?: string;
  releaseNotes?: string;
  releaseNotesUrl?: string;
  // Optional locale override (defaults to active I18nProvider language).
  locale?: string;
  // Must sit above parent dialogs such as the Settings modal.
  zIndex?: number;
  // Active download progress shown alongside the release notes.
  downloadProgress?: UpdateReleaseNotesDownloadProgress | null;
  formatBytes?: (value: number) => string;
  progressHint?: string;
  // Custom footer actions (download / install / run in background / cancel).
  footerActions?: React.ReactNode[];
};

type TranslateFn = ReleaseNotesTranslateFn;

const formatSummaryHeading = (targetVersion: string, releaseName?: string): string => {
  if (targetVersion) {
    return /^gonavi\b/i.test(targetVersion) ? targetVersion : `GoNavi ${targetVersion}`;
  }
  const name = String(releaseName || '').trim();
  if (!name) return '';
  return /^gonavi\b/i.test(name) || /^dev\s+build\b/i.test(name) ? name : `GoNavi ${name}`;
};

const ReleaseNotesSummaryCard: React.FC<{
  heading: string;
  targetVersion: string;
  currentVersion: string;
  publishedTime: string;
  channelBadge: { label: string; isDev: boolean } | null;
  t: TranslateFn;
}> = ({ heading, targetVersion, currentVersion, publishedTime, channelBadge, t }) => {
  const showTransition = Boolean(currentVersion && targetVersion && currentVersion !== targetVersion);
  return (
    <div className="gn-v2-update-notes-summary" data-testid="release-notes-summary">
      <div className="gn-v2-update-notes-summary-main">
        {heading ? (
          <div className="gn-v2-update-notes-version-row">
            <span className="gn-v2-update-notes-version-title">{heading}</span>
            {showTransition ? (
              <span className="gn-v2-update-notes-version-diff">
                {`${currentVersion} → ${targetVersion}`}
              </span>
            ) : null}
          </div>
        ) : null}
        {publishedTime ? (
          <div className="gn-v2-update-notes-published">
            {t('app.about.release_notes.published_at', { time: publishedTime })}
          </div>
        ) : null}
      </div>
      {channelBadge ? (
        <span className={`gn-v2-update-notes-channel-pill${channelBadge.isDev ? ' is-dev' : ''}`}>
          {channelBadge.label}
        </span>
      ) : null}
    </div>
  );
};

const ReleaseNotesDownloadCard: React.FC<{
  progress: UpdateReleaseNotesDownloadProgress;
  formatBytes?: (value: number) => string;
  progressHint?: string;
  t: TranslateFn;
}> = ({ progress, formatBytes, progressHint, t }) => {
  const progressStatus = progress.status === 'error'
    ? 'exception'
    : (progress.status === 'done'
      ? 'success'
      // User cancellation is neutral rather than an error state.
      : (progress.status === 'canceled' ? 'normal' : 'active'));

  const cardClass = [
    'gn-v2-update-notes-progress',
    progress.status === 'done' ? 'is-done' : '',
    progress.status === 'error' ? 'is-error' : '',
  ].filter(Boolean).join(' ');

  return (
    <div className={cardClass}>
      <div className="gn-v2-update-notes-progress-title">
        {t('app.about.release_notes.modal.download_section')}
      </div>
      <Progress percent={Math.round(progress.percent)} status={progressStatus} />
      <div className="gn-v2-update-notes-progress-meta">
        {progress.status === 'done'
          ? (progressHint || t('app.about.download_progress.complete_hint'))
          : (progress.status === 'canceled'
            ? t('app.about.download_progress.canceled')
            : (formatBytes
              ? `${formatBytes(progress.downloaded)} / ${formatBytes(progress.total)}`
              : `${Math.round(progress.percent)}%`))}
      </div>
      {progress.message && progress.status !== 'canceled' ? (
        <div className={`gn-v2-update-notes-progress-message${progress.status === 'error' ? ' is-error' : ''}`}>
          {progress.message}
        </div>
      ) : null}
    </div>
  );
};

const ReleaseNotesContentSection: React.FC<{
  items: readonly ReleaseNoteItem[];
  releaseUrl: string;
  localeKey: string;
  t: TranslateFn;
}> = ({ items, releaseUrl, localeKey, t }) => (
  <section className="gn-v2-update-notes-section">
    <div className="gn-v2-update-notes-section-heading">
      {t('app.about.release_notes.modal.whats_new')}
    </div>
    <div className="gn-v2-update-notes-card">
      {items.length > 0 ? (
        <ReleaseNotesItemsList items={items} localeKey={localeKey} t={t} />
      ) : (
        <div className="gn-v2-update-notes-empty">
          {releaseUrl
            ? t('app.about.release_notes.modal.empty_with_link')
            : t('app.about.release_notes.modal.empty')}
        </div>
      )}
    </div>
  </section>
);

const UpdateReleaseNotesModal: React.FC<UpdateReleaseNotesModalProps> = ({
  open,
  onClose,
  onOpen,
  currentVersion,
  version,
  channel,
  releaseName,
  releasePublishedAt,
  releaseNotes,
  releaseNotesUrl,
  locale,
  zIndex,
  downloadProgress = null,
  formatBytes,
  progressHint,
  footerActions,
}) => {
  const i18nContext = useOptionalI18n();
  const t: TranslateFn = i18nContext?.t ?? fallbackTranslate;
  const fallbackDocumentLang = typeof document !== 'undefined' ? document.documentElement?.lang : '';
  const activeLocale = locale || i18nContext?.language || fallbackDocumentLang || 'zh-CN';

  const url = String(releaseNotesUrl || '').trim();
  const progress = downloadProgress && downloadProgress.status !== 'idle' ? downloadProgress : null;
  const parsed = useMemo(() => parseReleaseNotes(releaseNotes, activeLocale), [activeLocale, releaseNotes]);
  const displayTargetVersion = useMemo(() => formatDisplayVersion(version), [version]);
  const summaryHeading = useMemo(
    () => formatSummaryHeading(displayTargetVersion, releaseName),
    [displayTargetVersion, releaseName],
  );
  const displayCurrentVersion = useMemo(() => formatDisplayVersion(currentVersion), [currentVersion]);
  const publishedTime = useMemo(
    () => formatReleasePublishedTime(releasePublishedAt),
    [releasePublishedAt],
  );
  const channelBadge = useMemo(() => resolveReleaseChannelBadge(channel, t), [channel, t]);
  const showSummaryCard = Boolean(summaryHeading || publishedTime || channelBadge);

  useEffect(() => {
    if (open) onOpen?.();
  }, [open, onOpen]);

  const titleVersion = displayTargetVersion || String(version || '').trim();
  const modalTitleText = progress
    ? (titleVersion
      ? t('app.about.download_progress.title_with_version', { version: titleVersion })
      : t('app.about.download_progress.title'))
    : t('app.about.release_notes.modal.title');

  const modalTitle = (
    <span className="gn-v2-update-notes-title">
      <span>{modalTitleText}</span>
    </span>
  );

  const defaultFooter = [
    url ? (
      <Button key="github" onClick={() => openReleaseExternalUrl(url)}>
        {t('app.about.release_notes.modal.open_github')}
      </Button>
    ) : null,
    <Button key="close" type={progress ? 'default' : 'primary'} onClick={onClose}>
      {t('common.close')}
    </Button>,
  ].filter(Boolean);

  return (
    <Modal
      className="gn-v2-update-notes-modal"
      open={open}
      onCancel={onClose}
      title={modalTitle}
      width={620}
      centered
      zIndex={zIndex}
      footer={footerActions && footerActions.length > 0 ? footerActions : defaultFooter}
      destroyOnHidden
    >
      {showSummaryCard ? (
        <ReleaseNotesSummaryCard
          heading={summaryHeading}
          targetVersion={displayTargetVersion}
          currentVersion={displayCurrentVersion}
          publishedTime={publishedTime}
          channelBadge={channelBadge}
          t={t}
        />
      ) : null}

      {progress ? (
        <ReleaseNotesDownloadCard
          progress={progress}
          formatBytes={formatBytes}
          progressHint={progressHint}
          t={t}
        />
      ) : null}

      <div className="gonavi-update-release-notes-body gn-v2-update-notes-scroll">
        <ReleaseNotesContentSection items={parsed.items} releaseUrl={url} localeKey={activeLocale} t={t} />
        {parsed.sponsorLines.length > 0 ? (
          <ReleaseNotesSponsorCallout sponsorLines={parsed.sponsorLines} t={t} />
        ) : null}
      </div>
    </Modal>
  );
};

export default UpdateReleaseNotesModal;
