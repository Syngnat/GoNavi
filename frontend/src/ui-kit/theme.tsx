import React, { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ConfigProvider, theme as antdTheme } from 'antd';
import { installSlidingSurfaceEngine } from '../motion/slidingSurfaceEngine';
import {
  readEffectiveBodyMotionLevel,
  type GonaviMotionLevel,
} from '../utils/motionRuntime';

export type { GonaviMotionLevel };
export type GonaviThemeMode = 'light' | 'dark' | 'system';

export interface GonaviThemeProviderProps {
  children: ReactNode;
  mode?: GonaviThemeMode;
  /** Optional motion tier override applied to `[data-motion-level]` on the plugin root. */
  motionLevel?: GonaviMotionLevel;
  /** Optional host token overrides, for example the primary colour read from ui.theme.get. */
  tokens?: Record<string, string | number>;
  className?: string;
}

export interface GonaviThemeContextValue {
  mode: 'light' | 'dark';
  motionLevel: GonaviMotionLevel;
  cssVars: Record<string, string>;
}

const GonaviThemeContext = createContext<GonaviThemeContextValue>({
  mode: 'light',
  motionLevel: 'fluid',
  cssVars: {},
});

export function useGonaviTheme(): GonaviThemeContextValue {
  return useContext(GonaviThemeContext);
}

const UI_FONT =
  '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
const MONO_FONT =
  '"JetBrains Mono", "SFMono-Regular", "SF Mono", Menlo, Consolas, "Liberation Mono", monospace';

function buildAntdMotionTokens(level: GonaviMotionLevel): Record<string, string> {
  if (level === 'reduced') {
    return {
      motionDurationFast: '1ms',
      motionDurationMid: '1ms',
      motionDurationSlow: '1ms',
      motionEaseOut: 'linear',
      motionEaseOutCirc: 'linear',
      motionEaseInOut: 'linear',
    };
  }
  if (level === 'fluid') {
    return {
      motionDurationFast: '0.2s',
      motionDurationMid: '0.28s',
      motionDurationSlow: '0.34s',
      motionEaseOut: 'cubic-bezier(0.22, 1, 0.36, 1)',
      motionEaseOutCirc: 'cubic-bezier(0.22, 1, 0.36, 1)',
      motionEaseInOut: 'cubic-bezier(0.32, 0.72, 0, 1)',
    };
  }
  return {
    motionDurationFast: '0.12s',
    motionDurationMid: '0.17s',
    motionDurationSlow: '0.22s',
    motionEaseOut: 'cubic-bezier(0.2, 0, 0, 1)',
    motionEaseOutCirc: 'cubic-bezier(0.2, 0, 0, 1)',
    motionEaseInOut: 'cubic-bezier(0.22, 1, 0.36, 1)',
  };
}

function buildUnifiedThemeVars(
  dark: boolean,
  tokens?: Record<string, string | number>,
): Record<string, string> {
  const customVars = Object.fromEntries(
    Object.entries(tokens ?? {})
      .filter(([key]) => key.startsWith('--'))
      .map(([key, value]) => [key, String(value)]),
  );

  const accent = customVars['--gn-accent']
    ?? customVars['--gonavi-accent']
    ?? (dark ? '#22c55e' : '#15803d');
  const bgApp = dark ? '#0c0e12' : '#f6f6f4';
  const bgPanel = dark ? '#161a21' : '#ffffff';
  const bgPanel2 = dark ? '#1b1f27' : '#fafaf8';
  const fg1 = dark ? '#ffffff' : '#0c1322';
  const fg2 = dark ? '#f5f5f5' : '#1f2937';
  const fg3 = dark ? '#cbd5e1' : '#4b5563';
  const fg4 = dark ? '#94a3b8' : '#6b7280';
  const br1 = dark ? 'rgba(255, 255, 255, 0.07)' : 'rgba(15, 23, 42, 0.08)';
  const br2 = dark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(15, 23, 42, 0.12)';
  const br3 = dark ? 'rgba(255, 255, 255, 0.18)' : 'rgba(15, 23, 42, 0.18)';
  const accentSoft = dark ? 'rgba(34, 197, 94, 0.18)' : 'rgba(21, 128, 61, 0.12)';

  return {
    '--gn-font-sans': UI_FONT,
    '--gn-font-mono': MONO_FONT,
    '--gn-bg-app': bgApp,
    '--gn-bg-panel': bgPanel,
    '--gn-bg-panel-2': bgPanel2,
    '--gn-bg-hover': dark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(15, 23, 42, 0.045)',
    '--gn-bg-active': dark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.075)',
    '--gn-bg-selected': accentSoft,
    '--gn-fg-1': fg1,
    '--gn-fg-2': fg2,
    '--gn-fg-3': fg3,
    '--gn-fg-4': fg4,
    '--gn-br-1': br1,
    '--gn-br-2': br2,
    '--gn-br-3': br3,
    '--gn-accent': accent,
    '--gn-accent-2': dark ? '#16a34a' : '#166534',
    '--gn-accent-soft': accentSoft,
    '--gn-on-accent': dark ? '#0a2417' : '#ffffff',
    '--gn-accent-strong': '#15803d',
    '--gn-accent-strong-hover': '#126634',
    '--gn-info': dark ? '#38bdf8' : '#0369a1',
    '--gn-info-soft': dark ? 'rgba(56, 189, 248, 0.15)' : '#e0f2fe',
    '--gn-warn': dark ? '#f59e0b' : '#d97706',
    '--gn-warn-soft': dark ? 'rgba(245, 158, 11, 0.16)' : 'rgba(245, 158, 11, 0.14)',
    '--gn-danger': dark ? '#f87171' : '#dc2626',
    '--gn-danger-soft': dark ? 'rgba(248, 113, 113, 0.16)' : 'rgba(220, 38, 38, 0.12)',
    '--gn-status-connected': dark ? '#4ade80' : '#15803d',
    '--gn-shadow-sm': dark ? '0 1px 2px rgba(0, 0, 0, 0.4)' : '0 1px 2px rgba(15, 23, 42, 0.05)',
    '--gn-shadow-md': dark ? '0 4px 14px rgba(0, 0, 0, 0.45)' : '0 4px 14px rgba(15, 23, 42, 0.08)',
    '--gn-shadow-card': dark
      ? '0 0 0 0.5px rgba(255, 255, 255, 0.08), 0 1px 3px rgba(0, 0, 0, 0.35)'
      : '0 0 0 0.5px rgba(15, 23, 42, 0.10), 0 1px 3px rgba(15, 23, 42, 0.06)',
    '--gonavi-bg': bgApp,
    '--gonavi-panel': bgPanel,
    '--gonavi-panel-alt': bgPanel2,
    '--gonavi-border': br2,
    '--gonavi-text': fg1,
    '--gonavi-text-secondary': fg3,
    '--gonavi-accent': accent,
    '--gonavi-accent-soft': accentSoft,
    '--gonavi-radius': '8px',
    '--gonavi-font-ui': UI_FONT,
    '--gonavi-font-mono': MONO_FONT,
    ...customVars,
  };
}

/**
 * GonaviThemeProvider gives a plugin window or page the exact same `--gn-*`
 * design tokens, `--gonavi-*` aliases, motion tiers, and antd tokens as the host.
 * It never reads the host store or Wails bindings.
 */
export const GonaviThemeProvider: React.FC<GonaviThemeProviderProps> = ({
  children,
  mode = 'light',
  motionLevel,
  tokens,
  className,
}) => {
  const [systemDark, setSystemDark] = useState(false);
  const [ambientMotionLevel, setAmbientMotionLevel] = useState<GonaviMotionLevel>(
    () => readEffectiveBodyMotionLevel(),
  );

  useEffect(() => {
    if (mode !== 'system' || typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const update = () => setSystemDark(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, [mode]);

  useEffect(() => {
    if (motionLevel !== undefined || typeof window === 'undefined') return;
    const syncMotion = () => setAmbientMotionLevel(readEffectiveBodyMotionLevel());
    syncMotion();

    const observer =
      typeof MutationObserver === 'function' && typeof document !== 'undefined' && document.body
        ? new MutationObserver(syncMotion)
        : null;
    observer?.observe(document.body, { attributes: true, attributeFilter: ['data-motion-level'] });

    const mediaQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    mediaQuery?.addEventListener?.('change', syncMotion);

    return () => {
      observer?.disconnect();
      mediaQuery?.removeEventListener?.('change', syncMotion);
    };
  }, [motionLevel]);

  useEffect(() => installSlidingSurfaceEngine(), []);

  const resolvedMode: 'light' | 'dark' = mode === 'system' ? (systemDark ? 'dark' : 'light') : mode;
  const dark = resolvedMode === 'dark';
  const resolvedMotionLevel: GonaviMotionLevel = motionLevel ?? ambientMotionLevel;
  const cssVars = useMemo(() => buildUnifiedThemeVars(dark, tokens), [dark, tokens]);

  const antdTokens = useMemo(() => {
    const nonCssVarTokens = Object.fromEntries(
      Object.entries(tokens ?? {}).filter(([key]) => !key.startsWith('--')),
    );
    return {
      algorithm: dark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
      token: {
        colorPrimary: cssVars['--gn-accent'],
        colorBgLayout: 'transparent',
        colorBgContainer: cssVars['--gn-bg-panel'],
        colorBgElevated: dark ? '#1f242d' : '#ffffff',
        colorText: cssVars['--gn-fg-1'],
        colorTextSecondary: cssVars['--gn-fg-3'],
        colorBorder: cssVars['--gn-br-2'],
        colorBorderSecondary: cssVars['--gn-br-1'],
        borderRadius: 8,
        fontFamily: UI_FONT,
        fontFamilyCode: MONO_FONT,
        ...buildAntdMotionTokens(resolvedMotionLevel),
        ...nonCssVarTokens,
      },
    };
  }, [cssVars, dark, resolvedMotionLevel, tokens]);

  return (
    <GonaviThemeContext.Provider value={{ mode: resolvedMode, motionLevel: resolvedMotionLevel, cssVars }}>
      <ConfigProvider theme={antdTokens}>
        <div
          className={['gonavi-plugin-root', className].filter(Boolean).join(' ')}
          data-gonavi-theme={resolvedMode}
          data-motion-level={resolvedMotionLevel}
          style={cssVars as React.CSSProperties}
        >
          {children}
        </div>
      </ConfigProvider>
    </GonaviThemeContext.Provider>
  );
};
