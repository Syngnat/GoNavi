import React from 'react';
import { message } from 'antd';
import {
  CompassOutlined,
  CopyOutlined,
  FileTextOutlined,
  GithubOutlined,
  MessageOutlined,
  QqOutlined,
  RightOutlined,
  WechatOutlined,
} from '@ant-design/icons';
import { openOnboardingGuide } from '../../utils/onboardingGuideCatalog';
import { RedisOverflowTooltip } from '../redisViewer/RedisInspectorControls';
import {
  openReleaseExternalUrl,
  type ReleaseNotesTranslateFn,
} from '../updateReleaseNotes/ReleaseNotesContentBlocks';

interface ProjectTileSpec {
  key: string;
  icon: React.ReactNode;
  title: string;
  description: string;
  url?: string;
  copyText?: string;
  copiedMessage?: string;
  onClick?: () => void;
  wide?: boolean;
}

export interface AboutProjectHubCardProps {
  t: ReleaseNotesTranslateFn;
  repoUrl?: string;
  issueUrl?: string;
  releasesUrl?: string;
}

const buildProjectHubEntries = ({
  t,
  repoUrl,
  issueUrl,
  releasesUrl,
}: AboutProjectHubCardProps): ProjectTileSpec[] => [
  {
    key: 'github',
    icon: <GithubOutlined />,
    title: t('app.about.project.github.title'),
    description: t('app.about.project.github.description'),
    url: repoUrl,
  },
  {
    key: 'issues',
    icon: <MessageOutlined />,
    title: t('app.about.project.issues.title'),
    description: t('app.about.project.issues.description'),
    url: issueUrl,
  },
  {
    key: 'releases',
    icon: <FileTextOutlined />,
    title: t('app.about.project.releases.title'),
    description: t('app.about.project.releases.description'),
    url: releasesUrl,
  },
  {
    key: 'wechat',
    icon: <WechatOutlined />,
    title: t('app.about.project.wechat.title'),
    description: t('app.about.project.wechat.description'),
    copyText: t('app.about.project.wechat.id'),
    copiedMessage: t('app.about.project.wechat.copied'),
  },
  {
    key: 'qq_group',
    icon: <QqOutlined />,
    title: t('app.about.project.qq_group.title'),
    description: t('app.about.project.qq_group.description'),
    copyText: t('app.about.project.qq_group.id'),
    copiedMessage: t('app.about.project.qq_group.copied'),
  },
  {
    key: 'onboarding',
    icon: <CompassOutlined />,
    title: t('onboarding.guide.entry.title'),
    description: t('onboarding.guide.entry.desc'),
    onClick: () => openOnboardingGuide({ mode: 'full' }),
  },
];

export const AboutProjectHubCard: React.FC<AboutProjectHubCardProps> = ({
  t,
  repoUrl,
  issueUrl,
  releasesUrl,
}) => {
  const entries = buildProjectHubEntries({ t, repoUrl, issueUrl, releasesUrl });

  const handleEntryActivate = (entry: ProjectTileSpec) => {
    if (entry.onClick) {
      entry.onClick();
      return;
    }
    if (entry.copyText) {
      const writeText = navigator?.clipboard?.writeText;
      if (typeof writeText !== 'function') {
        void message.error(t('connection_modal.message.copy_failed'));
        return;
      }
      void writeText.call(navigator.clipboard, entry.copyText).then(() => {
        void message.success(entry.copiedMessage || t('app.about.project.wechat.copied'));
      }).catch(() => {
        void message.error(t('connection_modal.message.copy_failed'));
      });
      return;
    }
    if (entry.url) {
      openReleaseExternalUrl(entry.url);
    }
  };

  return (
    <section
      className="gn-v2-about-card gn-v2-about-project-card gn-v2-about-stagger"
      style={{ '--gn-stagger-idx': 3 } as React.CSSProperties}
      aria-labelledby="gonavi-about-project-heading"
    >
      <header className="gn-v2-about-card-header">
        <div className="gn-v2-about-card-heading">
          <h3 id="gonavi-about-project-heading" className="gn-v2-about-card-title">
            {t('app.about.project_links')}
          </h3>
        </div>
        <span className="gn-v2-about-count-chip is-mono">
          {t('app.about.workbench.project_count', { count: entries.length })}
        </span>
      </header>

      <div className="gonavi-about-link-grid">
        {entries.map((entry) => {
          const interactive = Boolean(entry.url || entry.copyText || entry.onClick);
          return (
            <button
              key={entry.key}
              type="button"
              data-project-tile={entry.key}
              className={`gonavi-about-project-entry gn-v2-about-project-tile${entry.wide ? ' is-wide' : ''}`}
              disabled={!interactive}
              onClick={() => handleEntryActivate(entry)}
            >
              <span className="gn-v2-about-project-tile-icon" aria-hidden="true">
                {entry.icon}
              </span>
              <span className="gn-v2-about-project-tile-copy">
                <span className="gn-v2-about-project-tile-head">
                  <RedisOverflowTooltip text={entry.title}>
                    <span className="gn-v2-about-project-tile-title">{entry.title}</span>
                  </RedisOverflowTooltip>
                  <span className="gn-v2-about-project-tile-action" aria-hidden="true">
                    {entry.copyText ? <CopyOutlined /> : <RightOutlined />}
                  </span>
                </span>
                <RedisOverflowTooltip text={entry.description}>
                  <span className="gn-v2-about-project-tile-desc">{entry.description}</span>
                </RedisOverflowTooltip>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
};
