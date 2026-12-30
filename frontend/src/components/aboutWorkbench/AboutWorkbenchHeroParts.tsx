import React from 'react';
import { Progress } from 'antd';
import {
  ArrowRightOutlined,
  CheckCircleOutlined,
  InfoCircleOutlined,
} from '@ant-design/icons';
import { GnCloudIcon, GnDatabaseIcon, GnGlobeIcon } from '../icons/gnIcons';
import { RollingNumber } from '../common/RollingNumber';
import { RedisOverflowTooltip } from '../redisViewer/RedisInspectorControls';
import type { ReleaseNotesTranslateFn } from '../updateReleaseNotes/ReleaseNotesContentBlocks';
import type { MirrorLatencyTier } from './AboutWorkbenchHero';

export interface AboutHeroPipelineProps {
  t: ReleaseNotesTranslateFn;
  localDetail: string;
  sourceLabel: string;
  mirrorTooltip: string;
  latencyMs: number | null;
  isTimeout: boolean;
  probing: boolean;
  latencyTier: MirrorLatencyTier;
  hasUpdate: boolean;
  hasUpdateInfo: boolean;
  targetDetail: string;
}

export const AboutHeroPipeline: React.FC<AboutHeroPipelineProps> = ({
  t,
  localDetail,
  sourceLabel,
  mirrorTooltip,
  latencyMs,
  isTimeout,
  probing,
  latencyTier,
  hasUpdate,
  hasUpdateInfo,
  targetDetail,
}) => (
  <div
    className="gn-v2-about-pipeline"
    role="region"
    aria-label={t('app.about.workbench.pipeline_aria')}
  >
    <div className="gn-v2-about-pipe-node">
      <span className="gn-v2-about-pipe-icon" aria-hidden="true">
        <GnDatabaseIcon />
      </span>
      <div className="gn-v2-about-pipe-copy">
        <span className="gn-v2-about-pipe-label">{t('app.about.version.current')}</span>
        <RedisOverflowTooltip text={localDetail} monospace>
          <span className="gn-v2-about-pipe-value is-mono" data-redis-overflow-text="true">{localDetail}</span>
        </RedisOverflowTooltip>
      </div>
    </div>

    <span className="gn-v2-about-pipe-arrow" aria-hidden="true">
      <ArrowRightOutlined />
    </span>

    <div
      className={`gn-v2-about-pipe-node is-mirror-node is-latency-${latencyTier}`}
      data-testid="about-mirror-pipeline-node"
      data-latency-tier={latencyTier}
    >
      <span className="gn-v2-about-pipe-icon" aria-hidden="true">
        <GnGlobeIcon />
      </span>
      <div className="gn-v2-about-pipe-copy">
        <span className="gn-v2-about-pipe-label">
          <span className="gn-v2-about-pipe-dot is-latency-dot" aria-hidden="true" />
          <span>{t('app.about.workbench.mirror_node')}</span>
        </span>
        <RedisOverflowTooltip text={mirrorTooltip} monospace>
          <span className="gn-v2-about-pipe-value gn-v2-about-pipe-value-inline is-mono">
            <span className="gn-v2-about-pipe-inline-text is-label" data-redis-overflow-text="true">
              {sourceLabel}
            </span>
            {latencyMs !== null ? (
              <>
                <span className="gn-v2-about-pipe-inline-text">·</span>
                <span className="gn-v2-about-pipe-latency-value">
                  <RollingNumber value={latencyMs} />
                  <span>ms</span>
                </span>
              </>
            ) : isTimeout ? (
              <>
                <span className="gn-v2-about-pipe-inline-text">·</span>
                <span className="gn-v2-about-pipe-latency-value">
                  {t('app.download_source.latency.timeout')}
                </span>
              </>
            ) : probing ? (
              <>
                <span className="gn-v2-about-pipe-inline-text">·</span>
                <span className="gn-v2-about-pipe-latency-value">...</span>
              </>
            ) : null}
          </span>
        </RedisOverflowTooltip>
      </div>
    </div>

    <span className="gn-v2-about-pipe-arrow" aria-hidden="true">
      <ArrowRightOutlined />
    </span>

    <div className={`gn-v2-about-pipe-node${hasUpdate ? ' is-target-ready' : (hasUpdateInfo ? ' is-ok' : '')}`}>
      <span className="gn-v2-about-pipe-icon" aria-hidden="true">
        <GnCloudIcon />
      </span>
      <div className="gn-v2-about-pipe-copy">
        <span className="gn-v2-about-pipe-label">
          {hasUpdate ? <span className="gn-v2-about-pipe-dot is-accent" aria-hidden="true" /> : null}
          <span>{hasUpdate ? t('app.about.workbench.target_node') : t('app.about.version.latest')}</span>
        </span>
        <RedisOverflowTooltip text={targetDetail} monospace>
          <span
            className={`gn-v2-about-pipe-value is-mono${hasUpdate ? ' is-accent-text' : ''}`}
            data-redis-overflow-text="true"
          >
            {targetDetail}
          </span>
        </RedisOverflowTooltip>
      </div>
    </div>
  </div>
);

export interface AboutHeroStatusBannerProps {
  bannerTone: 'is-ready' | 'is-ok' | 'is-idle';
  bannerText: string;
  releaseTimeText: string;
  isDownloading: boolean;
  downloadPercent: number;
}

export const AboutHeroStatusBanner: React.FC<AboutHeroStatusBannerProps> = ({
  bannerTone,
  bannerText,
  releaseTimeText,
  isDownloading,
  downloadPercent,
}) => (
  <div className={`gn-v2-about-status-banner ${bannerTone}`} role="status" aria-live="polite">
    <span className="gn-v2-about-status-icon" aria-hidden="true">
      {bannerTone === 'is-idle' ? <InfoCircleOutlined /> : <CheckCircleOutlined />}
    </span>
    <div className="gn-v2-about-status-copy">
      <div className="gn-v2-about-status-row">
        <RedisOverflowTooltip text={bannerText}>
          <span className="gn-v2-about-status-text" data-redis-overflow-text="true">{bannerText}</span>
        </RedisOverflowTooltip>
        {releaseTimeText && releaseTimeText !== '-' ? (
          <span className="gn-v2-about-status-time is-mono">{releaseTimeText}</span>
        ) : null}
      </div>
      {isDownloading ? (
        <Progress
          percent={downloadPercent}
          size="small"
          status="active"
          showInfo={false}
          className="gn-v2-about-status-progress"
        />
      ) : null}
    </div>
  </div>
);
