import React, { useEffect, useMemo } from 'react';
import { Button, Progress } from 'antd';
import { BrowserOpenURL } from '../../wailsjs/runtime';
import Modal from './common/ResizableDraggableModal';
import { t as fallbackTranslate } from '../i18n';
import { useOptionalI18n } from '../i18n/provider';
import {
  formatDisplayVersion,
  parseReleaseNotes,
  type ReleaseNoteCategory,
  type ReleaseNoteItem,
  type ReleaseNoteSpan,
} from './updateReleaseNotes/releaseNotesParser';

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

type TranslateFn = (key: string, params?: Record<string, string | number>) => string;

const formatReleaseTime = (value?: string): string => {
  const text = String(value || '').trim();
  if (!text) return '';
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return text;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const openExternalUrl = (href: string): void => {
  const target = href.trim();
  if (!target) return;
  try {
    BrowserOpenURL(target);
  } catch {
    window.open(target, '_blank', 'noopener,noreferrer');
  }
};

const resolveCategoryLabel = (category: ReleaseNoteCategory, t: TranslateFn): string => {
  switch (category) {
    case 'feature':
      return t('app.about.release_notes.category.feature');
    case 'improve':
      return t('app.about.release_notes.category.improve');
    case 'fix':
      return t('app.about.release_notes.category.fix');
    case 'security':
      return t('app.about.release_notes.category.security');
    default:
      return t('app.about.release_notes.category.general');
  }
};

const resolveChannelBadge = (
  channel: string | undefined,
  t: TranslateFn,
): { label: string; isDev: boolean } | null => {
  const normalized = String(channel || '').trim().toLowerCase();
  if (!normalized) return null;
  if (normalized === 'dev' || normalized.includes('dev')) {
    return { label: t('app.about.release_notes.channel.dev'), isDev: true };
  }
  if (normalized === 'latest' || normalized === 'stable') {
    return { label: t('app.about.release_notes.channel.stable'), isDev: false };
  }
  return { label: String(channel || '').trim(), isDev: false };
};

const renderInlineSpans = (
  spans: readonly ReleaseNoteSpan[],
  keyPrefix: string,
): React.ReactNode => spans.map((span, idx) => {
  const key = `${keyPrefix}-${idx}`;
  let content: React.ReactNode = span.text;
  if (span.code) {
    content = <code className="gn-v2-update-notes-inline-code">{content}</code>;
  }
  if (span.bold) {
    content = <strong>{content}</strong>;
  }
  if (span.href) {
    const href = span.href;
    return (
      <a
        key={key}
        className="gn-v2-update-notes-link"
        href={href}
        rel="noopener noreferrer"
        onClick={(event) => {
          event.preventDefault();
          openExternalUrl(href);
        }}
      >
        {content}
      </a>
    );
  }
  return <React.Fragment key={key}>{content}</React.Fragment>;
});

const TitleGlyph: React.FC<{ downloading: boolean }> = ({ downloading }) => (
  downloading ? (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3v12" />
      <path d="m7 10 5 5 5-5" />
      <path d="M5 20h14" />
    </svg>
  ) : (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6" />
      <path d="M8 13h8" />
      <path d="M8 17h5" />
    </svg>
  )
);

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
        <ul key={localeKey} className="gn-v2-update-notes-list">
          {items.map((item, idx) => (
            <li
              key={`${item.category}-${idx}`}
              className="gn-v2-update-notes-item"
              style={{ '--gn-stagger-index': idx } as React.CSSProperties}
            >
              <span className={`gn-v2-update-notes-pill is-${item.category}`}>
                {resolveCategoryLabel(item.category, t)}
              </span>
              <div className="gn-v2-update-notes-item-copy">
                {item.title ? (
                  <div className="gn-v2-update-notes-item-title">{item.title}</div>
                ) : null}
                {item.bodySpans.length > 0 ? (
                  <div className={`gn-v2-update-notes-item-body${item.title ? ' is-secondary' : ''}`}>
                    {renderInlineSpans(item.bodySpans, `item-${idx}`)}
                  </div>
                ) : (item.body ? (
                  <div className={`gn-v2-update-notes-item-body${item.title ? ' is-secondary' : ''}`}>
                    {item.body}
                  </div>
                ) : null)}
              </div>
            </li>
          ))}
        </ul>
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

const ReleaseNotesSponsorCard: React.FC<{
  sponsorLines: readonly ReleaseNoteSpan[][];
  t: TranslateFn;
}> = ({ sponsorLines, t }) => (
  <aside className="gn-v2-update-notes-sponsor" data-testid="release-notes-sponsor">
    <div className="gn-v2-update-notes-sponsor-header">
      <span className="gn-v2-update-notes-sponsor-pill">
        {t('app.about.release_notes.sponsor.badge')}
      </span>
    </div>
    <div className="gn-v2-update-notes-sponsor-lines">
      {sponsorLines.map((spans, idx) => (
        <div key={`sponsor-${idx}`} className="gn-v2-update-notes-sponsor-line">
          {renderInlineSpans(spans, `sponsor-${idx}`)}
        </div>
      ))}
    </div>
  </aside>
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
  const publishedTime = useMemo(() => formatReleaseTime(releasePublishedAt), [releasePublishedAt]);
  const channelBadge = useMemo(() => resolveChannelBadge(channel, t), [channel, t]);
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
      <span className="gn-v2-update-notes-title-icon" aria-hidden="true">
        <TitleGlyph downloading={Boolean(progress)} />
      </span>
      <span>{modalTitleText}</span>
    </span>
  );

  const defaultFooter = [
    url ? (
      <Button key="github" onClick={() => openExternalUrl(url)}>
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
          <ReleaseNotesSponsorCard sponsorLines={parsed.sponsorLines} t={t} />
        ) : null}
      </div>
    </Modal>
  );
};

export default UpdateReleaseNotesModal;
