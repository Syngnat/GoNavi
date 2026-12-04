import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from 'antd';
import {
  CheckCircleFilled,
  CloseOutlined,
  CompassOutlined,
} from '@ant-design/icons';
import { useOptionalI18n } from '../../i18n/provider';
import { t as defaultTranslate } from '../../i18n';
import type { OverlayWorkbenchTheme } from '../../utils/overlayWorkbenchTheme';
import { APP_NESTED_MODAL_Z_INDEX } from '../../utils/overlayZIndex';
import type {
  OnboardingGuideMode,
  OnboardingGuideStepDef,
} from '../../utils/onboardingGuideCatalog';
import { OnboardingStepControls } from './OnboardingStepControls';
import { OnboardingStepVisual } from './OnboardingStepVisual';
import {
  computePopoverPlacement,
  type SpotlightTargetRect,
  useOnboardingTargetRect,
} from './useOnboardingTargetRect';
import './OnboardingGuideOverlay.css';

export interface OnboardingGuideOverlayProps {
  open: boolean;
  mode: OnboardingGuideMode;
  steps: readonly OnboardingGuideStepDef[];
  currentIndex: number;
  darkMode: boolean;
  overlayTheme: OverlayWorkbenchTheme;
  surfaceOpacity?: number;
  zIndex?: number;
  onStepChange: (index: number) => void;
  onSkip: () => void;
  onComplete: () => void;
}

const SPOTLIGHT_PADDING = 6;
const SPOTLIGHT_RADIUS = 10;
const DEFAULT_CARD_HEIGHT = 340;
const SPOTLIGHT_CARD_WIDTH = 408;
const SPOTLIGHT_CONTROLS_CARD_WIDTH = 464;
const CENTERED_CARD_WIDTH = 548;

const applySurfaceOpacity = (token: string, surfaceOpacity: number): string => {
  const normalized = Math.min(1, Math.max(0.1, surfaceOpacity));
  if (normalized >= 0.999) return token;
  return token.replace(
    /rgba\(\s*([^)]+?)\s*,\s*([0-9]*\.?[0-9]+)\s*\)/g,
    (_, channels: string, alpha: string) =>
      `rgba(${channels}, ${Number((Number(alpha) * normalized).toFixed(3))})`,
  );
};

const padSpotlightRect = (rect: SpotlightTargetRect | null): SpotlightTargetRect | null => {
  if (!rect) return null;
  return {
    top: Math.max(0, rect.top - SPOTLIGHT_PADDING),
    left: Math.max(0, rect.left - SPOTLIGHT_PADDING),
    width: rect.width + SPOTLIGHT_PADDING * 2,
    height: rect.height + SPOTLIGHT_PADDING * 2,
  };
};

export const OnboardingGuideOverlay: React.FC<OnboardingGuideOverlayProps> = ({
  open,
  mode,
  steps,
  currentIndex,
  darkMode,
  overlayTheme,
  surfaceOpacity = 1,
  zIndex = APP_NESTED_MODAL_Z_INDEX,
  onStepChange,
  onSkip,
  onComplete,
}) => {
  const t = useOptionalI18n()?.t ?? defaultTranslate;
  const maskId = useId();
  const cardRef = useRef<HTMLDivElement | null>(null);
  const clampedIndex = Math.min(Math.max(0, currentIndex), Math.max(0, steps.length - 1));
  const step = steps[clampedIndex];
  const rawTargetRect = useOnboardingTargetRect(open, step?.targetSelectors);
  const targetRect = padSpotlightRect(rawTargetRect);
  const isLastStep = clampedIndex >= steps.length - 1;
  const cardWidth = targetRect
    ? (step?.controlPreset ? SPOTLIGHT_CONTROLS_CARD_WIDTH : SPOTLIGHT_CARD_WIDTH)
    : CENTERED_CARD_WIDTH;
  const [measuredHeight, setMeasuredHeight] = useState(DEFAULT_CARD_HEIGHT);
  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const syncViewport = () => {
      setViewport({
        width: window.innerWidth || 1280,
        height: window.innerHeight || 800,
      });
    };
    syncViewport();
    window.addEventListener('resize', syncViewport);
    return () => window.removeEventListener('resize', syncViewport);
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !cardRef.current) return;
    const node = cardRef.current;
    const syncHeight = () => {
      const nextHeight = Math.round(node.getBoundingClientRect().height);
      if (nextHeight > 0 && Math.abs(nextHeight - measuredHeight) > 4) {
        setMeasuredHeight(nextHeight);
      }
    };
    syncHeight();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(syncHeight);
    observer.observe(node);
    return () => observer.disconnect();
  }, [open, clampedIndex, targetRect, measuredHeight, step?.controlPreset]);

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onSkip();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        if (isLastStep) {
          onComplete();
        } else {
          onStepChange(clampedIndex + 1);
        }
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        if (clampedIndex > 0) {
          onStepChange(clampedIndex - 1);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, clampedIndex, isLastStep, onComplete, onSkip, onStepChange]);

  if (!open || !step) {
    return null;
  }

  const effectiveWidth = Math.min(cardWidth, Math.max(280, viewport.width - 32));
  const position = computePopoverPlacement(
    targetRect,
    { width: effectiveWidth, height: measuredHeight },
    viewport,
    step.preferredPlacement ?? 'bottom',
  );
  const bodyColor = darkMode ? 'rgba(255,255,255,0.84)' : '#334155';
  const showVisual =
    step.visual === 'welcome'
    || step.visual === 'shortcuts-replay'
    || (!targetRect && !step.controlPreset)
    || (!targetRect && step.visual === 'connection-profiles');

  const content = (
    <div
      className="gn-onboarding-root"
      style={{ zIndex }}
      role="dialog"
      aria-modal="true"
      aria-label={t(step.titleKey)}
      data-onboarding-overlay="true"
      data-onboarding-step={step.id}
      data-onboarding-mode={targetRect ? 'spotlight' : 'centered'}
    >
      {targetRect ? (
        <>
          <svg className="gn-onboarding-backdrop-svg" aria-hidden="true">
            <defs>
              <mask id={maskId}>
                <rect x="0" y="0" width="100%" height="100%" fill="#ffffff" />
                <rect
                  x={targetRect.left}
                  y={targetRect.top}
                  width={targetRect.width}
                  height={targetRect.height}
                  rx={SPOTLIGHT_RADIUS}
                  ry={SPOTLIGHT_RADIUS}
                  fill="#000000"
                />
              </mask>
            </defs>
            <rect
              x="0"
              y="0"
              width="100%"
              height="100%"
              fill="rgba(15, 23, 42, 0.56)"
              mask={`url(#${maskId})`}
            />
          </svg>
          <div
            className="gn-onboarding-spotlight-ring"
            style={{
              top: targetRect.top,
              left: targetRect.left,
              width: targetRect.width,
              height: targetRect.height,
            }}
          />
        </>
      ) : (
        <div className="gn-onboarding-backdrop-dim" />
      )}

      <div
        ref={cardRef}
        className="gn-onboarding-card"
        style={{
          top: position.top,
          left: position.left,
          width: effectiveWidth,
          border: applySurfaceOpacity(overlayTheme.shellBorder, surfaceOpacity),
          background: applySurfaceOpacity(overlayTheme.shellBg, surfaceOpacity),
          boxShadow: applySurfaceOpacity(overlayTheme.shellShadow, surfaceOpacity),
          backdropFilter: overlayTheme.shellBackdropFilter,
          color: overlayTheme.titleText,
        }}
      >
        <div className="gn-onboarding-card-header">
          <div className="gn-onboarding-header-left">
            <span
              className="gn-onboarding-mode-badge"
              style={{
                background: overlayTheme.iconBg,
                color: overlayTheme.iconColor,
              }}
            >
              <CompassOutlined />
              {t(
                mode === 'whats-new'
                  ? 'onboarding.guide.badge.whats_new'
                  : 'onboarding.guide.badge.full',
              )}
            </span>
            <span className="gn-onboarding-counter" style={{ color: overlayTheme.mutedText }}>
              {clampedIndex + 1} / {steps.length}
            </span>
          </div>
          <button
            type="button"
            className="gn-onboarding-close-btn"
            style={{ color: overlayTheme.mutedText }}
            aria-label={t('onboarding.guide.action.skip')}
            onClick={onSkip}
          >
            <span>{t('onboarding.guide.action.skip')}</span>
            <CloseOutlined />
          </button>
        </div>

        <h3 className="gn-onboarding-title" style={{ color: overlayTheme.titleText }}>
          {t(step.titleKey)}
        </h3>
        <p className="gn-onboarding-desc" style={{ color: bodyColor }}>
          {t(step.descriptionKey)}
        </p>

        {showVisual && <OnboardingStepVisual visual={step.visual} />}

        <ul className="gn-onboarding-bullets">
          {step.bulletKeys.map((bulletKey) => (
            <li key={bulletKey} className="gn-onboarding-bullet-item" style={{ color: bodyColor }}>
              <CheckCircleFilled
                className="gn-onboarding-bullet-icon"
                style={{ color: overlayTheme.iconColor }}
              />
              <span>{t(bulletKey)}</span>
            </li>
          ))}
        </ul>

        {step.controlPreset && (
          <OnboardingStepControls
            preset={step.controlPreset}
            darkMode={darkMode}
            overlayTheme={overlayTheme}
          />
        )}

        <div className="gn-onboarding-footer">
          <div className="gn-onboarding-dots" role="tablist" aria-label={t('onboarding.guide.progress.aria')}>
            {steps.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                className="gn-onboarding-dot"
                data-active={idx === clampedIndex ? 'true' : 'false'}
                aria-label={`${idx + 1} / ${steps.length}`}
                onClick={() => onStepChange(idx)}
              />
            ))}
          </div>
          <div className="gn-onboarding-footer-actions">
            {clampedIndex > 0 && (
              <Button size="small" onClick={() => onStepChange(clampedIndex - 1)}>
                {t('onboarding.guide.action.prev')}
              </Button>
            )}
            <Button
              size="small"
              type="primary"
              onClick={isLastStep ? onComplete : () => onStepChange(clampedIndex + 1)}
            >
              {t(
                isLastStep
                  ? 'onboarding.guide.action.finish'
                  : 'onboarding.guide.action.next',
              )}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(content, document.body);
  }
  return content;
};

export default OnboardingGuideOverlay;
