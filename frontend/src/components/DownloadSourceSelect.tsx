import React from 'react';
import { Select, Tooltip } from 'antd';
import { InfoCircleOutlined } from '@ant-design/icons';

import { useI18n } from '../i18n/provider';
import {
  useDownloadSourceLatencies,
  type DownloadSourceLatencyMap,
} from '../hooks/useDownloadSourceLatencies';
import type { DownloadSourceId } from '../utils/driverManagerTab';
import './DownloadSourceSelect.css';

// 下载镜像源选择器（下拉框）。
//
// 此前各处「切换」按钮直接跳到循环里的下一项（onie → bero → github → onie）：
// 用户既看不到有哪些可选项，也不知道点下去会落到哪个源上 —— 想从 ONIE
// 换到 GitHub 得连点两次，中途还会误切到 BeroHost 并触发一次保存。
//
// 现在改为显式下拉选择，每个选项旁挂一个说明图标：鼠标悬停即可看到该源的
// 定位与「什么情况下选它」，不必先切过去再判断。

// 单个镜像源的静态元数据：文案 key 与主题色点。
type DownloadSourceMeta = {
  id: DownloadSourceId;
  labelKey: string;
  descKey: string;
  guideKey: string;
  tagKey: string;
  darkDot: string;
  lightDot: string;
};

export const DOWNLOAD_SOURCE_META: readonly DownloadSourceMeta[] = [
  {
    id: 'onie',
    labelKey: 'app.download_source.option.onie',
    descKey: 'app.download_source.option.onie.desc',
    guideKey: 'app.download_source.option.onie.guide',
    tagKey: 'app.download_source.option.onie.tag',
    darkDot: '#f59e0b',
    lightDot: '#d97706',
  },
  {
    id: 'bero',
    labelKey: 'app.download_source.option.bero',
    descKey: 'app.download_source.option.bero.desc',
    guideKey: 'app.download_source.option.bero.guide',
    tagKey: 'app.download_source.option.bero.tag',
    darkDot: '#38bdf8',
    lightDot: '#0284c7',
  },
  {
    id: 'github',
    labelKey: 'app.download_source.option.github',
    descKey: 'app.download_source.option.github.desc',
    guideKey: 'app.download_source.option.github.guide',
    tagKey: 'app.download_source.option.github.tag',
    darkDot: '#cbd5e1',
    lightDot: '#475569',
  },
];

export const resolveDownloadSourceMeta = (value: unknown): DownloadSourceMeta => {
  const normalized = String(value || '').trim().toLowerCase();
  return DOWNLOAD_SOURCE_META.find((item) => item.id === normalized) || DOWNLOAD_SOURCE_META[0];
};

export type DownloadSourceSelectProps = {
  value: DownloadSourceId | string | undefined;
  /** 保存中：禁用选择，避免连点产生并发保存。 */
  saving?: boolean;
  darkMode: boolean;
  onChange: (source: DownloadSourceId) => void;
  /** 可选延迟映射；未传时由共享 TCPing hook 提供。 */
  latencies?: DownloadSourceLatencyMap;
  /** 尺寸，缺省 middle。 */
  size?: 'small' | 'middle';
  /** 无边框样式，用于嵌在工具条里的紧凑场景。 */
  borderless?: boolean;
  /** 无障碍标签；不传则用「镜像源」文案。 */
  ariaLabel?: string;
  className?: string;
  style?: React.CSSProperties;
};

// 镜像源下拉选择框：展示名称、标签、TCPing 延迟（ms）和说明图标，展开时刷新延迟。
const DownloadSourceSelect: React.FC<DownloadSourceSelectProps> = ({
  value,
  saving = false,
  darkMode,
  onChange,
  latencies: externalLatencies,
  size = 'middle',
  borderless = false,
  ariaLabel,
  className,
  style,
}) => {
  const { t } = useI18n();
  const { latencies: probedLatencies, probing, refresh } = useDownloadSourceLatencies(externalLatencies === undefined);
  const latencies = externalLatencies ?? probedLatencies;
  const current = resolveDownloadSourceMeta(value);

  const renderDot = (source: DownloadSourceMeta) => (
    <span
      className="gn-download-source-dot"
      aria-hidden="true"
      style={{ background: darkMode ? source.darkDot : source.lightDot }}
    />
  );

  const renderLatencyBadge = (sourceId: DownloadSourceId) => {
    const info = latencies[sourceId];
    const themeClass = darkMode ? ' is-dark' : '';
    if (info) {
      if (info.reachable && info.latencyMs > 0) {
        const tierClass = info.latencyMs <= 500 ? 'is-fast' : info.latencyMs <= 1200 ? 'is-medium' : 'is-slow';
        return (
          <span
            className={`gn-download-source-latency ${tierClass}${themeClass}`}
            data-download-source-latency={sourceId}
          >
            {info.latencyMs}ms
          </span>
        );
      }
      return (
        <span
          className={`gn-download-source-latency is-timeout${themeClass}`}
          data-download-source-latency={sourceId}
        >
          {t('app.download_source.latency.timeout')}
        </span>
      );
    }
    if (probing && externalLatencies === undefined) {
      return (
        <span
          className={`gn-download-source-latency is-probing${themeClass}`}
          data-download-source-latency={sourceId}
        >
          ...
        </span>
      );
    }
    return null;
  };

  const renderOption = (source: DownloadSourceMeta) => (
    <div className="gn-download-source-option" data-download-source-option={source.id}>
      {renderDot(source)}
      <span className="gn-download-source-option-name">{t(source.labelKey)}</span>
      <span className="gn-download-source-option-tag">{t(source.tagKey)}</span>
      {renderLatencyBadge(source.id)}
      <Tooltip
        // 说明与「该怎么选」都收在这里，鼠标悬停即可对照，不必先切过去试。
        title={(
          <div className="gn-download-source-tip">
            <div className="gn-download-source-tip-guide">{t(source.guideKey)}</div>
            <div className="gn-download-source-tip-desc">{t(source.descKey)}</div>
          </div>
        )}
        placement="right"
        mouseEnterDelay={0.15}
      >
        <span
          className="gn-download-source-option-info"
          role="img"
          aria-label={t(source.guideKey)}
          // 阻止冒泡：否则点图标会被弹层当成选中本项。
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          <InfoCircleOutlined />
        </span>
      </Tooltip>
    </div>
  );

  return (
    <Select<DownloadSourceId>
      className={`gn-download-source-select${borderless ? ' is-borderless' : ''}${className ? ` ${className}` : ''}`}
      style={style}
      size={size}
      value={current.id}
      disabled={saving}
      loading={saving}
      variant={borderless ? 'borderless' : undefined}
      aria-label={ariaLabel || t('driver_manager.mirror_source.label')}
      popupMatchSelectWidth={false}
      onChange={(next) => onChange(next)}
      onOpenChange={(open) => {
        if (open && externalLatencies === undefined) {
          void refresh(false);
        }
      }}
      options={DOWNLOAD_SOURCE_META.map((source) => ({
        value: source.id,
        label: t(source.labelKey),
      }))}
      optionRender={(option) => {
        const source = resolveDownloadSourceMeta(option.value);
        return renderOption(source);
      }}
      labelRender={() => (
        <span className="gn-download-source-value">
          {renderDot(current)}
          <span className="gn-download-source-value-name">{t(current.labelKey)}</span>
          {renderLatencyBadge(current.id)}
        </span>
      )}
    />
  );
};

export default DownloadSourceSelect;
