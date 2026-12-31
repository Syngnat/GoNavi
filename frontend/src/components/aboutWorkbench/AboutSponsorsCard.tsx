import React from 'react';
import { ExportOutlined, HeartFilled } from '@ant-design/icons';
import { RedisOverflowTooltip } from '../redisViewer/RedisInspectorControls';
import {
  openReleaseExternalUrl,
  type ReleaseNotesTranslateFn,
} from '../updateReleaseNotes/ReleaseNotesContentBlocks';

interface AboutSponsorSpec {
  id: 'hualong' | 'a6api';
  name: string;
  description: string;
  highlights: string[];
  domain: string;
  url: string;
  logoSrc: string;
}

const buildAboutSponsors = (t: ReleaseNotesTranslateFn): AboutSponsorSpec[] => [
  {
    id: 'hualong',
    name: t('app.about.sponsors.hualong.name'),
    description: t('app.about.sponsors.hualong.description'),
    highlights: [
      t('app.about.sponsors.hualong.tag_direct'),
      t('app.about.sponsors.hualong.tag_rate'),
      t('app.about.sponsors.hualong.tag_pool'),
    ],
    domain: 'gonavi.hualong.online',
    url: 'https://gonavi.hualong.online/',
    logoSrc: '/sponsors/hualong-icon.png',
  },
  {
    id: 'a6api',
    name: t('app.about.sponsors.a6api.name'),
    description: t('app.about.sponsors.a6api.description'),
    highlights: [
      t('app.about.sponsors.a6api.tag_rate'),
      t('app.about.sponsors.a6api.tag_authentic'),
      t('app.about.sponsors.a6api.tag_free'),
    ],
    domain: 'a6api.ai',
    url: 'https://a6api.ai/?auth=register&aff=oGEr',
    logoSrc: '/sponsors/a6api-icon.png',
  },
];

export interface AboutSponsorsCardProps {
  t: ReleaseNotesTranslateFn;
}

export const AboutSponsorsCard: React.FC<AboutSponsorsCardProps> = ({ t }) => {
  const sponsors = buildAboutSponsors(t);

  return (
    <section
      className="gn-v2-about-card gn-v2-about-sponsors-card gn-v2-about-stagger"
      style={{ '--gn-stagger-idx': 4 } as React.CSSProperties}
      aria-labelledby="gonavi-about-sponsors-heading"
      data-testid="about-sponsors-card"
    >
      <header className="gn-v2-about-card-header gn-v2-about-sponsors-header">
        <div className="gn-v2-about-card-heading gn-v2-about-sponsors-heading">
          <span className="gn-v2-about-sponsors-heart" aria-hidden="true">
            <HeartFilled />
          </span>
          <h3 id="gonavi-about-sponsors-heading" className="gn-v2-about-card-title">
            {t('app.about.sponsors.title')}
          </h3>
          <RedisOverflowTooltip text={t('app.about.sponsors.subtitle')}>
            <span className="gn-v2-about-sponsors-subtitle">{t('app.about.sponsors.subtitle')}</span>
          </RedisOverflowTooltip>
        </div>
      </header>

      <div className="gn-v2-about-sponsors-list">
        {sponsors.map((sponsor) => (
          <button
            key={sponsor.id}
            type="button"
            className="gn-v2-about-sponsor-tile"
            data-sponsor-card={sponsor.id}
            onClick={() => openReleaseExternalUrl(sponsor.url)}
          >
            <span className="gn-v2-about-sponsor-logo-wrap" aria-hidden="true">
              <img
                className="gn-v2-about-sponsor-logo"
                src={sponsor.logoSrc}
                alt=""
                width={24}
                height={24}
                loading="lazy"
              />
            </span>

            <span className="gn-v2-about-sponsor-main">
              <span className="gn-v2-about-sponsor-head-row">
                <span className="gn-v2-about-sponsor-name">{sponsor.name}</span>
                <span className="gn-v2-about-sponsor-badge">{t('app.about.sponsors.badge')}</span>
                <span className="gn-v2-about-sponsor-tags">
                  {sponsor.highlights.map((tag) => (
                    <span key={tag} className="gn-v2-about-sponsor-tag">
                      {tag}
                    </span>
                  ))}
                </span>
              </span>
              <RedisOverflowTooltip text={sponsor.description}>
                <span className="gn-v2-about-sponsor-desc">{sponsor.description}</span>
              </RedisOverflowTooltip>
            </span>

            <span className="gn-v2-about-sponsor-cta">
              <span className="gn-v2-about-sponsor-visit-row">
                <span className="gn-v2-about-sponsor-visit">{t('app.about.sponsors.visit')}</span>
                <span className="gn-v2-about-sponsor-arrow" aria-hidden="true">
                  <ExportOutlined />
                </span>
              </span>
              <span className="gn-v2-about-sponsor-domain is-mono">{sponsor.domain}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
};
