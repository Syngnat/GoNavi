import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import type { I18nParams } from '../../i18n/types';
import type { PluginStatus } from '../../plugins/types';
import { DEFAULT_APPEARANCE } from '../../store/storeConstants';
import type { AppearanceSettings } from '../../store/storeStateTypes';
import { MotionLevelSettingsControl } from './MotionLevelSettingsControl';
import { SettingsCenterAnimatedPane } from './SettingsCenterAnimatedPane';
import { setSettingsCenterWorkbenchActive } from '../../components/settings/SettingsCenterWorkbenchBridge';
import {
  extractSettingsSlotTargets,
  HOST_SETTINGS_PLUGIN_SLOTS,
} from './SettingsSlotPluginMount';

const mockTranslate = (key: string, params?: I18nParams): string =>
  typeof params?.defaultValue === 'string' ? params.defaultValue : key;

const findOptionButton = (view: ReactTestRenderer, level: string): ReactTestInstance => {
  const buttons = view.root.findAll(
    (node) => node.type === 'button' && node.props['data-motion-level-option'] === level,
  );
  if (buttons.length !== 1) {
    throw new Error(`Expected single button for motion option ${level}`);
  }
  return buttons[0];
};

describe('MotionLevelSettingsControl', () => {
  it('renders three motion level pills and updates both motionLevel and reduceMotion', () => {
    const setAppearance = vi.fn();
    const appearance: Pick<AppearanceSettings, 'motionLevel' | 'reduceMotion' | 'lowSpecMode'> = {
      motionLevel: 'snappy',
      reduceMotion: false,
      lowSpecMode: false,
    };

    let view!: ReactTestRenderer;
    act(() => {
      view = create(
        <MotionLevelSettingsControl
          appearance={appearance}
          setAppearance={setAppearance}
          t={mockTranslate}
          lowSpecAutoDetected={false}
        />,
      );
    });

    expect(findOptionButton(view, 'fluid').children.join('')).toBe('Fluid');
    expect(findOptionButton(view, 'snappy').children.join('')).toBe('Snappy');
    expect(findOptionButton(view, 'reduced').children.join('')).toBe('Reduced Motion');
    expect(findOptionButton(view, 'snappy').props['aria-pressed']).toBe(true);

    act(() => {
      findOptionButton(view, 'fluid').props.onClick();
    });
    expect(setAppearance).toHaveBeenLastCalledWith({
      motionLevel: 'fluid',
      reduceMotion: false,
    });

    act(() => {
      findOptionButton(view, 'reduced').props.onClick();
    });
    expect(setAppearance).toHaveBeenLastCalledWith({
      motionLevel: 'reduced',
      reduceMotion: true,
    });

    act(() => view.unmount());
  });

  it('derives active selection from legacy reduceMotion when motionLevel is absent', () => {
    const setAppearance = vi.fn();
    let view!: ReactTestRenderer;
    act(() => {
      view = create(
        <MotionLevelSettingsControl
          appearance={{ ...DEFAULT_APPEARANCE, reduceMotion: true, lowSpecMode: false }}
          setAppearance={setAppearance}
          t={mockTranslate}
          lowSpecAutoDetected={false}
        />,
      );
    });

    expect(findOptionButton(view, 'reduced').props['aria-pressed']).toBe(true);
    act(() => view.unmount());
  });

  it('shows live preview override and low-spec hint when low-spec mode overrides motion', () => {
    const setAppearance = vi.fn();
    let view!: ReactTestRenderer;
    act(() => {
      view = create(
        <MotionLevelSettingsControl
          appearance={{ motionLevel: 'fluid', reduceMotion: false, lowSpecMode: true }}
          setAppearance={setAppearance}
          t={mockTranslate}
          lowSpecAutoDetected={false}
        />,
      );
    });

    const controlRoot = view.root.findByProps({ className: 'gn-motion-level-control' });
    expect(controlRoot.props['data-motion-configured']).toBe('fluid');
    expect(controlRoot.props['data-motion-effective']).toBe('reduced');

    const hintNodes = view.root.findAll(
      (node) => node.type === 'div' && node.props['data-motion-low-spec-override'] === 'true',
    );
    expect(hintNodes).toHaveLength(1);
    expect(hintNodes[0].children.join('')).toContain('Low-spec mode is active');

    act(() => {
      view.update(
        <MotionLevelSettingsControl
          appearance={{ motionLevel: 'fluid', reduceMotion: false, lowSpecMode: false }}
          setAppearance={setAppearance}
          t={mockTranslate}
          lowSpecAutoDetected={false}
        />,
      );
    });

    const clearedHints = view.root.findAll(
      (node) => node.type === 'div' && node.props['data-motion-low-spec-override'] === 'true',
    );
    expect(clearedHints).toHaveLength(0);
    act(() => view.unmount());
  });

  it('renders interactive motion showcase stage with nav switching, directional pane, popover toggle, replay, and reduced-mode auto-loop disable', () => {
    const setAppearance = vi.fn();
    let view!: ReactTestRenderer;
    act(() => {
      view = create(
        <MotionLevelSettingsControl
          appearance={{ motionLevel: 'fluid', reduceMotion: false, lowSpecMode: false }}
          setAppearance={setAppearance}
          t={mockTranslate}
          lowSpecAutoDetected={false}
        />,
      );
    });

    const stage = view.root.findByProps({ 'data-motion-preview': 'fluid' });
    expect(stage.props['data-motion-preview']).toBe('fluid');

    const aiNav = view.root.findByProps({ 'data-motion-preview-nav': 'ai_mcp' });
    act(() => {
      aiNav.props.onClick();
    });
    expect(aiNav.props['aria-selected']).toBe(true);
    expect(view.root.findByProps({ role: 'tabpanel' }).props['data-pane-dir']).toBe('down');

    const generalNav = view.root.findByProps({ 'data-motion-preview-nav': 'general' });
    act(() => {
      generalNav.props.onClick();
    });
    expect(generalNav.props['aria-selected']).toBe(true);
    expect(view.root.findByProps({ role: 'tabpanel' }).props['data-pane-dir']).toBe('up');

    const popToggle = view.root.findByProps({ 'data-motion-preview-popover-toggle': 'true' });
    act(() => {
      popToggle.props.onClick();
    });
    expect(popToggle.props['aria-expanded']).toBe(true);
    expect(view.root.findByProps({ 'data-motion-preview-popover': 'open' })).toBeTruthy();

    // Replay advances from general (index 0) -> performance (index 1).
    const replayBtn = view.root.findByProps({ 'data-motion-preview-replay': 'true' });
    act(() => {
      replayBtn.props.onClick();
    });
    expect(view.root.findByProps({ 'data-motion-preview-nav': 'performance' }).props['aria-selected']).toBe(true);

    // Switching to reduced disables and unchecks auto-loop.
    act(() => {
      view.update(
        <MotionLevelSettingsControl
          appearance={{ motionLevel: 'reduced', reduceMotion: true, lowSpecMode: false }}
          setAppearance={setAppearance}
          t={mockTranslate}
          lowSpecAutoDetected={false}
        />,
      );
    });
    const autoLoopInput = view.root.findByProps({ 'data-motion-preview-autoloop': 'true' });
    expect(autoLoopInput.props.checked).toBe(false);
    expect(autoLoopInput.props.disabled).toBe(true);

    act(() => view.unmount());
  });

  it('pauses motion preview auto-loop timer when Settings Center tab is inactive', () => {
    vi.useFakeTimers();
    try {
      setSettingsCenterWorkbenchActive(false);
      let view!: ReactTestRenderer;
      act(() => {
        view = create(
          <MotionLevelSettingsControl
            appearance={{ motionLevel: 'fluid', reduceMotion: false, lowSpecMode: false }}
            setAppearance={vi.fn()}
            t={mockTranslate}
            lowSpecAutoDetected={false}
          />,
        );
      });

      const generalNav = () => view.root.findByProps({ 'data-motion-preview-nav': 'general' });
      expect(generalNav().props['aria-selected']).toBe(true);

      // While Settings Center tab is hidden, 10s elapses with zero background auto-loop beats.
      act(() => {
        vi.advanceTimersByTime(10_000);
      });
      expect(generalNav().props['aria-selected']).toBe(true);

      // Reactivating the Settings Center tab resumes auto-loop on the next 2400ms beat.
      act(() => {
        setSettingsCenterWorkbenchActive(true);
      });
      act(() => {
        vi.advanceTimersByTime(2_500);
      });
      expect(generalNav().props['aria-selected']).toBe(false);

      act(() => view.unmount());
    } finally {
      setSettingsCenterWorkbenchActive(true);
      vi.useRealTimers();
    }
  });
});

describe('SettingsCenterAnimatedPane', () => {
  it('computes down, up, and none transition directions cleanly via layout effect', () => {
    const order = ['general', 'appearance', 'fonts', 'ai-providers', 'ai-mcp'];
    let view!: ReactTestRenderer;
    act(() => {
      view = create(
        <SettingsCenterAnimatedPane paneKey="general" orderKey="general" orderedKeys={order}>
          <span>General</span>
        </SettingsCenterAnimatedPane>,
      );
    });
    expect(view.root.findByProps({ className: 'gn-settings-pane-stage' }).props['data-pane-transition-dir']).toBe('none');

    act(() => {
      view.update(
        <SettingsCenterAnimatedPane paneKey="fonts" orderKey="fonts" orderedKeys={order}>
          <span>Fonts</span>
        </SettingsCenterAnimatedPane>,
      );
    });
    expect(view.root.findByProps({ className: 'gn-settings-pane-stage' }).props['data-pane-transition-dir']).toBe('down');

    act(() => {
      view.update(
        <SettingsCenterAnimatedPane paneKey="appearance" orderKey="appearance" orderedKeys={order}>
          <span>Appearance</span>
        </SettingsCenterAnimatedPane>,
      );
    });
    expect(view.root.findByProps({ className: 'gn-settings-pane-stage' }).props['data-pane-transition-dir']).toBe('up');

    act(() => {
      view.update(
        <SettingsCenterAnimatedPane paneKey="appearance-v2" orderKey="appearance" orderedKeys={order}>
          <span>Appearance v2</span>
        </SettingsCenterAnimatedPane>,
      );
    });
    expect(view.root.findByProps({ className: 'gn-settings-pane-stage' }).props['data-pane-transition-dir']).toBe('none');

    act(() => view.unmount());
  });
});

describe('SettingsSlotPluginMount target extraction', () => {
  it('supports all five host settings slots and filters non-running or degraded plugins', () => {
    expect(HOST_SETTINGS_PLUGIN_SLOTS).toEqual([
      'appearance.background',
      'ai.providers.extra',
      'editor.formatting',
      'security.audit',
      'diagnostics.tools',
    ]);

    const makePlugin = (
      id: string,
      slot: string,
      order: number,
      overrides?: Partial<PluginStatus>,
    ): PluginStatus => ({
      manifest: {
        schemaVersion: 1,
        apiVersion: 1,
        id,
        name: id,
        version: '1.0.0',
        permissions: [],
        contributes: {
          pages: [{ id: 'settings-page', title: 'Settings Page' }],
          settingsSections: [
            {
              id: `${id}-sec`,
              slot: slot as 'appearance.background',
              page: 'settings-page',
              title: `${id} title`,
              order,
            },
          ],
        },
      },
      digest: 'sha256:test',
      state: 'running',
      desiredEnabled: true,
      generation: 1,
      installedAt: '2026-12-26T00:00:00Z',
      ...overrides,
    });

    const statuses: PluginStatus[] = [
      makePlugin('plugin.b', 'ai.providers.extra', 20),
      makePlugin('plugin.a', 'ai.providers.extra', 5),
      makePlugin('plugin.stopped', 'ai.providers.extra', 1, { state: 'disabled' }),
      makePlugin('plugin.degraded', 'ai.providers.extra', 0, { manifestDegraded: true }),
      makePlugin('plugin.audit', 'security.audit', 1),
    ];

    const aiTargets = extractSettingsSlotTargets(statuses, 'ai.providers.extra');
    expect(aiTargets.map((item) => item.pluginID)).toEqual(['plugin.a', 'plugin.b']);

    const auditTargets = extractSettingsSlotTargets(statuses, 'security.audit');
    expect(auditTargets.map((item) => item.pluginID)).toEqual(['plugin.audit']);

    expect(extractSettingsSlotTargets(statuses, 'diagnostics.tools')).toEqual([]);
  });
});
