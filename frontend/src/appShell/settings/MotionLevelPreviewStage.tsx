import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { I18nParams } from '../../i18n/types';
import type { AppearanceMotionLevel } from '../../types/appearanceMotion';
import { isDocumentHidden, subscribeDocumentVisibility } from '../../utils/documentVisibilityPause';
import { useSettingsCenterWorkbenchActive } from '../../components/settings/SettingsCenterWorkbenchBridge';
import { GonaviSlidingActivePill } from '../../ui-kit/primitives/SlidingActivePill';
import './motionLevelPreview.css';

export type MotionPreviewTranslateFn = (key: string, params?: I18nParams) => string;

interface TierVisualMeta {
  durMetric: string;
  travelMetric: string;
  curvePath: string;
  beadDurationMs: number;
  curveTitleKey: string;
  curveTitleFallback: string;
  curveDescKey: string;
  curveDescFallback: string;
}

const TIER_VISUAL_META: Record<AppearanceMotionLevel, TierVisualMeta> = {
  fluid: {
    durMetric: '280ms',
    travelMetric: '14px · 0.945',
    curvePath: 'M 4 22 C 22 22, 34 1, 56 4.5 C 70 7.5, 78 6.5, 92 7',
    beadDurationMs: 880,
    curveTitleKey: 'app.theme.appearance.motion_level.curve_fluid_title',
    curveTitleFallback: 'Fluid · Spring curve',
    curveDescKey: 'app.theme.appearance.motion_level.curve_fluid_desc',
    curveDescFallback: 'Gliding menus, spring popups & tactile press recoil',
  },
  snappy: {
    durMetric: '150ms',
    travelMetric: '5px · 0.975',
    curvePath: 'M 4 22 C 15 9, 32 7, 92 7',
    beadDurationMs: 480,
    curveTitleKey: 'app.theme.appearance.motion_level.curve_snappy_title',
    curveTitleFallback: 'Snappy · Crisp ease-out',
    curveDescKey: 'app.theme.appearance.motion_level.curve_snappy_desc',
    curveDescFallback: 'Tighter travel with zero overshoot for rapid switching',
  },
  reduced: {
    durMetric: '1ms',
    travelMetric: '0px · 1.000',
    curvePath: 'M 4 22 L 12 22 L 12 7 L 92 7',
    beadDurationMs: 1,
    curveTitleKey: 'app.theme.appearance.motion_level.curve_reduced_title',
    curveTitleFallback: 'Reduced · Instant & accessible',
    curveDescKey: 'app.theme.appearance.motion_level.curve_reduced_desc',
    curveDescFallback: 'Removes spatial travel while preserving clear visual states',
  },
};

const NAV_ITEMS = [
  { key: 'general', labelKey: 'app.theme.appearance.motion_level.nav_general', fallback: 'General', tag: 'Glide Active' },
  { key: 'performance', labelKey: 'app.theme.appearance.motion_level.nav_performance', fallback: 'Performance', tag: 'GPU Composited' },
  { key: 'ai_mcp', labelKey: 'app.theme.appearance.motion_level.nav_ai_mcp', fallback: 'AI & MCP', tag: 'Keep-Alive' },
  { key: 'plugins', labelKey: 'app.theme.appearance.motion_level.nav_plugins', fallback: 'Plugins', tag: 'Unified UI-Kit' },
] as const;

interface StageState {
  navIndex: number;
  paneDir: 'down' | 'up';
  tabIndex: number;
  popoverOpen: boolean;
  beatNonce: number;
}

const INITIAL_STAGE_STATE: StageState = {
  navIndex: 0,
  paneDir: 'down',
  tabIndex: 0,
  popoverOpen: false,
  beatNonce: 0,
};

const advanceStageBeat = (prev: StageState): StageState => {
  const next = (prev.navIndex + 1) % NAV_ITEMS.length;
  return {
    navIndex: next,
    paneDir: next >= prev.navIndex ? 'down' : 'up',
    tabIndex: next % 2,
    popoverOpen: next === 2,
    beatNonce: prev.beatNonce + 1,
  };
};

const tr = (t: MotionPreviewTranslateFn, key: string, fallback: string): string => {
  const value = t(key, { defaultValue: fallback });
  return value === key ? fallback : value;
};

function useMotionCurveBead(
  pathRef: React.RefObject<SVGPathElement>,
  dotRef: React.RefObject<SVGCircleElement>,
  level: AppearanceMotionLevel,
  beatNonce: number,
  active: boolean,
): void {
  useEffect(() => {
    if (!active) return undefined;
    const pathEl = pathRef.current;
    const dotEl = dotRef.current;
    if (!pathEl || !dotEl || typeof pathEl.getTotalLength !== 'function' || typeof pathEl.getPointAtLength !== 'function') {
      return undefined;
    }
    let totalLen = 0;
    try {
      totalLen = pathEl.getTotalLength();
    } catch {
      return undefined;
    }
    if (!Number.isFinite(totalLen) || totalLen <= 0) return undefined;

    const duration = TIER_VISUAL_META[level].beadDurationMs;
    if (level === 'reduced' || duration <= 1 || typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      try {
        const endPt = pathEl.getPointAtLength(totalLen);
        dotEl.setAttribute('cx', String(endPt.x));
        dotEl.setAttribute('cy', String(endPt.y));
      } catch { /* ignore hidden SVG */ }
      return undefined;
    }

    let rafId: number | null = null;
    const start = performance.now();
    const step = (now: number) => {
      const progress = Math.max(0, Math.min(1, (now - start) / duration));
      try {
        const pt = pathEl.getPointAtLength(totalLen * progress);
        dotEl.setAttribute('cx', pt.x.toFixed(1));
        dotEl.setAttribute('cy', pt.y.toFixed(1));
      } catch {
        rafId = null;
        return;
      }
      if (progress < 1) {
        rafId = window.requestAnimationFrame(step);
      } else {
        rafId = null;
      }
    };
    rafId = window.requestAnimationFrame(step);
    return () => {
      if (rafId !== null && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [active, beatNonce, dotRef, level, pathRef]);
}

const MotionPreviewHeader: React.FC<{
  effectiveLevel: AppearanceMotionLevel;
  tabIndex: number;
  popoverOpen: boolean;
  onSelectTab: (idx: number) => void;
  onTogglePopover: () => void;
  onReplay: () => void;
  t: MotionPreviewTranslateFn;
}> = ({ effectiveLevel, tabIndex, popoverOpen, onSelectTab, onTogglePopover, onReplay, t }) => {
  const tabsRef = useRef<HTMLDivElement>(null);
  const title = tr(t, 'app.theme.appearance.motion_level.stage_title', 'GoNavi Motion Preview');
  const tabLabels = [
    tr(t, 'app.theme.appearance.motion_level.tab_query', 'SQL Query'),
    tr(t, 'app.theme.appearance.motion_level.tab_result', 'Results'),
  ];

  return (
    <div className="gn-motion-stage-head">
      <div className="gn-motion-stage-brand">
        <span className="gn-motion-stage-dot is-red" aria-hidden="true" />
        <span className="gn-motion-stage-dot is-amber" aria-hidden="true" />
        <span className="gn-motion-stage-dot is-green" aria-hidden="true" />
        <span className="gn-motion-stage-title">{title}</span>
      </div>
      <div className="gn-motion-stage-head-right">
        <div ref={tabsRef} className="gn-motion-stage-tabs" role="group" aria-label={title}>
          <GonaviSlidingActivePill
            containerRef={tabsRef}
            activeSelector=".gn-motion-stage-tab.is-active"
            deps={[tabIndex, effectiveLevel]}
            className="gn-motion-stage-tab-pill"
          />
          {tabLabels.map((label, idx) => (
            <button
              key={label}
              type="button"
              aria-pressed={tabIndex === idx}
              className={`gn-motion-stage-tab${tabIndex === idx ? ' is-active' : ''}`}
              onClick={() => onSelectTab(idx)}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="gn-motion-stage-btn"
          data-motion-preview-popover-toggle="true"
          aria-expanded={popoverOpen}
          onClick={onTogglePopover}
        >
          {tr(t, 'app.theme.appearance.motion_level.menu_trigger', 'Menu')} ▾
        </button>
        <button type="button" className="gn-motion-stage-btn" data-motion-preview-replay="true" onClick={onReplay}>
          {tr(t, 'app.theme.appearance.motion_level.replay', 'Replay')}
        </button>
      </div>
    </div>
  );
};

const MotionPreviewBody: React.FC<{
  idPrefix: string;
  effectiveLevel: AppearanceMotionLevel;
  stage: StageState;
  meta: TierVisualMeta;
  onSelectNav: (idx: number) => void;
  onClosePopover: () => void;
  t: MotionPreviewTranslateFn;
}> = ({ idPrefix, effectiveLevel, stage, meta, onSelectNav, onClosePopover, t }) => {
  const navRef = useRef<HTMLDivElement>(null);
  const activeNav = NAV_ITEMS[stage.navIndex] ?? NAV_ITEMS[0];
  const activeTabId = `${idPrefix}-tab-${activeNav.key}`;
  const activePanelId = `${idPrefix}-panel`;

  return (
    <div className="gn-motion-stage-body">
      <div className="gn-motion-stage-sidebar">
        <div
          ref={navRef}
          className="gn-motion-stage-nav"
          role="tablist"
          aria-orientation="vertical"
          aria-label={tr(t, 'app.theme.appearance.motion_level.stage_title', 'GoNavi Motion Preview')}
        >
          <GonaviSlidingActivePill
            containerRef={navRef}
            activeSelector=".gn-motion-stage-nav-item.is-active"
            deps={[stage.navIndex, effectiveLevel]}
            className="gn-motion-stage-nav-pill"
          />
          {NAV_ITEMS.map((item, idx) => (
            <button
              key={item.key}
              id={`${idPrefix}-tab-${item.key}`}
              type="button"
              role="tab"
              aria-selected={stage.navIndex === idx}
              aria-controls={activePanelId}
              data-motion-preview-nav={item.key}
              className={`gn-motion-stage-nav-item${stage.navIndex === idx ? ' is-active' : ''}`}
              onClick={() => onSelectNav(idx)}
            >
              <span className="gn-motion-stage-nav-label">{tr(t, item.labelKey, item.fallback)}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="gn-motion-stage-pane-wrap">
        <div
          key={`${activeNav.key}-${stage.beatNonce}`}
          id={activePanelId}
          role="tabpanel"
          aria-labelledby={activeTabId}
          className="gn-motion-stage-pane"
          data-pane-dir={stage.paneDir}
        >
          <div className="gn-motion-stage-pane-head">
            <span className="gn-motion-stage-pane-title">{tr(t, activeNav.labelKey, activeNav.fallback)}</span>
            <span className="gn-motion-stage-pill-tag">{activeNav.tag}</span>
          </div>
          <div className="gn-motion-stage-metrics">
            <div className="gn-motion-stage-metric">
              <div className="gn-motion-stage-metric-label">
                {tr(t, 'app.theme.appearance.motion_level.metric_duration', 'Glide Duration')}
              </div>
              <div className="gn-motion-stage-metric-value">{meta.durMetric}</div>
            </div>
            <div className="gn-motion-stage-metric">
              <div className="gn-motion-stage-metric-label">
                {tr(t, 'app.theme.appearance.motion_level.metric_travel', 'Travel / Scale')}
              </div>
              <div className="gn-motion-stage-metric-value">{meta.travelMetric}</div>
            </div>
          </div>
        </div>

        <div
          className={`gn-motion-stage-popover${stage.popoverOpen ? ' is-open' : ''}`}
          data-motion-preview-popover={stage.popoverOpen ? 'open' : 'closed'}
          aria-hidden={!stage.popoverOpen}
        >
          <button type="button" className="gn-motion-stage-popover-item" tabIndex={stage.popoverOpen ? 0 : -1} onClick={onClosePopover}>
            {tr(t, 'app.theme.appearance.motion_level.pop_new_query', 'New SQL Query')}
          </button>
          <button type="button" className="gn-motion-stage-popover-item" tabIndex={stage.popoverOpen ? 0 : -1} onClick={onClosePopover}>
            {tr(t, 'app.theme.appearance.motion_level.pop_export', 'Export Results')}
          </button>
          <div className="gn-motion-stage-popover-divider" />
          <button type="button" className="gn-motion-stage-popover-item is-accent" tabIndex={stage.popoverOpen ? 0 : -1} onClick={onClosePopover}>
            {tr(t, 'app.theme.appearance.motion_level.pop_ai_diagnose', 'AI Diagnose')}
          </button>
        </div>
      </div>
    </div>
  );
};

const MotionPreviewFooter: React.FC<{
  effectiveLevel: AppearanceMotionLevel;
  meta: TierVisualMeta;
  autoLoop: boolean;
  curvePathRef: React.RefObject<SVGPathElement>;
  curveDotRef: React.RefObject<SVGCircleElement>;
  onToggleAutoLoop: (checked: boolean) => void;
  t: MotionPreviewTranslateFn;
}> = ({ effectiveLevel, meta, autoLoop, curvePathRef, curveDotRef, onToggleAutoLoop, t }) => (
  <div className="gn-motion-stage-foot">
    <div className="gn-motion-stage-curve-group">
      <svg width="96" height="26" viewBox="0 0 96 26" className="gn-motion-stage-curve-svg" aria-hidden="true">
        <line x1="4" y1="22" x2="92" y2="22" stroke="currentColor" strokeOpacity="0.2" strokeDasharray="2 2" />
        <line x1="4" y1="7" x2="92" y2="7" stroke="currentColor" strokeOpacity="0.14" strokeDasharray="2 2" />
        <path ref={curvePathRef} d={meta.curvePath} fill="none" stroke="var(--gn-stage-accent)" strokeWidth="2" strokeLinecap="round" />
        <circle ref={curveDotRef} cx="92" cy="7" r="3" fill="var(--gn-stage-accent)" />
      </svg>
      <div className="gn-motion-stage-curve-copy">
        <div className="gn-motion-stage-curve-title">{tr(t, meta.curveTitleKey, meta.curveTitleFallback)}</div>
        <div className="gn-motion-stage-curve-desc">{tr(t, meta.curveDescKey, meta.curveDescFallback)}</div>
      </div>
    </div>
    <label className="gn-motion-stage-loop-toggle">
      <input
        type="checkbox"
        data-motion-preview-autoloop="true"
        checked={autoLoop && effectiveLevel !== 'reduced'}
        disabled={effectiveLevel === 'reduced'}
        onChange={(event) => onToggleAutoLoop(event.target.checked)}
      />
      <span>{tr(t, 'app.theme.appearance.motion_level.auto_play', 'Auto loop')}</span>
    </label>
  </div>
);

export interface MotionLevelPreviewStageProps {
  effectiveLevel: AppearanceMotionLevel;
  t: MotionPreviewTranslateFn;
}

export const MotionLevelPreviewStage: React.FC<MotionLevelPreviewStageProps> = ({
  effectiveLevel,
  t,
}) => {
  const idPrefix = useId();
  const curvePathRef = useRef<SVGPathElement>(null);
  const curveDotRef = useRef<SVGCircleElement>(null);
  const prevLevelRef = useRef<AppearanceMotionLevel>(effectiveLevel);

  const [stage, setStage] = useState<StageState>(INITIAL_STAGE_STATE);
  const [autoLoop, setAutoLoop] = useState(effectiveLevel !== 'reduced');
  const isWorkbenchActive = useSettingsCenterWorkbenchActive();
  const [documentHidden, setDocumentHidden] = useState(() => isDocumentHidden());
  const [windowBlurred, setWindowBlurred] = useState(() => (
    typeof window !== 'undefined'
    && typeof document !== 'undefined'
    && typeof document.hasFocus === 'function'
    && !/jsdom/i.test(window.navigator?.userAgent || '')
      ? !document.hasFocus()
      : false
  ));
  const stageActive = isWorkbenchActive && !documentHidden && !windowBlurred;
  const meta = TIER_VISUAL_META[effectiveLevel];

  const triggerBeat = useCallback(() => {
    setStage(advanceStageBeat);
  }, []);

  useEffect(() => {
    const unsubscribeVisibility = subscribeDocumentVisibility((hidden) => {
      setDocumentHidden(hidden);
    });
    const handleBlur = () => setWindowBlurred(true);
    const handleFocus = () => setWindowBlurred(false);
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('blur', handleBlur);
      window.addEventListener('focus', handleFocus);
    }
    return () => {
      unsubscribeVisibility();
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('blur', handleBlur);
        window.removeEventListener('focus', handleFocus);
      }
    };
  }, []);

  useEffect(() => {
    const prevLevel = prevLevelRef.current;
    prevLevelRef.current = effectiveLevel;
    setAutoLoop(effectiveLevel !== 'reduced');
    if (prevLevel !== effectiveLevel && effectiveLevel !== 'reduced') {
      setStage(advanceStageBeat);
    }
  }, [effectiveLevel]);

  useMotionCurveBead(curvePathRef, curveDotRef, effectiveLevel, stage.beatNonce, stageActive);

  useEffect(() => {
    if (!stageActive || !autoLoop || effectiveLevel === 'reduced') return undefined;
    const timer = setTimeout(triggerBeat, 2400);
    return () => clearTimeout(timer);
  }, [autoLoop, effectiveLevel, stage.beatNonce, stageActive, triggerBeat]);

  return (
    <div className="gn-motion-stage" data-motion-preview={effectiveLevel}>
      <MotionPreviewHeader
        effectiveLevel={effectiveLevel}
        tabIndex={stage.tabIndex}
        popoverOpen={stage.popoverOpen}
        onSelectTab={(idx) => setStage((prev) => ({ ...prev, tabIndex: idx, beatNonce: prev.beatNonce + 1 }))}
        onTogglePopover={() => setStage((prev) => ({ ...prev, popoverOpen: !prev.popoverOpen, beatNonce: prev.beatNonce + 1 }))}
        onReplay={triggerBeat}
        t={t}
      />
      <MotionPreviewBody
        idPrefix={idPrefix}
        effectiveLevel={effectiveLevel}
        stage={stage}
        meta={meta}
        onSelectNav={(nextIdx) => setStage((prev) => ({
          ...prev,
          navIndex: nextIdx,
          paneDir: nextIdx >= prev.navIndex ? 'down' : 'up',
          popoverOpen: false,
          beatNonce: prev.beatNonce + 1,
        }))}
        onClosePopover={() => setStage((prev) => ({ ...prev, popoverOpen: false }))}
        t={t}
      />
      <MotionPreviewFooter
        effectiveLevel={effectiveLevel}
        meta={meta}
        autoLoop={autoLoop}
        curvePathRef={curvePathRef}
        curveDotRef={curveDotRef}
        onToggleAutoLoop={setAutoLoop}
        t={t}
      />
    </div>
  );
};

export default MotionLevelPreviewStage;
