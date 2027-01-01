import React, {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
} from 'react';
import { closeAnimatedElement, readEffectiveElementMotionLevel } from '../../utils/motionRuntime';

export interface GonaviCollapsibleGroupProps {
  title: ReactNode;
  subtitle?: ReactNode;
  badge?: ReactNode;
  actions?: ReactNode;
  /** Controlled open state. */
  open?: boolean;
  /** Initial open state when uncontrolled (defaults to true). */
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Optional shared accordion group name for native `<details name="...">`. */
  name?: string;
  disabled?: boolean;
  compact?: boolean;
  className?: string;
  contentClassName?: string;
  style?: CSSProperties;
  children?: ReactNode;
}

const CollapsibleChevron: React.FC = () => (
  <span className="gn-collapsible-chevron" aria-hidden="true">
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
      <path
        d="M4.25 2.5L7.75 6L4.25 9.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  </span>
);

function useDisclosureExitState(
  isOpen: boolean,
  gridRef: RefObject<HTMLDivElement>,
): { detailsOpen: boolean; isTransitioningOut: boolean } {
  const [isClosing, setIsClosing] = useState(false);
  const closeSeqRef = useRef(0);
  const prevOpenRef = useRef(isOpen);

  const canProbeExit =
    Boolean(gridRef.current && typeof gridRef.current.getAnimations === 'function')
    && readEffectiveElementMotionLevel(gridRef.current) !== 'reduced';
  const holdOpenOnCloseCommit = prevOpenRef.current && !isOpen && canProbeExit;
  const detailsOpen = isOpen || isClosing || holdOpenOnCloseCommit;

  useLayoutEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = isOpen;

    if (isOpen) {
      closeSeqRef.current += 1;
      gridRef.current?.removeAttribute('data-closing');
      if (isClosing) setIsClosing(false);
      return;
    }

    if (!wasOpen) return;
    const gridEl = gridRef.current;
    if (
      !gridEl
      || typeof gridEl.getAnimations !== 'function'
      || readEffectiveElementMotionLevel(gridEl) === 'reduced'
    ) {
      setIsClosing(false);
      return;
    }

    const seq = ++closeSeqRef.current;
    if (gridEl.getAnimations().length === 0) {
      setIsClosing(false);
      return;
    }

    setIsClosing(true);
    void closeAnimatedElement(
      gridEl,
      () => {
        if (closeSeqRef.current === seq) setIsClosing(false);
      },
      260,
    );
  }, [gridRef, isClosing, isOpen]);

  return { detailsOpen, isTransitioningOut: isClosing || holdOpenOnCloseCommit };
}

export const GonaviCollapsibleGroup: React.FC<GonaviCollapsibleGroupProps> = ({
  title,
  subtitle,
  badge,
  actions,
  open,
  defaultOpen = true,
  onOpenChange,
  name,
  disabled = false,
  compact = false,
  className,
  contentClassName,
  style,
  children,
}) => {
  const isControlled = open !== undefined;
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const gridRef = useRef<HTMLDivElement>(null);
  const isOpen = isControlled ? open : internalOpen;
  const { detailsOpen, isTransitioningOut } = useDisclosureExitState(isOpen, gridRef);

  const handleSummaryClick = (event: MouseEvent<HTMLElement>) => {
    event.preventDefault();
    if (disabled) return;
    const nextOpen = !isOpen;
    if (!isControlled) setInternalOpen(nextOpen);
    onOpenChange?.(nextOpen);
  };

  const handleNativeToggle = (event: SyntheticEvent<HTMLDetailsElement>) => {
    const el = event.currentTarget;
    if (disabled) {
      if (el.open !== detailsOpen) el.open = detailsOpen;
      return;
    }
    if (isTransitioningOut) return;
    if (el.open !== isOpen) {
      const nextOpen = el.open;
      if (!isControlled) {
        setInternalOpen(nextOpen);
      } else {
        el.open = detailsOpen;
      }
      onOpenChange?.(nextOpen);
    }
  };

  const hasActions = actions !== undefined && actions !== null;

  return (
    <div className={['gn-collapsible-shell', className].filter(Boolean).join(' ')} style={style}>
      <details
        className={[
          'gn-collapsible-group',
          compact ? 'gn-collapsible-group--compact' : '',
        ].filter(Boolean).join(' ')}
        open={detailsOpen}
        data-open={isOpen ? 'true' : 'false'}
        onToggle={handleNativeToggle}
        {...(name ? ({ name } as Record<string, string>) : {})}
      >
        <summary
          className={[
            'gn-collapsible-summary',
            hasActions ? 'gn-collapsible-summary--with-actions' : '',
          ].filter(Boolean).join(' ')}
          tabIndex={disabled ? -1 : undefined}
          aria-expanded={isOpen}
          aria-disabled={disabled || undefined}
          onClick={handleSummaryClick}
        >
          <span className="gn-collapsible-lead">
            <CollapsibleChevron />
            <span className="gn-collapsible-title">{title}</span>
            {subtitle && <span className="gn-collapsible-subtitle">{subtitle}</span>}
          </span>
          {badge !== undefined && badge !== null && (
            <span className="gn-collapsible-trail">
              <span className="gn-collapsible-badge">{badge}</span>
            </span>
          )}
        </summary>
        <div
          ref={gridRef}
          className="gn-ui-disclosure-grid"
          data-open={isOpen ? 'true' : 'false'}
        >
          <div className="gn-ui-disclosure-inner">
            <div className={['gn-collapsible-content', contentClassName].filter(Boolean).join(' ')}>
              {children}
            </div>
          </div>
        </div>
      </details>
      {hasActions && <div className="gn-collapsible-actions">{actions}</div>}
    </div>
  );
};
