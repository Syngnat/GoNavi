import React, { useMemo, type CSSProperties, type ReactNode } from 'react';

export type GonaviMetricTone = 'default' | 'accent' | 'success' | 'info' | 'warning' | 'danger';

export interface GonaviMetricTileProps {
  label: ReactNode;
  value: ReactNode;
  delta?: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
  tone?: GonaviMetricTone;
  sparkline?: ReadonlyArray<number>;
  compact?: boolean;
  className?: string;
  style?: CSSProperties;
}

export interface GonaviSparklineGeometry {
  linePath: string;
  areaPath: string;
}

export function buildSparklinePath(
  points: ReadonlyArray<number> | undefined,
  width = 68,
  height = 24,
): GonaviSparklineGeometry | null {
  if (!points || points.length < 2) return null;
  const finite = points.filter((point) => Number.isFinite(point));
  if (finite.length < 2) return null;

  let min = finite[0];
  let max = finite[0];
  for (let i = 1; i < finite.length; i += 1) {
    if (finite[i] < min) min = finite[i];
    if (finite[i] > max) max = finite[i];
  }

  const pad = 2;
  const usableHeight = Math.max(height - pad * 2, 1);
  const range = max - min;
  const stepX = width / (finite.length - 1);

  const coords = finite.map((val, idx) => {
    const x = Math.round(idx * stepX * 100) / 100;
    const normalizedY = range === 0 ? 0.5 : (val - min) / range;
    const y = Math.round((height - pad - normalizedY * usableHeight) * 100) / 100;
    return { x, y };
  });

  const lineSegments = coords.map((pt, idx) => `${idx === 0 ? 'M' : 'L'}${pt.x},${pt.y}`);
  const linePath = lineSegments.join(' ');
  const first = coords[0];
  const last = coords[coords.length - 1];
  const areaPath = `${linePath} L${last.x},${height} L${first.x},${height} Z`;

  return { linePath, areaPath };
}

export const GonaviMetricTile: React.FC<GonaviMetricTileProps> = ({
  label,
  value,
  delta,
  hint,
  icon,
  tone = 'default',
  sparkline,
  compact = false,
  className,
  style,
}) => {
  const sparkWidth = compact ? 56 : 68;
  const sparkHeight = compact ? 20 : 24;
  const geometry = useMemo(
    () => buildSparklinePath(sparkline, sparkWidth, sparkHeight),
    [sparkHeight, sparkWidth, sparkline],
  );

  return (
    <div
      className={[
        'gn-metric-tile',
        compact ? 'gn-metric-tile--compact' : '',
        className,
      ].filter(Boolean).join(' ')}
      data-tone={tone}
      style={style}
    >
      <div className="gn-metric-tile-top">
        <span className="gn-metric-tile-label">{label}</span>
        {icon && <span className="gn-metric-tile-icon" aria-hidden="true">{icon}</span>}
      </div>
      <div className="gn-metric-tile-main">
        <div className="gn-metric-tile-value">{value}</div>
        {geometry && (
          <svg
            className="gn-metric-sparkline"
            width={sparkWidth}
            height={sparkHeight}
            viewBox={`0 0 ${sparkWidth} ${sparkHeight}`}
            aria-hidden="true"
          >
            <path className="gn-metric-sparkline-area" d={geometry.areaPath} />
            <path className="gn-metric-sparkline-line" d={geometry.linePath} />
          </svg>
        )}
      </div>
      {(delta !== undefined || hint !== undefined) && (
        <div className="gn-metric-tile-meta">
          {delta !== undefined && delta !== null && (
            <span className="gn-metric-tile-delta">{delta}</span>
          )}
          {hint !== undefined && hint !== null && (
            <span className="gn-metric-tile-hint">{hint}</span>
          )}
        </div>
      )}
    </div>
  );
};
