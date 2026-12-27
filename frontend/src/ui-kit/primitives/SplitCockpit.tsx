import React, { useState, type CSSProperties, type Key, type ReactNode } from 'react';

export interface GonaviSplitCockpitProps {
  master: ReactNode;
  detail?: ReactNode;
  /** Identifies the active detail target; changing it triggers a smooth detail stage transition. */
  detailKey?: Key | null;
  /** Desktop master column width in px or CSS length (defaults to 320). */
  masterWidth?: number | string;
  /** Enables a compact inspector collapse/expand toggle button. */
  collapsibleDetail?: boolean;
  /** Controlled collapsed state when `collapsibleDetail` is enabled. */
  detailCollapsed?: boolean;
  /** Initial collapsed state in uncontrolled mode when `collapsibleDetail` is enabled. */
  defaultDetailCollapsed?: boolean;
  /** Invoked whenever detail collapsed state toggles. */
  onDetailCollapsedChange?: (collapsed: boolean) => void;
  /** Accessible label for the collapse toggle button. */
  collapseToggleLabel?: string;
  /** Fallback content shown inside the detail pane when `detail` is null or undefined. */
  emptyDetail?: ReactNode;
  className?: string;
  masterClassName?: string;
  detailClassName?: string;
  style?: CSSProperties;
}

export const GonaviSplitCockpit: React.FC<GonaviSplitCockpitProps> = ({
  master,
  detail,
  detailKey,
  masterWidth = 320,
  collapsibleDetail = false,
  detailCollapsed,
  defaultDetailCollapsed = false,
  onDetailCollapsedChange,
  collapseToggleLabel = 'Toggle detail panel',
  emptyDetail,
  className,
  masterClassName,
  detailClassName,
  style,
}) => {
  const [internalCollapsed, setInternalCollapsed] = useState(defaultDetailCollapsed);
  const isCollapsed = collapsibleDetail
    ? (detailCollapsed !== undefined ? detailCollapsed : internalCollapsed)
    : false;

  const resolvedMasterWidth = typeof masterWidth === 'number' ? `${masterWidth}px` : masterWidth;
  const stageKey = detailKey !== undefined && detailKey !== null ? String(detailKey) : '__empty__';
  const hasDetailContent = detail !== undefined && detail !== null;

  const handleToggleCollapse = () => {
    const next = !isCollapsed;
    if (detailCollapsed === undefined) {
      setInternalCollapsed(next);
    }
    onDetailCollapsedChange?.(next);
  };

  const mergedStyle: CSSProperties = {
    ...style,
    ['--gn-cockpit-master-width' as string]: resolvedMasterWidth,
  };

  return (
    <div
      className={['gn-split-cockpit', className].filter(Boolean).join(' ')}
      data-detail-collapsed={isCollapsed ? 'true' : 'false'}
      style={mergedStyle}
    >
      {collapsibleDetail && (
        <button
          type="button"
          className="gn-split-cockpit-toggle gn-ui-pressable"
          aria-expanded={!isCollapsed}
          aria-label={collapseToggleLabel}
          title={collapseToggleLabel}
          onClick={handleToggleCollapse}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <rect x="2" y="2.5" width="12" height="11" rx="2" stroke="currentColor" strokeWidth="1.4" />
            <line x1="9.5" y1="3" x2="9.5" y2="13" stroke="currentColor" strokeWidth="1.4" />
          </svg>
        </button>
      )}
      <aside className={['gn-split-cockpit-master', masterClassName].filter(Boolean).join(' ')}>
        {master}
      </aside>
      <section className={['gn-split-cockpit-detail', detailClassName].filter(Boolean).join(' ')}>
        <div
          key={stageKey}
          className="gn-split-cockpit-detail-stage gn-ui-enter"
          data-detail-key={stageKey}
        >
          {hasDetailContent ? (
            detail
          ) : (
            emptyDetail !== undefined && (
              <div className="gn-split-cockpit-empty">{emptyDetail}</div>
            )
          )}
        </div>
      </section>
    </div>
  );
};
