import React, { useEffect, useRef, useState } from 'react';
import { Select, Switch } from 'antd';
import { GonaviSlidingActivePill } from '../../ui-kit/primitives/SlidingActivePill';
import { RedisOverflowTooltip } from '../redisViewer/RedisInspectorControls';
import DownloadSourceSelect from '../DownloadSourceSelect';
import { AUTO_CHECK_FOR_UPDATES_INTERVAL_OPTIONS } from '../../store';
import type { DownloadSourceId } from '../../utils/driverManagerTab';
import type { ReleaseNotesTranslateFn } from '../updateReleaseNotes/ReleaseNotesContentBlocks';

export interface AboutPolicyCardsProps {
  t: ReleaseNotesTranslateFn;
  darkMode: boolean;
  updateChannel: string;
  channelDisabled: boolean;
  onChangeUpdateChannel: (channel: string) => void;
  downloadSource: DownloadSourceId | string;
  downloadSourceSaving: boolean;
  handleDownloadSourceChange: (source: DownloadSourceId) => void | Promise<void>;
  autoCheckForUpdates: boolean;
  onChangeAutoCheckForUpdates: (checked: boolean) => void;
  autoCheckForUpdatesIntervalMinutes: number;
  onChangeAutoCheckInterval: (minutes: number) => void;
}

const AboutChannelMirrorCard: React.FC<Pick<
  AboutPolicyCardsProps,
  't' | 'darkMode' | 'updateChannel' | 'channelDisabled' | 'onChangeUpdateChannel' | 'downloadSource' | 'downloadSourceSaving' | 'handleDownloadSourceChange'
>> = ({
  t, darkMode, updateChannel, channelDisabled, onChangeUpdateChannel,
  downloadSource, downloadSourceSaving, handleDownloadSourceChange,
}) => {
  const channelSwitchRef = useRef<HTMLDivElement | null>(null);
  const sawSavingRef = useRef(false);
  const [pendingChannel, setPendingChannel] = useState<string | null>(null);

  useEffect(() => {
    if (channelDisabled) sawSavingRef.current = true;
    if (!pendingChannel) return;
    if (updateChannel === pendingChannel || (sawSavingRef.current && !channelDisabled)) {
      sawSavingRef.current = false;
      setPendingChannel(null);
    }
  }, [channelDisabled, pendingChannel, updateChannel]);

  const effectiveChannel = pendingChannel ?? updateChannel;
  const channelOptions = [
    { value: 'latest', label: t('app.about.update_channel.latest') },
    { value: 'dev', label: t('app.about.update_channel.dev') },
  ] as const;
  const channelHint = effectiveChannel === 'dev'
    ? t('app.about.version_update.channel_hint.dev')
    : t('app.about.version_update.channel_hint.latest');

  return (
    <section
      className="gn-v2-about-card gn-v2-about-policy-card gn-v2-about-stagger"
      style={{ '--gn-stagger-idx': 1 } as React.CSSProperties}
      aria-label={t('app.about.workbench.card.channel_mirror')}
    >
      <div className="gn-v2-about-setting-row">
        <div className="gn-v2-about-setting-copy">
          <span className="gn-v2-about-setting-label">{t('app.about.field.update_channel')}</span>
          <RedisOverflowTooltip text={channelHint}>
            <span className="gn-v2-about-setting-hint">{channelHint}</span>
          </RedisOverflowTooltip>
        </div>

        <div
          ref={channelSwitchRef}
          role="radiogroup"
          aria-label={t('app.about.field.update_channel')}
          className={`gn-v2-about-channel-switch${channelDisabled ? ' is-disabled' : ''}`}
        >
          <GonaviSlidingActivePill
            containerRef={channelSwitchRef}
            activeSelector=".gn-v2-about-channel-btn.is-active"
            deps={[effectiveChannel]}
          />
          {channelOptions.map((option) => {
            const active = effectiveChannel === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={channelDisabled}
                className={`gn-v2-about-channel-btn${active ? ' is-active' : ''}`}
                onClick={() => {
                  if (!channelDisabled && updateChannel !== option.value) {
                    sawSavingRef.current = false;
                    setPendingChannel(option.value);
                    onChangeUpdateChannel(option.value);
                  }
                }}
              >
                <span>{option.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="gn-v2-about-setting-divider" aria-hidden="true" />

      <div className="gonavi-about-download-source" data-download-source={downloadSource}>
        <div className="gn-v2-about-setting-copy">
          <span className="gn-v2-about-setting-label">{t('driver_manager.mirror_source.label')}</span>
        </div>
        <DownloadSourceSelect
          value={downloadSource}
          darkMode={darkMode}
          saving={downloadSourceSaving}
          onChange={(source) => void handleDownloadSourceChange(source)}
          className="gonavi-about-download-source-select gn-v2-about-mirror-select"
        />
      </div>
    </section>
  );
};

const AboutAutoCheckCard: React.FC<Pick<
  AboutPolicyCardsProps,
  't' | 'autoCheckForUpdates' | 'onChangeAutoCheckForUpdates' | 'autoCheckForUpdatesIntervalMinutes' | 'onChangeAutoCheckInterval'
>> = ({
  t, autoCheckForUpdates, onChangeAutoCheckForUpdates,
  autoCheckForUpdatesIntervalMinutes, onChangeAutoCheckInterval,
}) => {
  const intervalOptions = AUTO_CHECK_FOR_UPDATES_INTERVAL_OPTIONS.map((minutes) => ({
    value: minutes,
    label: minutes >= 60 && minutes % 60 === 0
      ? t('app.about.auto_check_interval.hours', { hours: minutes / 60 })
      : t('app.about.auto_check_interval.minutes', { minutes }),
  }));
  const autoCheckHint = autoCheckForUpdates
    ? t('app.about.version_update.auto_check_hint')
    : t('app.about.version_update.auto_check_disabled_hint');

  return (
    <section
      className="gn-v2-about-card gn-v2-about-policy-card gn-v2-about-stagger"
      style={{ '--gn-stagger-idx': 2 } as React.CSSProperties}
      aria-label={t('app.about.workbench.card.auto_check')}
    >
      <div className="gn-v2-about-setting-row">
        <div className="gn-v2-about-setting-copy">
          <span className="gn-v2-about-setting-label">{t('app.about.field.auto_check_updates')}</span>
          <RedisOverflowTooltip text={autoCheckHint}>
            <span className="gn-v2-about-setting-hint">{autoCheckHint}</span>
          </RedisOverflowTooltip>
        </div>
        <Switch
          aria-label={t('app.about.field.auto_check_updates')}
          checked={autoCheckForUpdates}
          onChange={onChangeAutoCheckForUpdates}
        />
      </div>

      <div className="gn-v2-about-setting-divider" aria-hidden="true" />

      <div className="gn-v2-about-setting-row is-compact">
        <div className="gn-v2-about-setting-copy">
          <span className="gn-v2-about-setting-label">{t('app.about.field.auto_check_interval')}</span>
        </div>
        <Select
          className="gonavi-about-auto-check-interval gn-v2-about-interval-select"
          value={autoCheckForUpdatesIntervalMinutes}
          disabled={!autoCheckForUpdates}
          options={intervalOptions}
          onChange={(value) => onChangeAutoCheckInterval(Number(value))}
        />
      </div>
    </section>
  );
};

export const AboutPolicyCards: React.FC<AboutPolicyCardsProps> = (props) => (
  <div className="gn-v2-about-policy-grid">
    <AboutChannelMirrorCard {...props} />
    <AboutAutoCheckCard {...props} />
  </div>
);
