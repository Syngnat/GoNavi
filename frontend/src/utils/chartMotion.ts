import { readEffectiveBodyMotionLevel, type GonaviMotionLevel } from './motionRuntime';

export type ChartMotionMode = 'static' | 'live';

export interface ChartMotionOptions {
    mode?: ChartMotionMode;
}

export interface ChartMotionConfig {
    level: GonaviMotionLevel;
    mode: ChartMotionMode;
    isAnimationActive: boolean;
    animationDuration: number;
    animationEasing: 'ease-out' | 'linear';
    showLiveTipPulse: boolean;
}

const isReducedMotionBody = (): boolean => {
    if (typeof document === 'undefined' || !document.body) return false;
    return (
        document.body.classList.contains('gn-reduce-motion')
        || document.body.classList.contains('gn-low-spec')
    );
};

/**
 * Resolves unified Recharts / SVG chart animation settings from GoNavi's three-tier
 * motion system (fluid / snappy / reduced / gn-low-spec / prefers-reduced-motion).
 * Live-polling charts (`mode: 'live'`) disable per-tick Recharts path re-animation
 * and infinite SVG tip pulses so periodic sampling never spawns continuous rAF storms.
 */
export function resolveChartMotionConfig(
    preferredLevel?: GonaviMotionLevel,
    options?: ChartMotionOptions,
): ChartMotionConfig {
    const mode: ChartMotionMode = options?.mode ?? 'static';
    const resolvedLevel: GonaviMotionLevel = isReducedMotionBody()
        ? 'reduced'
        : (preferredLevel ?? readEffectiveBodyMotionLevel());

    if (mode === 'live' || resolvedLevel === 'reduced') {
        return {
            level: resolvedLevel,
            mode,
            isAnimationActive: false,
            animationDuration: 0,
            animationEasing: 'linear',
            showLiveTipPulse: false,
        };
    }

    if (resolvedLevel === 'snappy') {
        return {
            level: 'snappy',
            mode,
            isAnimationActive: true,
            animationDuration: 220,
            animationEasing: 'ease-out',
            showLiveTipPulse: false,
        };
    }

    return {
        level: 'fluid',
        mode,
        isAnimationActive: true,
        animationDuration: 420,
        animationEasing: 'ease-out',
        showLiveTipPulse: false,
    };
}
