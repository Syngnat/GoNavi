import React, {
  useRef,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';

export type GonaviSurfaceCardVariant = 'flat' | 'elevated' | 'interactive' | 'selected';

export interface GonaviSurfaceCardProps {
  variant?: GonaviSurfaceCardVariant;
  header?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  footer?: ReactNode;
  compact?: boolean;
  disabled?: boolean;
  selected?: boolean;
  onClick?: (event: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>) => void;
  ariaLabel?: string;
  className?: string;
  bodyClassName?: string;
  style?: CSSProperties;
  children?: ReactNode;
}

export const GonaviSurfaceCard: React.FC<GonaviSurfaceCardProps> = ({
  variant,
  header,
  subtitle,
  actions,
  footer,
  compact = false,
  disabled = false,
  selected,
  onClick,
  ariaLabel,
  className,
  bodyClassName,
  style,
  children,
}) => {
  const actionsRef = useRef<HTMLDivElement>(null);
  const resolvedVariant: GonaviSurfaceCardVariant = variant
    ?? (selected ? 'selected' : onClick ? 'interactive' : 'flat');
  const isInteractive = Boolean(onClick) || resolvedVariant === 'interactive';
  const hasActions = actions !== undefined && actions !== null;
  // Separate `[role="button"]` hit target from `actions` to avoid nested interactive controls (WCAG 4.1.2).
  const useSplitHitTarget = Boolean(onClick) && hasActions;
  const resolvedAriaPressed = onClick
    ? (selected !== undefined ? selected : resolvedVariant === 'selected' ? true : undefined)
    : undefined;
  const resolvedAriaLabel = ariaLabel ?? (typeof header === 'string' ? header : undefined);

  const handleCardClick = (event: MouseEvent<HTMLElement>) => {
    if (disabled || !onClick) return;
    if (actionsRef.current?.contains(event.target as Node)) return;
    onClick(event);
  };

  const handleHitClick = (event: MouseEvent<HTMLElement>) => {
    event.stopPropagation();
    if (disabled || !onClick) return;
    onClick(event);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (disabled || !onClick || event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onClick(event);
    }
  };

  const classes = [
    'gn-surface-card',
    `gn-surface-card--${resolvedVariant}`,
    compact ? 'gn-surface-card--compact' : '',
    useSplitHitTarget ? 'gn-surface-card--split-hit' : '',
    isInteractive && !disabled ? 'gn-ui-pressable' : '',
    className,
  ].filter(Boolean).join(' ');

  return (
    <div
      className={classes}
      data-variant={resolvedVariant}
      data-disabled={disabled ? 'true' : undefined}
      role={onClick && !useSplitHitTarget ? 'button' : undefined}
      tabIndex={onClick && !useSplitHitTarget ? (disabled ? -1 : 0) : undefined}
      aria-label={!useSplitHitTarget ? ariaLabel : undefined}
      aria-disabled={onClick && !useSplitHitTarget && disabled ? true : undefined}
      aria-pressed={!useSplitHitTarget ? resolvedAriaPressed : undefined}
      onClick={onClick ? handleCardClick : undefined}
      onKeyDown={onClick && !useSplitHitTarget ? handleKeyDown : undefined}
      style={style}
    >
      {useSplitHitTarget && (
        <div
          className="gn-surface-card-hit"
          role="button"
          tabIndex={disabled ? -1 : 0}
          aria-label={resolvedAriaLabel}
          aria-disabled={disabled || undefined}
          aria-pressed={resolvedAriaPressed}
          onClick={handleHitClick}
          onKeyDown={handleKeyDown}
        />
      )}
      {(header || subtitle || hasActions) && (
        <div className="gn-surface-card-header">
          <div className="gn-surface-card-heading">
            {header && <div className="gn-surface-card-title">{header}</div>}
            {subtitle && <div className="gn-surface-card-subtitle">{subtitle}</div>}
          </div>
          {hasActions && (
            <div
              ref={actionsRef}
              className="gn-surface-card-actions"
              onClick={(event) => event.stopPropagation()}
            >
              {actions}
            </div>
          )}
        </div>
      )}
      {children !== undefined && children !== null && (
        <div className={['gn-surface-card-body', bodyClassName].filter(Boolean).join(' ')}>
          {children}
        </div>
      )}
      {footer && <div className="gn-surface-card-footer">{footer}</div>}
    </div>
  );
};

export interface GonaviInspectorSectionItem {
  key?: string;
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}

export interface GonaviInspectorSectionProps {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
  children?: ReactNode;
}

export const GonaviInspectorSection: React.FC<GonaviInspectorSectionProps> = ({
  title,
  description,
  actions,
  className,
  children,
}) => (
  <section className={['gn-inspector-section', className].filter(Boolean).join(' ')}>
    {(title || description || actions) && (
      <div className="gn-inspector-section-head">
        <div>
          {title && <div className="gn-inspector-section-title">{title}</div>}
          {description && <div className="gn-inspector-section-desc">{description}</div>}
        </div>
        {actions && <div className="gn-inspector-actions">{actions}</div>}
      </div>
    )}
    {children}
  </section>
);

export interface GonaviInspectorPanelProps {
  title?: ReactNode;
  subtitle?: ReactNode;
  badge?: ReactNode;
  header?: ReactNode;
  actions?: ReactNode;
  sections?: ReadonlyArray<GonaviInspectorSectionItem>;
  footer?: ReactNode;
  compact?: boolean;
  className?: string;
  bodyClassName?: string;
  style?: CSSProperties;
  children?: ReactNode;
}

export const GonaviInspectorPanel: React.FC<GonaviInspectorPanelProps> = ({
  title,
  subtitle,
  badge,
  header,
  actions,
  sections,
  footer,
  compact = false,
  className,
  bodyClassName,
  style,
  children,
}) => (
  <div
    className={[
      'gn-inspector-panel',
      compact ? 'gn-inspector-panel--compact' : '',
      className,
    ].filter(Boolean).join(' ')}
    style={style}
  >
    {(header || title || subtitle || badge || actions) && (
      <header className="gn-inspector-header">
        {header ?? (
          <div className="gn-surface-card-heading">
            <div className="gn-inspector-title-row">
              {title && <div className="gn-inspector-title">{title}</div>}
              {badge}
            </div>
            {subtitle && <div className="gn-inspector-subtitle">{subtitle}</div>}
          </div>
        )}
        {actions && <div className="gn-inspector-actions">{actions}</div>}
      </header>
    )}
    <div className={['gn-inspector-body', bodyClassName].filter(Boolean).join(' ')}>
      {sections?.map((section, index) => (
        <GonaviInspectorSection
          key={section.key ?? String(index)}
          title={section.title}
          description={section.description}
          actions={section.actions}
        >
          {section.children}
        </GonaviInspectorSection>
      ))}
      {children}
    </div>
    {footer && <footer className="gn-inspector-footer">{footer}</footer>}
  </div>
);
