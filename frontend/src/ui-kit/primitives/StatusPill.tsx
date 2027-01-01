import React, { type CSSProperties, type ReactNode } from 'react';
import { readEffectiveBodyMotionLevel } from '../../utils/motionRuntime';
import { useGonaviTheme } from '../theme';

export type GonaviStatusKind =
  | 'connected'
  | 'running'
  | 'starting'
  | 'warning'
  | 'faulted'
  | 'idle';

export interface GonaviStatusPillProps {
  status: GonaviStatusKind;
  label?: ReactNode;
  size?: 'sm' | 'md';
  subtle?: boolean;
  title?: string;
  className?: string;
  style?: CSSProperties;
}

export const GonaviStatusPill: React.FC<GonaviStatusPillProps> = ({
  status,
  label,
  size = 'md',
  subtle = false,
  title,
  className,
  style,
}) => {
  const theme = useGonaviTheme();
  const isReducedMotion =
    theme.motionLevel === 'reduced' || readEffectiveBodyMotionLevel() === 'reduced';
  const shouldPulse = (status === 'running' || status === 'starting') && !isReducedMotion;

  return (
    <span
      className={[
        'gn-status-pill',
        size === 'sm' ? 'gn-status-pill--sm' : '',
        subtle ? 'gn-status-pill--subtle' : '',
        className,
      ].filter(Boolean).join(' ')}
      data-status={status}
      title={title}
      style={style}
    >
      <span
        className="gn-ui-pulse-dot gn-status-pill-dot"
        data-pulse={shouldPulse ? 'true' : 'false'}
        aria-hidden="true"
      />
      <span className="gn-status-pill-label">{label ?? status}</span>
    </span>
  );
};
