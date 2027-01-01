import React, { type CSSProperties, type ReactNode } from 'react';

export type GonaviSkeletonLayout = 'cards' | 'list' | 'inspector' | 'table';

export interface GonaviSkeletonStageProps {
  loading: boolean;
  rows?: number;
  layout?: GonaviSkeletonLayout;
  loadingLabel?: string;
  minHeight?: number | string;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
}

function resolveDefaultRows(layout: GonaviSkeletonLayout): number {
  switch (layout) {
    case 'cards':
      return 3;
    case 'inspector':
      return 3;
    case 'table':
      return 5;
    case 'list':
    default:
      return 4;
  }
}

function renderSkeletonItems(layout: GonaviSkeletonLayout, count: number): ReactNode {
  const indices = Array.from({ length: count }, (_, idx) => idx);

  if (layout === 'cards') {
    return (
      <div className="gn-skeleton-cards" aria-hidden="true">
        {indices.map((index) => (
          <div className="gn-skeleton-card-item" key={index}>
            <div className="gn-ui-shimmer gn-skeleton-bar gn-skeleton-bar--title" />
            <div className="gn-ui-shimmer gn-skeleton-bar" style={{ width: '92%' }} />
            <div className="gn-ui-shimmer gn-skeleton-bar" style={{ width: '64%' }} />
          </div>
        ))}
      </div>
    );
  }

  if (layout === 'inspector') {
    return (
      <div className="gn-skeleton-inspector" aria-hidden="true">
        <div className="gn-ui-shimmer gn-skeleton-bar gn-skeleton-bar--title" style={{ width: '46%' }} />
        {indices.map((index) => (
          <div key={index} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div className="gn-ui-shimmer gn-skeleton-bar" style={{ width: '32%' }} />
            <div className="gn-ui-shimmer gn-skeleton-bar" style={{ width: index % 2 === 0 ? '88%' : '72%' }} />
          </div>
        ))}
      </div>
    );
  }

  if (layout === 'table') {
    return (
      <div className="gn-skeleton-table" aria-hidden="true">
        {indices.map((index) => (
          <div className="gn-skeleton-table-row" key={index}>
            <div className="gn-ui-shimmer gn-skeleton-bar" style={{ width: '84%' }} />
            <div className="gn-ui-shimmer gn-skeleton-bar" style={{ width: '70%' }} />
            <div className="gn-ui-shimmer gn-skeleton-bar" style={{ width: '62%' }} />
            <div className="gn-ui-shimmer gn-skeleton-bar" style={{ width: '48%' }} />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="gn-skeleton-list" aria-hidden="true">
      {indices.map((index) => (
        <div className="gn-skeleton-list-item" key={index}>
          <div className="gn-ui-shimmer gn-skeleton-avatar" />
          <div style={{ flex: '1 1 auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div className="gn-ui-shimmer gn-skeleton-bar" style={{ width: index % 2 === 0 ? '54%' : '42%' }} />
            <div className="gn-ui-shimmer gn-skeleton-bar" style={{ width: '78%' }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export const GonaviSkeletonStage: React.FC<GonaviSkeletonStageProps> = ({
  loading,
  rows,
  layout = 'list',
  loadingLabel = '',
  minHeight,
  className,
  style,
  children,
}) => {
  const count = Math.max(1, Math.min(rows ?? resolveDefaultRows(layout), 16));
  const mergedStyle: CSSProperties = minHeight !== undefined ? { minHeight, ...style } : { ...style };

  return (
    <div
      className={['gn-skeleton-stage', className].filter(Boolean).join(' ')}
      aria-busy={loading}
      data-stage-state={loading ? 'loading' : 'ready'}
      data-layout={layout}
      style={mergedStyle}
    >
      <span className="gn-sr-only" role="status" aria-live="polite">
        {loading ? loadingLabel : ''}
      </span>
      {loading ? (
        renderSkeletonItems(layout, count)
      ) : (
        <div className="gn-skeleton-content gn-ui-enter">{children}</div>
      )}
    </div>
  );
};
