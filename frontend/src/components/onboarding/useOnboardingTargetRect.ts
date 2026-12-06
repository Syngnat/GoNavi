import { useEffect, useState } from 'react';
import type { OnboardingGuidePlacement } from '../../utils/onboardingGuideCatalog';

export interface SpotlightTargetRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface PopoverSize {
  width: number;
  height: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

export interface PopoverPosition {
  top: number;
  left: number;
  placement: OnboardingGuidePlacement | 'center';
}

const VIEWPORT_MARGIN = 16;
const TARGET_GAP = 14;
const TITLEBAR_SAFE_TOP = 38;

const clamp = (value: number, min: number, max: number): number => {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
};

export const computePopoverPlacement = (
  targetRect: SpotlightTargetRect | null,
  cardSize: PopoverSize,
  viewport: ViewportSize,
  preferredPlacement: OnboardingGuidePlacement = 'bottom',
): PopoverPosition => {
  const safeTop = Math.max(VIEWPORT_MARGIN, TITLEBAR_SAFE_TOP);
  const maxLeft = Math.max(VIEWPORT_MARGIN, viewport.width - cardSize.width - VIEWPORT_MARGIN);
  const maxTop = Math.max(safeTop, viewport.height - cardSize.height - VIEWPORT_MARGIN);

  if (!targetRect) {
    return {
      left: clamp(Math.round((viewport.width - cardSize.width) / 2), VIEWPORT_MARGIN, maxLeft),
      top: clamp(Math.round((viewport.height - cardSize.height) / 2), safeTop, maxTop),
      placement: 'center',
    };
  }

  const spaceBottom = viewport.height - (targetRect.top + targetRect.height) - VIEWPORT_MARGIN;
  const spaceTop = targetRect.top - safeTop;
  const spaceRight = viewport.width - (targetRect.left + targetRect.width) - VIEWPORT_MARGIN;
  const spaceLeft = targetRect.left - VIEWPORT_MARGIN;

  const order: OnboardingGuidePlacement[] = Array.from(
    new Set<OnboardingGuidePlacement>([preferredPlacement, 'bottom', 'top', 'right', 'left']),
  );

  const fits = (side: OnboardingGuidePlacement): boolean => {
    switch (side) {
      case 'bottom':
        return spaceBottom >= cardSize.height + TARGET_GAP;
      case 'top':
        return spaceTop >= cardSize.height + TARGET_GAP;
      case 'right':
        return spaceRight >= cardSize.width + TARGET_GAP;
      case 'left':
        return spaceLeft >= cardSize.width + TARGET_GAP;
    }
  };

  const chosen = order.find(fits) ?? preferredPlacement;
  const centerX = targetRect.left + targetRect.width / 2 - cardSize.width / 2;
  const centerY = targetRect.top + targetRect.height / 2 - cardSize.height / 2;

  switch (chosen) {
    case 'bottom':
      return {
        placement: 'bottom',
        left: clamp(Math.round(centerX), VIEWPORT_MARGIN, maxLeft),
        top: clamp(Math.round(targetRect.top + targetRect.height + TARGET_GAP), safeTop, maxTop),
      };
    case 'top':
      return {
        placement: 'top',
        left: clamp(Math.round(centerX), VIEWPORT_MARGIN, maxLeft),
        top: clamp(Math.round(targetRect.top - cardSize.height - TARGET_GAP), safeTop, maxTop),
      };
    case 'right':
      return {
        placement: 'right',
        left: clamp(Math.round(targetRect.left + targetRect.width + TARGET_GAP), VIEWPORT_MARGIN, maxLeft),
        top: clamp(Math.round(centerY), safeTop, maxTop),
      };
    case 'left':
      return {
        placement: 'left',
        left: clamp(Math.round(targetRect.left - cardSize.width - TARGET_GAP), VIEWPORT_MARGIN, maxLeft),
        top: clamp(Math.round(centerY), safeTop, maxTop),
      };
  }
};

const resolveVisibleTargetElement = (
  selectors?: readonly string[],
): { element: HTMLElement; rect: SpotlightTargetRect } | null => {
  if (typeof document === 'undefined' || typeof window === 'undefined' || !selectors?.length) {
    return null;
  }
  const vw = window.innerWidth || 0;
  const vh = window.innerHeight || 0;
  for (const selector of selectors) {
    const el = document.querySelector<HTMLElement>(selector);
    if (!el) continue;
    const style = window.getComputedStyle?.(el);
    if (style && (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0')) {
      continue;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= vw || rect.top >= vh) {
      continue;
    }
    return {
      element: el,
      rect: {
        top: Math.max(0, Math.round(rect.top)),
        left: Math.max(0, Math.round(rect.left)),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      },
    };
  }
  return null;
};

export const useOnboardingTargetRect = (
  open: boolean,
  targetSelectors?: readonly string[],
): SpotlightTargetRect | null => {
  const [targetRect, setTargetRect] = useState<SpotlightTargetRect | null>(null);
  const selectorKey = targetSelectors?.join('|') ?? '';

  useEffect(() => {
    if (!open || !targetSelectors?.length || typeof window === 'undefined') {
      setTargetRect(null);
      return;
    }

    let resizeObserver: ResizeObserver | undefined;
    const update = () => {
      const found = resolveVisibleTargetElement(targetSelectors);
      if (!found) {
        setTargetRect(null);
        return;
      }
      setTargetRect((prev) => {
        if (
          prev
          && prev.top === found.rect.top
          && prev.left === found.rect.left
          && prev.width === found.rect.width
          && prev.height === found.rect.height
        ) {
          return prev;
        }
        return found.rect;
      });
      if (typeof ResizeObserver !== 'undefined' && resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver.observe(found.element);
      }
    };

    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(update);
    }

    update();
    const rafId = typeof window.requestAnimationFrame === 'function'
      ? window.requestAnimationFrame(update)
      : undefined;
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);

    return () => {
      if (rafId !== undefined && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(rafId);
      }
      resizeObserver?.disconnect();
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open, selectorKey, targetSelectors]);

  return targetRect;
};
