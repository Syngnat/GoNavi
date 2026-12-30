import React from 'react';
import { BrowserOpenURL } from '../../../wailsjs/runtime';
import type {
  ReleaseNoteCategory,
  ReleaseNoteItem,
  ReleaseNoteSpan,
} from './releaseNotesParser';

export type ReleaseNotesTranslateFn = (key: string, params?: Record<string, string | number>) => string;

export const openReleaseExternalUrl = (href: string): void => {
  const target = href.trim();
  if (!target) return;
  try {
    BrowserOpenURL(target);
  } catch {
    window.open(target, '_blank', 'noopener,noreferrer');
  }
};

export const formatReleasePublishedTime = (value?: string): string => {
  const text = String(value || '').trim();
  if (!text) return '';
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return text;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

export const resolveReleaseCategoryLabel = (
  category: ReleaseNoteCategory,
  t: ReleaseNotesTranslateFn,
): string => {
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

export const resolveReleaseChannelBadge = (
  channel: string | undefined,
  t: ReleaseNotesTranslateFn,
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

export const isWideReleasePillLocale = (locale: string): boolean => {
  const normalized = locale.toLowerCase();
  return !normalized.startsWith('zh') && !normalized.startsWith('ja');
};

export const renderReleaseNoteSpans = (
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
          openReleaseExternalUrl(href);
        }}
      >
        {content}
      </a>
    );
  }
  return <React.Fragment key={key}>{content}</React.Fragment>;
});

export const ReleaseNotesItemsList: React.FC<{
  items: readonly ReleaseNoteItem[];
  localeKey: string;
  t: ReleaseNotesTranslateFn;
}> = ({ items, localeKey, t }) => (
  <ul
    key={localeKey}
    className={`gn-v2-update-notes-list${isWideReleasePillLocale(localeKey) ? ' is-wide-pills' : ''}`}
  >
    {items.map((item, idx) => (
      <li
        key={`${item.category}-${idx}`}
        className="gn-v2-update-notes-item"
        style={{ '--gn-stagger-index': idx } as React.CSSProperties}
      >
        <span className={`gn-v2-update-notes-pill is-${item.category}`}>
          {resolveReleaseCategoryLabel(item.category, t)}
        </span>
        <div className="gn-v2-update-notes-item-copy">
          {item.title ? (
            <div className="gn-v2-update-notes-item-title">{item.title}</div>
          ) : null}
          {item.bodySpans.length > 0 ? (
            <div className={`gn-v2-update-notes-item-body${item.title ? ' is-secondary' : ''}`}>
              {renderReleaseNoteSpans(item.bodySpans, `item-${idx}`)}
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
);

export const ReleaseNotesSponsorCallout: React.FC<{
  sponsorLines: readonly ReleaseNoteSpan[][];
  t: ReleaseNotesTranslateFn;
  testId?: string;
}> = ({ sponsorLines, t, testId = 'release-notes-sponsor' }) => (
  <aside className="gn-v2-update-notes-sponsor" data-testid={testId}>
    <div className="gn-v2-update-notes-sponsor-header">
      <span className="gn-v2-update-notes-sponsor-pill">
        {t('app.about.release_notes.sponsor.badge')}
      </span>
    </div>
    <div className="gn-v2-update-notes-sponsor-lines">
      {sponsorLines.map((spans, idx) => (
        <div key={`sponsor-${idx}`} className="gn-v2-update-notes-sponsor-line">
          {renderReleaseNoteSpans(spans, `sponsor-${idx}`)}
        </div>
      ))}
    </div>
  </aside>
);
