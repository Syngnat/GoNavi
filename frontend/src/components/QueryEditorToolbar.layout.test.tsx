import React from 'react';
import { readFileSync } from 'node:fs';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import { readV2ThemeCss } from '../test/readV2ThemeCss';
import {
  formatQueryExecutionElapsed,
  resolveQueryExecutionSpeedIcon,
  resolveReportedQueryDurationMs,
  useQueryExecutionElapsed,
} from './queryEditor/queryEditorExecutionTimer';

describe('QueryEditorToolbar layout', () => {
  it('keeps the v2 toolbar on a single scrollable row in small windows', () => {
    const toolbarSource = readFileSync(new URL('./QueryEditorToolbar.tsx', import.meta.url), 'utf8');
    const css = readV2ThemeCss();
    const toolbarCss = css.slice(
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-toolbar {'),
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-toolbar-main {'),
    );
    const toolbarMainCss = css.slice(
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-toolbar-main {'),
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-toolbar-selects {'),
    );
    expect(css).toContain('body[data-ui-version="v2"] .gn-v2-query-toolbar-main');
    expect(toolbarCss).toContain('overflow-x: auto;');
    expect(toolbarCss).toContain('overflow-y: hidden;');
    expect(toolbarCss).toContain('flex-wrap: nowrap;');
    expect(toolbarMainCss).toContain('flex-wrap: nowrap;');
    expect(toolbarMainCss).toContain('min-width: 100%;');
    expect(toolbarMainCss).toContain('width: max-content;');
    expect(css).toContain('body[data-ui-version="v2"] .gn-v2-query-toolbar-actions {');
    expect(css).toContain('body[data-ui-version="v2"] .gn-v2-query-toolbar-action-pair {');
  });

  it('uses the table context-menu density across v2 action menus', () => {
    const css = readV2ThemeCss();
    const baseTokensCss = css.slice(
      css.indexOf('body[data-ui-version="v2"] {'),
      css.indexOf('body[data-ui-version="v2"][data-platform="darwin"] {'),
    );
    const dropdownItemCss = css.slice(
      css.indexOf('/* Compact action menus share the table context-menu geometry. */'),
      css.indexOf('/* Icon + label share one baseline/vertical center'),
    );
    const titlebarMenuCss = css.slice(
      css.indexOf('/* Title-bar more menu: leaf rows and submenu rows share the same hover fill + alignment */'),
      css.indexOf('body[data-ui-version="v2"] .gn-v2-titlebar-quick-dropdown .ant-dropdown-menu-item:hover'),
    );
    const tabMenuCss = css.slice(
      css.indexOf('body[data-ui-version="v2"] .gn-v2-tab-context-menu-popup .ant-dropdown-menu {'),
      css.indexOf('/* ─── V2 DataGrid: toolbar, smart filters, table, statusbar ─ */'),
    );
    const tableMenuItemCss = css.slice(
      css.indexOf('body[data-ui-version="v2"] .gn-v2-context-menu-item {'),
      css.indexOf('body[data-ui-version="v2"] .gn-v2-context-menu-item:hover {'),
    );
    const monacoMenuCss = css.slice(
      css.indexOf('/* Monaco context menu follows the same compact action-menu surface. */'),
      css.indexOf('/* Nested dropdown menus: collapse double border, no glow/halo */'),
    );

    expect(baseTokensCss).toContain('--gn-v2-menu-row-height: 28px;');
    expect(baseTokensCss).toContain('--gn-v2-menu-item-radius: 5px;');
    expect(dropdownItemCss).toContain('height: var(--gn-v2-menu-row-height) !important;');
    expect(dropdownItemCss).toContain('min-height: var(--gn-v2-menu-row-height) !important;');
    expect(dropdownItemCss).toContain('box-sizing: border-box !important;');
    expect(dropdownItemCss).toContain('padding: 4px 8px !important;');
    expect(titlebarMenuCss).toContain('min-height: var(--gn-v2-menu-row-height) !important;');
    expect(tabMenuCss).not.toContain('min-height: 34px');
    expect(tabMenuCss).not.toContain('.ant-dropdown-menu-item:first-child');
    expect(tableMenuItemCss).toContain('height: var(--gn-v2-menu-row-height);');
    expect(monacoMenuCss).toContain('min-height: var(--gn-v2-menu-row-height) !important;');
    expect(monacoMenuCss).toContain('background: var(--gn-bg-panel) !important;');
  });

  it('shares the active theme surface across the SQL toolbar and Monaco editor', () => {
    const css = readV2ThemeCss();
    const defaultMonacoCss = css.slice(
      css.indexOf('body[data-ui-version="v2"]:not([data-custom-theme]) {'),
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-editor {'),
    );
    const editorCss = css.slice(
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-editor {'),
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-editor-pane {'),
    );
    const toolbarCss = css.slice(
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-toolbar {'),
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-toolbar-main {'),
    );
    const toolbarSelectCss = css.slice(
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-toolbar .ant-select-selector {'),
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-toolbar .ant-select-selection-item,'),
    );
    const monacoStageCss = css.slice(
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-monaco-stage {'),
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-monaco-stage:has('),
    );

    expect(defaultMonacoCss).toContain('--gn-monaco-bg: var(--gn-bg-panel-2);');
    expect(editorCss).toContain('--gn-query-workbench-bg: var(--gn-bg-panel-2);');
    expect(toolbarCss).toContain('background: var(--gn-query-workbench-bg) !important;');
    expect(toolbarSelectCss).toContain('background: var(--gn-query-workbench-bg) !important;');
    expect(monacoStageCss).toContain(
      'background: var(--gn-monaco-bg, var(--gn-query-workbench-bg));',
    );
  });

  it('maps query toolbar button states onto public custom-theme variables', () => {
    const css = readV2ThemeCss();
    const baseTokensCss = css.slice(
      css.indexOf('body[data-ui-version="v2"] {'),
      css.indexOf('body[data-ui-version="v2"][data-platform="darwin"] {'),
    );
    const toolbarCss = css.slice(
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-toolbar {'),
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-toolbar-main {'),
    );
    const buttonStateCss = css.slice(
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-toolbar .ant-btn-default:not('),
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-toolbar-word-wrap-action.ant-btn,'),
    );

    for (const kind of ['button', 'primary']) {
      for (const state of ['', '-hover', '-active', '-disabled']) {
        for (const token of ['fg', 'bg', 'border']) {
          const commonProperty = `--gn-toolbar-${kind}${state}-${token}`;
          const scopedProperty = `--gn-query-toolbar-${kind}${state}-${token}`;
          const clientProperty = `--gn-client-query-toolbar-${kind}${state}-${token}`;
          const actionProperty = kind === 'button'
            ? `--gn-toolbar-action${state}-${token}`
            : `--gn-toolbar-action-primary${state}-${token}`;
          expect(baseTokensCss).toContain(`${commonProperty}:`);
          expect(toolbarCss).toContain(
            `${actionProperty}: var(${clientProperty}, var(${scopedProperty}, var(${commonProperty})))`,
          );
        }
      }
    }

    expect(buttonStateCss).toContain(
      '.ant-btn-default:not(.gn-v2-query-toolbar-ai-action):not(:disabled):not(.ant-btn-disabled)',
    );
    expect(buttonStateCss).toContain('color: var(--gn-toolbar-action-fg) !important;');
    expect(buttonStateCss).toContain('background: var(--gn-toolbar-action-hover-bg) !important;');
    expect(buttonStateCss).toContain('border-color: var(--gn-toolbar-action-active-border) !important;');
    expect(buttonStateCss).toContain('.ant-btn-default:disabled,');
    expect(buttonStateCss).toContain('color: var(--gn-toolbar-action-disabled-fg) !important;');
    expect(buttonStateCss).toContain('background: var(--gn-toolbar-action-primary-bg) !important;');
    expect(buttonStateCss).toContain('background: var(--gn-toolbar-action-primary-hover-bg) !important;');
    expect(buttonStateCss).toContain('background: var(--gn-toolbar-action-primary-active-bg) !important;');
    expect(buttonStateCss).toContain('.ant-btn-primary:disabled,');
    expect(buttonStateCss).toContain('border-color: var(--gn-toolbar-action-primary-disabled-border) !important;');
  });

  it('lets query-scoped tokens override semantic buttons without losing their fallbacks', () => {
    const css = readV2ThemeCss();
    const buttonStateCss = css.slice(
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-toolbar .ant-btn-default:not('),
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-toolbar-word-wrap-action.ant-btn,'),
    );

    expect(buttonStateCss).toContain(
      'color: var(--gn-client-query-toolbar-button-fg, var(--gn-query-toolbar-button-fg, var(--gn-danger))) !important;',
    );
    expect(buttonStateCss).toContain(
      'background: var(--gn-client-query-toolbar-button-bg, var(--gn-query-toolbar-button-bg, var(--gn-toolbar-action-bg))) !important;',
    );
    expect(buttonStateCss).toContain(
      'color: var(--gn-client-query-toolbar-button-hover-fg, var(--gn-query-toolbar-button-hover-fg, var(--gn-danger))) !important;',
    );
    expect(buttonStateCss).toContain(
      'background: var(--gn-client-query-toolbar-button-active-bg, var(--gn-query-toolbar-button-active-bg, var(--gn-toolbar-action-active-bg))) !important;',
    );
    expect(buttonStateCss).toContain(
      'color: var(--gn-client-query-toolbar-primary-fg, var(--gn-query-toolbar-primary-fg, var(--gn-on-danger',
    );
    expect(buttonStateCss).toContain(
      'background: var(--gn-client-query-toolbar-primary-bg, var(--gn-query-toolbar-primary-bg, var(--gn-danger-strong))) !important;',
    );
    expect(buttonStateCss).toContain(
      'background: var(--gn-client-query-toolbar-primary-hover-bg, var(--gn-query-toolbar-primary-hover-bg, var(--gn-danger-strong-hover',
    );
    expect(buttonStateCss).toContain(
      'background: var(--gn-client-query-toolbar-primary-active-bg, var(--gn-query-toolbar-primary-active-bg, var(--gn-danger',
    );
  });

  it('keeps query AI purple by default while allowing client and theme overrides in every state', () => {
    const css = readV2ThemeCss();
    const aiActionStart = css.indexOf(
      'body[data-ui-version="v2"] .gn-v2-query-toolbar-ai-action.ant-btn {',
    );
    const aiActionCss = css.slice(
      aiActionStart,
      css.indexOf('@media (max-width: 900px)', aiActionStart),
    );

    expect(aiActionCss).toContain(
      'color: var(--gn-client-query-toolbar-button-fg, var(--gn-query-toolbar-button-fg, var(--gn-purple, #818cf8))) !important;',
    );
    expect(aiActionCss).toContain(
      'background: var(--gn-client-query-toolbar-button-bg, var(--gn-query-toolbar-button-bg, var(--gn-toolbar-action-bg))) !important;',
    );
    expect(aiActionCss).toContain(
      'border-color: var(--gn-client-query-toolbar-button-border, var(--gn-query-toolbar-button-border, var(--gn-toolbar-action-border))) !important;',
    );
    expect(aiActionCss).toContain(
      'color: var(--gn-client-query-toolbar-button-hover-fg, var(--gn-query-toolbar-button-hover-fg, var(--gn-purple, #818cf8))) !important;',
    );
    expect(aiActionCss).toContain(
      'background: var(--gn-client-query-toolbar-button-hover-bg, var(--gn-query-toolbar-button-hover-bg, var(--gn-toolbar-action-hover-bg))) !important;',
    );
    expect(aiActionCss).toContain(
      'border-color: var(--gn-client-query-toolbar-button-hover-border, var(--gn-query-toolbar-button-hover-border, var(--gn-toolbar-action-hover-border))) !important;',
    );
    expect(aiActionCss).toContain(
      'color: var(--gn-client-query-toolbar-button-active-fg, var(--gn-query-toolbar-button-active-fg, var(--gn-purple, #818cf8))) !important;',
    );
    expect(aiActionCss).toContain(
      'background: var(--gn-client-query-toolbar-button-active-bg, var(--gn-query-toolbar-button-active-bg, var(--gn-toolbar-action-active-bg))) !important;',
    );
    expect(aiActionCss).toContain(
      'border-color: var(--gn-client-query-toolbar-button-active-border, var(--gn-query-toolbar-button-active-border, var(--gn-toolbar-action-active-border))) !important;',
    );
  });

  it('keeps run and stop on the same v2 toolbar action', () => {
    const toolbarSource = readFileSync(new URL('./QueryEditorToolbar.tsx', import.meta.url), 'utf8');
    const runActionSource = readFileSync(new URL('./queryEditor/QueryEditorToolbarRunAction.tsx', import.meta.url), 'utf8');
    const css = readV2ThemeCss();
    expect(toolbarSource).toContain('QueryEditorToolbarRunAction');
    expect(toolbarSource).not.toContain('gn-v2-query-toolbar-stop-action');
    expect(runActionSource).toContain('gn-v2-query-toolbar-run-action');
    expect(runActionSource).toContain('LoadingOutlined');
    expect(runActionSource).not.toContain('loading={loading}');
    expect(css).toContain('body[data-ui-version="v2"] .gn-v2-query-toolbar-action-group {');
    expect(css).not.toContain('.gn-v2-query-toolbar-action-group.ant-btn-group');
    expect(css).toContain('gap: 6px;');
  });

  it('formats query duration with one shared unit for status bar and log rows', () => {
    expect(formatQueryExecutionElapsed(0)).toBe('0ms');
    expect(formatQueryExecutionElapsed(219)).toBe('219ms');
    expect(formatQueryExecutionElapsed(1_000)).toBe('1s');
    expect(formatQueryExecutionElapsed(1_230)).toBe('1.23s');
    expect(formatQueryExecutionElapsed(61_299)).toBe('1m 01s');
    expect(formatQueryExecutionElapsed(3_661_999)).toBe('1h 01m 01s');
    expect(formatQueryExecutionElapsed(Number.NaN)).toBe('0ms');
  });

  it('prefers backend SQL duration over frontend wall-clock fallback', () => {
    expect(resolveReportedQueryDurationMs({ durationMs: 18 }, 1_500)).toBe(18);
    expect(resolveReportedQueryDurationMs({ durationMs: 0 }, 1_500)).toBe(0);
    expect(resolveReportedQueryDurationMs({}, 1_500)).toBe(1_500);
    expect(resolveReportedQueryDurationMs(undefined, 42.8)).toBe(43);
  });

  it('uses distinct speed icons at the one- and five-second boundaries', () => {
    expect(resolveQueryExecutionSpeedIcon(0)).toBe('⚡');
    expect(resolveQueryExecutionSpeedIcon(999)).toBe('⚡');
    expect(resolveQueryExecutionSpeedIcon(1_000)).toBe('🐇');
    expect(resolveQueryExecutionSpeedIcon(4_999)).toBe('🐇');
    expect(resolveQueryExecutionSpeedIcon(5_000)).toBe('🐢');
  });

  it('keeps the completed duration until the next execution starts', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
    let elapsedMs = -1;
    let renderer: ReactTestRenderer | null = null;

    const Harness: React.FC<{
      timingActive: boolean;
      runToken: number;
      completedMs?: number | null;
    }> = ({ timingActive, runToken, completedMs = null }) => {
      elapsedMs = useQueryExecutionElapsed(timingActive, runToken, completedMs);
      return null;
    };

    try {
      act(() => {
        renderer = create(<Harness timingActive={false} runToken={0} />);
      });
      expect(elapsedMs).toBe(0);

      act(() => {
        renderer?.update(<Harness timingActive={false} runToken={1} />);
      });
      act(() => {
        vi.advanceTimersByTime(1_500);
      });
      expect(elapsedMs).toBe(0);

      act(() => {
        renderer?.update(<Harness timingActive runToken={1} />);
      });
      act(() => {
        vi.advanceTimersByTime(350);
      });
      expect(elapsedMs).toBe(300);

      act(() => {
        renderer?.update(<Harness timingActive runToken={2} />);
      });
      expect(elapsedMs).toBe(0);

      act(() => {
        vi.advanceTimersByTime(350);
      });
      expect(elapsedMs).toBe(300);

      act(() => {
        renderer?.update(<Harness timingActive={false} runToken={2} completedMs={18} />);
      });
      expect(elapsedMs).toBe(18);

      act(() => {
        vi.advanceTimersByTime(1_000);
      });
      expect(elapsedMs).toBe(18);

      act(() => {
        renderer?.update(<Harness timingActive={false} runToken={3} completedMs={null} />);
      });
      expect(elapsedMs).toBe(0);
    } finally {
      act(() => {
        renderer?.unmount();
      });
      vi.useRealTimers();
    }
  });

  // 回归：状态栏曾经在 RPC 返回时就把后端 durationMs 写进完成态。那个值是「驱动侧
  // SQL 执行耗时，不含建连与结果回传」，而运行按钮要等结果集加工完才停转，于是用户
  // 会看到按钮还在转、下面已显示「执行完成 1.64s」，按钮停下后数字又跳成 656ms。
  it('does not restart the elapsed clock when timingActivity stays on', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
    let elapsedMs = -1;
    let renderer: ReactTestRenderer | null = null;
    const Harness: React.FC<{ timingActive: boolean; runToken: number }> = ({ timingActive, runToken }) => {
      elapsedMs = useQueryExecutionElapsed(timingActive, runToken, null);
      return null;
    };
    try {
      act(() => {
        renderer = create(<Harness timingActive runToken={7} />);
      });
      act(() => {
        vi.advanceTimersByTime(800);
      });
      expect(elapsedMs).toBe(800);

      // 同一轮执行的普通重渲染：计时必须继续累加，不能归零。
      act(() => {
        renderer?.update(<Harness timingActive runToken={7} />);
      });
      act(() => {
        vi.advanceTimersByTime(400);
      });
      expect(elapsedMs).toBe(1_200);
    } finally {
      act(() => {
        renderer?.unmount();
      });
      vi.useRealTimers();
    }
  });

  it('keeps live and completed execution time at the editor bottom-left', () => {
    const toolbarSource = readFileSync(new URL('./QueryEditorToolbar.tsx', import.meta.url), 'utf8');
    const timerSource = readFileSync(new URL('./queryEditor/queryEditorExecutionTimer.ts', import.meta.url), 'utf8');
    // 计时状态在 useQueryEditorCoreState 与 useQueryEditorExecutionStatus，状态栏在 QueryEditorEditorPane，结果区在 QueryEditorResultsArea
    const editorSource = ['QueryEditor.tsx', 'queryEditor/hooks/useQueryEditorCoreState.ts', 'queryEditor/hooks/useQueryEditorExecutionStatus.ts', 'queryEditor/QueryEditorEditorPane.tsx', 'queryEditor/QueryEditorResultsArea.tsx']
      .map((file) => readFileSync(new URL(`./${file}`, import.meta.url), 'utf8'))
      .join('\n');
    const css = readV2ThemeCss();
    const statusbarCss = css.slice(
      css.indexOf('.gn-query-execution-statusbar {'),
      css.indexOf('.gn-query-execution-timer {'),
    );
    const elapsedCss = css.slice(
      css.indexOf('.gn-query-execution-elapsed {'),
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-resizer {'),
    );

    expect(timerSource).toContain('globalThis.setInterval(updateElapsed, QUERY_EXECUTION_TIMER_INTERVAL_MS)');
    expect(timerSource).toContain('startedAtRef.current = null');
    expect(toolbarSource).not.toContain('gn-query-toolbar-execution-slot');
    expect(editorSource).toContain('className="gn-query-execution-statusbar"');
    expect(editorSource).toContain('className="gn-query-execution-timer"');
    expect(editorSource).toContain('role="timer"');
    expect(editorSource).toContain('query_editor.execution.elapsed');
    expect(editorSource).toContain('executionTimingActive');
    expect(editorSource).toContain('completedExecutionElapsedMs');
    expect(editorSource).not.toContain('useQueryExecutionElapsed(loading, executionRunToken)');
    const statusbarIndex = editorSource.indexOf('className="gn-query-execution-statusbar"');
    expect(statusbarIndex).toBeGreaterThan(editorSource.indexOf('<Editor'));
    expect(statusbarIndex).toBeLessThan(editorSource.indexOf('<QueryEditorResultsPanel', statusbarIndex));
    expect(statusbarCss).toContain('flex: 0 0 22px;');
    expect(statusbarCss).toContain('padding: 0 10px;');
    expect(elapsedCss).toContain('min-width: 10ch;');
    expect(elapsedCss).toContain('font-variant-numeric: tabular-nums;');
    expect(elapsedCss).toContain('letter-spacing: 0;');
  });

  it('optically centers the word-wrap icon in its v2 icon-only action', () => {
    const toolbarSource = readFileSync(new URL('./QueryEditorToolbar.tsx', import.meta.url), 'utf8');
    const css = readV2ThemeCss();
    const wordWrapCss = css.slice(
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-toolbar-word-wrap-action.ant-btn,'),
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-toolbar-action-group {'),
    );
    expect(wordWrapCss).toContain('align-items: center;');
    expect(wordWrapCss).toContain('justify-content: center;');
    // The icon is the shared line-icon family now: it sizes with the font, like every other toolbar icon.
    expect(wordWrapCss).toContain('font-size: var(--gn-toolbar-icon-size, 17px);');
    expect(toolbarSource).toContain('GnWrapIcon');
    expect(wordWrapCss).not.toContain('translateY');
  });

  it('lets query-scoped primary tokens restyle transaction commit while retaining warn fallbacks', () => {
    const css = readV2ThemeCss();
    const commitBaseCss = css.slice(
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-transaction-commit-button {'),
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-transaction-commit-button:hover,'),
    );
    const commitHoverCss = css.slice(
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-transaction-commit-button:hover,'),
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-transaction-commit-button .gn-v2-toolbar-kbd {'),
    );
    const commitKbdHoverCss = css.slice(
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-transaction-commit-button:hover .gn-v2-toolbar-kbd,'),
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-toolbar-icon-action.ant-btn,'),
    );

    expect(css).toContain('.gn-v2-query-transaction-commit-button:hover');
    expect(css).toContain('.gn-v2-query-transaction-commit-button:focus-visible');
    expect(commitBaseCss).toContain(
      'background: var(--gn-client-query-toolbar-primary-bg, var(--gn-query-toolbar-primary-bg, var(--gn-warn))) !important;',
    );
    expect(commitBaseCss).toContain(
      'color: var(--gn-client-query-toolbar-primary-fg, var(--gn-query-toolbar-primary-fg, var(--gn-on-warn, #17130a))) !important;',
    );
    expect(commitHoverCss).toContain(
      'background: var(--gn-client-query-toolbar-primary-hover-bg, var(--gn-query-toolbar-primary-hover-bg, var(--gn-warn-hover, var(--gn-warn)))) !important;',
    );
    expect(commitHoverCss).toContain(
      'background: var(--gn-client-query-toolbar-primary-active-bg, var(--gn-query-toolbar-primary-active-bg, var(--gn-warn-active, var(--gn-warn)))) !important;',
    );
    expect(commitHoverCss).toContain('box-shadow:');
    expect(commitKbdHoverCss).toContain('background:');
  });

  it('keeps transaction selectors compact after replacing selected labels with icons', () => {
    const css = readV2ThemeCss();
    const transactionModeCss = css.slice(
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-toolbar-transaction-mode-select {'),
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-toolbar-transaction-delay-select {'),
    );
    const transactionDelayCss = css.slice(
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-toolbar-transaction-delay-select {'),
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-toolbar .ant-select-selector {'),
    );

    expect(transactionModeCss).toContain('width: 48px !important;');
    expect(transactionModeCss).toContain('flex: 0 0 48px !important;');
    expect(transactionDelayCss).toContain('width: 48px !important;');
    expect(transactionDelayCss).toContain('flex: 0 0 48px !important;');
    expect(css).toContain(
      'body[data-ui-version="v2"] .gn-v2-query-toolbar .gn-v2-query-toolbar-icon-select .ant-select-selector {',
    );
  });

  it('uses a stable icon-button width for every v2 SQL toolbar action', () => {
    const toolbarSource = readFileSync(new URL('./QueryEditorToolbar.tsx', import.meta.url), 'utf8');
    const css = readV2ThemeCss();
    const iconActionCss = css.slice(
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-toolbar-icon-action.ant-btn,'),
      css.indexOf('body[data-ui-version="v2"] .gn-v2-query-toolbar-run-action.ant-btn {'),
    );
    expect(iconActionCss).toContain('width: 34px !important;');
    expect(iconActionCss).toContain('min-width: 34px !important;');
    expect(iconActionCss).toContain('padding: 0 !important;');
  });

  it('shows delayed full-name tooltips for truncated connection database and schema selectors', () => {
    const toolbarSource = readFileSync(new URL('./QueryEditorToolbar.tsx', import.meta.url), 'utf8');
    const connectionTreeSource = readFileSync(new URL('./common/WorkbenchConnectionTreeSelect.tsx', import.meta.url), 'utf8');
    const css = readV2ThemeCss();
    const connectionSelectSource = toolbarSource.slice(
      toolbarSource.indexOf('WorkbenchConnectionTreeSelect'),
      toolbarSource.indexOf('gn-v2-query-toolbar-database-select'),
    );
    const databaseSelectSource = toolbarSource.slice(
      toolbarSource.indexOf('gn-v2-query-toolbar-database-select'),
      toolbarSource.indexOf('gn-v2-query-toolbar-schema-select'),
    );
    const schemaSelectSource = toolbarSource.slice(
      toolbarSource.indexOf('gn-v2-query-toolbar-schema-select'),
      toolbarSource.indexOf('gn-v2-query-toolbar-max-rows-select'),
    );
    expect(connectionSelectSource).toContain('gn-v2-query-toolbar-connection-select');
    expect(connectionTreeSource).toContain('FULL_NAME_TOOLTIP_DELAY_SECONDS');
    expect(connectionTreeSource).toContain('popupMatchSelectWidth={false}');
    expect(databaseSelectSource).toContain('renderFullNameSelectTooltip');
    expect(schemaSelectSource).toContain('renderFullNameSelectTooltip');
    expect(css).toContain('.gn-v2-query-toolbar-schema-select {');
    expect(css).toContain('.gn-query-toolbar-select-full-name {');
    expect(css).toContain('text-overflow: ellipsis;');
    expect(css).toContain('white-space: nowrap;');
  });

  it('uses the table context-menu visual grammar for every v2 action popup', () => {
    const toolbarSource = readFileSync(new URL('./QueryEditorToolbar.tsx', import.meta.url), 'utf8');
    // Monaco 右键菜单装饰在挂载 hook 中注册
    const queryEditorSource = readFileSync(new URL('./queryEditor/hooks/useQueryEditorMonacoMount.ts', import.meta.url), 'utf8');
    const sharedPopupSource = readFileSync(new URL('./common/V2ActionMenuPopup.tsx', import.meta.url), 'utf8');
    const css = readV2ThemeCss();

    expect(toolbarSource).toContain('renderV2ActionMenuPopup');
    expect(queryEditorSource).toContain('decorateV2MonacoContextMenu');
    expect(queryEditorSource).toContain('window.setTimeout(decorateV2MonacoContextMenu, 0)');
    expect(queryEditorSource).toContain('window.setTimeout(decorateV2MonacoContextMenu, 48)');
    expect(queryEditorSource).toContain('window.setTimeout(decorateV2MonacoContextMenu, 120)');
    expect(sharedPopupSource).toContain('gn-v2-context-menu-header gn-v2-action-menu-header');
    expect(sharedPopupSource).toContain('gn-v2-context-menu-engine-pill');
    expect(sharedPopupSource).toContain('.monaco-menu {');
    expect(sharedPopupSource).toContain('font-family: var(--gn-font-sans) !important;');
    expect(sharedPopupSource).toContain('color: var(--gn-fg-1) !important;');
    expect(sharedPopupSource).toContain('background: transparent !important;');
    expect(sharedPopupSource).toContain('background: var(--gn-bg-active) !important;');
    expect(sharedPopupSource).toContain('.monaco-menu .monaco-action-bar.vertical .action-item > .action-menu-item:hover');
    expect(sharedPopupSource).toContain('.monaco-menu .monaco-action-bar.vertical .action-item > .action-menu-item:focus');
    expect(sharedPopupSource).not.toContain('gn-v2-monaco-context-menu-header');
    expect(sharedPopupSource).not.toContain('menu.prepend(header)');
    expect(css).toContain('.gn-v2-action-menu-surface {');
    expect(css).toContain('.gn-v2-action-menu-body .ant-dropdown-menu-item-group-title {');
    expect(css).toContain('.gn-v2-action-menu-body .ant-dropdown-menu-item:not(:has(.ant-dropdown-menu-item-icon))::before');
    expect(css).toContain('body[data-ui-version="v2"] .monaco-menu {');
    expect(css).toContain('body[data-ui-version="v2"] .monaco-menu .monaco-action-bar .action-item .action-label.separator {');
    expect(css).not.toContain('.monaco-menu > .gn-v2-monaco-context-menu-header {');
  });

  it('uses the title-bar more menu surface for editor action popups', () => {
    const toolbarSource = readFileSync(new URL('./QueryEditorToolbar.tsx', import.meta.url), 'utf8');
    expect(toolbarSource).toContain("showHeader: false");
    expect(toolbarSource).toContain('gn-v2-titlebar-quick-dropdown');
  });

  it('uses distinct case icons for keyword case actions', () => {
    // 格式化菜单在 useQueryEditorFormatting 中构建
    const queryEditorSource = readFileSync(new URL('./queryEditor/hooks/useQueryEditorFormatting.tsx', import.meta.url), 'utf8');
    const css = readV2ThemeCss();
    const caseIconCss = css.match(/\.gn-query-format-case-icon \{[\s\S]*?\}/)?.[0] || '';
    expect(queryEditorSource).toContain('gn-query-format-case-icon-upper');
    expect(queryEditorSource).toContain('gn-query-format-case-icon-lower');
    expect(queryEditorSource).toContain('>AA</span>');
    expect(queryEditorSource).toContain('>aa</span>');
    expect(queryEditorSource).not.toContain('FontSizeOutlined');
    expect(queryEditorSource).not.toContain('FontColorsOutlined');
    expect(queryEditorSource).not.toContain('ArrowUpOutlined');
    expect(queryEditorSource).not.toContain('ArrowDownOutlined');
    expect(caseIconCss).toContain('.gn-query-format-case-icon {');
    expect(caseIconCss).toContain('width: 14px;');
    expect(caseIconCss).toContain('height: 14px;');
    expect(caseIconCss).toContain('font-size: 10px;');
    expect(caseIconCss).toContain('font-weight: 400;');
  });
});
