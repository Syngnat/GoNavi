import React, { type CSSProperties } from 'react';
import {
  useSlidingActiveIndicator,
  type UseSlidingActiveIndicatorOptions,
} from '../../hooks/useSlidingActiveIndicator';

export { useSlidingActiveIndicator };
export type { SlidingActiveIndicatorResult, SlidingIndicatorRect, UseSlidingActiveIndicatorOptions } from '../../hooks/useSlidingActiveIndicator';

export interface GonaviSlidingActivePillProps extends UseSlidingActiveIndicatorOptions {
  className?: string;
  style?: CSSProperties;
}

/**
 * Unified gliding active-highlight indicator primitive shared across host menus,
 * pill bars, tab strips, and plugin UI surfaces.
 * Automatically manages `[data-has-sliding-indicator="true"]` on the parent
 * container and cleans up cleanly on unmount so global flight fallback resumes.
 */
export const GonaviSlidingActivePill: React.FC<GonaviSlidingActivePillProps> = ({
  containerRef,
  activeSelector,
  deps,
  insetX,
  insetY,
  className,
  style,
}) => {
  const indicator = useSlidingActiveIndicator({
    containerRef,
    activeSelector,
    deps,
    insetX,
    insetY,
  });

  React.useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return undefined;
    }
    if (indicator.visible) {
      container.setAttribute('data-has-sliding-indicator', 'true');
    } else {
      container.removeAttribute('data-has-sliding-indicator');
    }
    return () => {
      container.removeAttribute('data-has-sliding-indicator');
    };
  }, [containerRef, indicator.visible]);

  if (!indicator.visible) {
    return null;
  }

  return (
    <span
      className={['gn-sliding-active-pill', className].filter(Boolean).join(' ')}
      data-sliding-animate={indicator.animate ? 'true' : 'false'}
      aria-hidden="true"
      style={{
        ...indicator.style,
        ...style,
      }}
    />
  );
};

export default GonaviSlidingActivePill;
