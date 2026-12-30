import React, { useMemo } from 'react';
import { Button, Tooltip } from 'antd';
import { ExportOutlined } from '@ant-design/icons';
import { useOptionalI18n } from '../../i18n/provider';
import {
  formatDisplayVersion,
  parseReleaseNotes,
} from '../updateReleaseNotes/releaseNotesParser';
import {
  formatReleasePublishedTime,
  openReleaseExternalUrl,
  ReleaseNotesItemsList,
  ReleaseNotesSponsorCallout,
  resolveReleaseChannelBadge,
  type ReleaseNotesTranslateFn,
} from '../updateReleaseNotes/ReleaseNotesContentBlocks';
import { RedisOverflowTooltip } from '../redisViewer/RedisInspectorControls';
import { resolveInspectorFooterCaption } from './aboutWorkbenchState';

export interface AboutReleaseNotesInspectorProps {
  t: ReleaseNotesTranslateFn;
  currentVersion?: string;
  latestVersion?: string;
  channel?: string;
  releasePublishedAt?: string;
  releaseNotes?: string;
  releaseNotesUrl?: string;
  hasUpdate: boolean;
  hasUpdateInfo: boolean;
  hasUnreadReleaseNotes: boolean;
  packageTypeLabel: string;
  onCheckUpdates: () => void;
  isCheckingForUpdates: boolean;
  isRefreshing?: boolean;
}

const AboutInspectorHeader: React.FC<{
  t: ReleaseNotesTranslateFn;
  channelBadge: ReturnType<typeof resolveReleaseChannelBadge>;
  hasUnreadReleaseNotes: boolean;
  url: string;
}> = ({ t, channelBadge, hasUnreadReleaseNotes, url }) => (
  <header className="gn-v2-about-inspector-header">
    <div className="gn-v2-about-inspector-heading">
      <h3 className="gn-v2-about-inspector-title">{t('app.about.version.release_notes')}</h3>
      {channelBadge ? (
        <span className={`gn-v2-update-notes-channel-pill${channelBadge.isDev ? ' is-dev' : ''}`}>
          {channelBadge.label}
        </span>
      ) : null}
      {hasUnreadReleaseNotes ? (
        <span
          className="gn-v2-about-unread-dot"
          aria-label={t('app.about.release_notes.unread_badge')}
          title={t('app.about.release_notes.unread_badge')}
        />
      ) : null}
    </div>
    {url ? (
      <div className="gn-v2-about-inspector-actions">
        <Tooltip title={t('app.about.release_notes.modal.open_github')}>
          <Button
            type="text"
            size="small"
            icon={<ExportOutlined />}
            aria-label={t('app.about.release_notes.modal.open_github')}
            onClick={() => openReleaseExternalUrl(url)}
          />
        </Tooltip>
      </div>
    ) : null}
  </header>
);

export const AboutReleaseNotesInspector: React.FC<AboutReleaseNotesInspectorProps> = ({
  t, currentVersion, latestVersion, channel, releasePublishedAt, releaseNotes, releaseNotesUrl,
  hasUpdate, hasUpdateInfo, hasUnreadReleaseNotes, packageTypeLabel, onCheckUpdates,
  isCheckingForUpdates, isRefreshing = false,
}) => {
  const i18nContext = useOptionalI18n();
  const fallbackDocLang = typeof document !== 'undefined' ? document.documentElement?.lang : '';
  const activeLocale = i18nContext?.language || fallbackDocLang || 'zh-CN';

  const parsed = useMemo(() => parseReleaseNotes(releaseNotes, activeLocale), [activeLocale, releaseNotes]);
  const displayCurrent = useMemo(() => formatDisplayVersion(currentVersion), [currentVersion]);
  const displayLatest = useMemo(() => formatDisplayVersion(latestVersion), [latestVersion]);
  const publishedTime = useMemo(() => formatReleasePublishedTime(releasePublishedAt), [releasePublishedAt]);
  const channelBadge = useMemo(() => resolveReleaseChannelBadge(channel, t), [channel, t]);
  const url = String(releaseNotesUrl || '').trim();

  const versionDiff = displayCurrent && displayLatest && displayCurrent !== displayLatest
    ? `${displayCurrent} → ${displayLatest}`
    : (displayLatest || displayCurrent);
  const metaLine = [
    versionDiff,
    publishedTime,
    parsed.items.length > 0 ? t('app.about.workbench.inspector.changes_count', { count: parsed.items.length }) : '',
  ].filter(Boolean).join(' · ');

  const footerCaption = resolveInspectorFooterCaption({
    t, hasUpdate, hasUpdateInfo, packageTypeLabel, latestVersionText: displayLatest,
  });

  return (
    <aside
      className="gn-v2-about-inspector"
      aria-label={t('app.about.version.release_notes')}
      data-testid="about-release-notes-inspector"
    >
      <AboutInspectorHeader
        t={t}
        channelBadge={channelBadge}
        hasUnreadReleaseNotes={hasUnreadReleaseNotes}
        url={url}
      />
      {metaLine ? (
        <div className="gn-v2-about-inspector-meta">
          <RedisOverflowTooltip text={metaLine} monospace>
            <span className="gn-v2-about-inspector-meta-text is-mono" data-redis-overflow-text="true">{metaLine}</span>
          </RedisOverflowTooltip>
        </div>
      ) : null}
      <div className={`gn-v2-about-inspector-body${isRefreshing ? ' is-refreshing' : ''}`}>
        {parsed.items.length > 0 ? (
          <div className="gn-v2-about-inspector-notes-card">
            <ReleaseNotesItemsList items={parsed.items} localeKey={activeLocale} t={t} />
          </div>
        ) : (
          <div className="gn-v2-about-inspector-empty">
            <p className="gn-v2-about-inspector-empty-text">
              {hasUpdateInfo
                ? (url ? t('app.about.release_notes.modal.empty_with_link') : t('app.about.release_notes.modal.empty'))
                : t('app.about.workbench.inspector.empty_unchecked')}
            </p>
            {!hasUpdateInfo ? (
              <Button size="small" loading={isCheckingForUpdates} onClick={onCheckUpdates}>
                {t('app.about.action.check_updates')}
              </Button>
            ) : null}
          </div>
        )}
        {parsed.sponsorLines.length > 0 ? (
          <ReleaseNotesSponsorCallout sponsorLines={parsed.sponsorLines} t={t} testId="about-inspector-sponsor" />
        ) : null}
      </div>
      <footer className="gn-v2-about-inspector-footer">
        <RedisOverflowTooltip text={footerCaption}>
          <span className="gn-v2-about-inspector-footer-hint" data-redis-overflow-text="true">{footerCaption}</span>
        </RedisOverflowTooltip>
      </footer>
    </aside>
  );
};
