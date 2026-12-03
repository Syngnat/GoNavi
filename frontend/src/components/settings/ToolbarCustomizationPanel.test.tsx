// @vitest-environment jsdom
import React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Switch } from 'antd';
import { t } from '../../i18n';
import { useStore } from '../../store';
import { DEFAULT_APPEARANCE } from '../../store/storeConstants';
import { DEFAULT_TOOLBAR_CUSTOMIZATION, type ToolbarCustomization } from '../../utils/toolbarButtonConfig';
import ToolbarCustomizationPanel, { type ToolbarCustomizationItem } from './ToolbarCustomizationPanel';
import QueryToolbarCustomizationSection from './QueryToolbarCustomizationSection';
import TopToolbarCustomizationSection from './TopToolbarCustomizationSection';
import { pluginAPI } from '../../plugins/api';

vi.mock('../../i18n/provider', () => ({
  useI18n: () => ({ t }),
  useOptionalI18n: () => ({ t }),
}));

const SAMPLE_ITEMS: ToolbarCustomizationItem[] = [
  { id: 'run', label: 'Run', locked: true, badge: 'Required', badgeTone: 'locked' },
  { id: 'save', label: 'Save' },
  { id: 'ai', label: 'AI' },
  { id: 'format', label: 'Format', badge: 'SQL Only', badgeTone: 'scope' },
];

function getRowIds(view: ReactTestRenderer): string[] {
  return view.root
    .findAll((node) => typeof node.props['data-toolbar-custom-item'] === 'string')
    .map((node) => String(node.props['data-toolbar-custom-item']));
}

function getRow(view: ReactTestRenderer, id: string): ReactTestInstance {
  return view.root.find((node) => node.props['data-toolbar-custom-item'] === id);
}

describe('ToolbarCustomizationPanel', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useStore.setState({
      appearance: {
        ...DEFAULT_APPEARANCE,
        topToolbarCustomization: { ...DEFAULT_TOOLBAR_CUSTOMIZATION },
        queryToolbarCustomization: { ...DEFAULT_TOOLBAR_CUSTOMIZATION },
      },
    });
  });

  it('toggles visibility, locks required items, reorders with move buttons, shows all, and resets', () => {
    let state: ToolbarCustomization = { hidden: [], order: [] };
    let view!: ReactTestRenderer;

    const renderPanel = () => (
      <ToolbarCustomizationPanel
        items={SAMPLE_ITEMS}
        customization={state}
        lockedIds={['run']}
        onChange={(next) => {
          state = next;
          view.update(renderPanel());
        }}
      />
    );

    act(() => {
      view = create(renderPanel());
    });

    try {
      expect(getRowIds(view)).toEqual(['run', 'save', 'ai', 'format']);

      // Locked item cannot be toggled, dragged, or moved.
      const runRow = getRow(view, 'run');
      expect(runRow.findByType(Switch).props.disabled).toBe(true);
      expect(runRow.findByProps({ className: 'gn-toolbar-custom-drag-handle' }).props.disabled).toBe(true);
      expect(runRow.findByProps({ 'data-toolbar-move-up': 'run' }).props.disabled).toBe(true);
      expect(runRow.findByProps({ 'data-toolbar-move-down': 'run' }).props.disabled).toBe(true);

      // Item directly below locked run cannot move up above run.
      const saveRow = getRow(view, 'save');
      expect(saveRow.findByProps({ 'data-toolbar-move-up': 'save' }).props.disabled).toBe(true);
      expect(saveRow.findByProps({ 'data-toolbar-move-down': 'save' }).props.disabled).toBe(false);

      // Hide 'save' via Switch.
      act(() => {
        saveRow.findByType(Switch).props.onChange(false);
      });
      expect(state.hidden).toEqual(['save']);
      expect(getRow(view, 'save').props['data-toolbar-custom-visible']).toBe('false');

      // Move 'ai' up before 'save'.
      act(() => {
        getRow(view, 'ai').findByProps({ 'data-toolbar-move-up': 'ai' }).props.onClick();
      });
      expect(state.order).toEqual(['run', 'ai', 'save', 'format']);
      expect(getRowIds(view)).toEqual(['run', 'ai', 'save', 'format']);

      // Move 'ai' down back after 'save'.
      act(() => {
        getRow(view, 'ai').findByProps({ 'data-toolbar-move-down': 'ai' }).props.onClick();
      });
      expect(state.order).toEqual(['run', 'save', 'ai', 'format']);
      expect(getRowIds(view)).toEqual(['run', 'save', 'ai', 'format']);

      // Show All clears hidden while keeping custom order.
      const showAllButton = view.root.findByProps({ 'data-toolbar-action': 'show-all' });
      expect(showAllButton.props.disabled).toBe(false);
      act(() => {
        showAllButton.props.onClick();
      });
      expect(state.hidden).toEqual([]);
      expect(state.order).toEqual(['run', 'save', 'ai', 'format']);
      expect(view.root.findByProps({ 'data-toolbar-action': 'show-all' }).props.disabled).toBe(true);

      // Reset restores default { hidden: [], order: [] }.
      const resetButton = view.root.findByProps({ 'data-toolbar-action': 'reset' });
      expect(resetButton.props.disabled).toBe(false);
      act(() => {
        resetButton.props.onClick();
      });
      expect(state).toEqual({ hidden: [], order: [] });
      expect(view.root.findByProps({ 'data-toolbar-action': 'reset' }).props.disabled).toBe(true);
    } finally {
      act(() => view.unmount());
    }
  });

  it('persists query toolbar changes through useStore and keeps run locked', () => {
    let view!: ReactTestRenderer;
    act(() => {
      view = create(<QueryToolbarCustomizationSection />);
    });

    try {
      expect(getRow(view, 'run').findByType(Switch).props.disabled).toBe(true);

      act(() => {
        getRow(view, 'fullscreen').findByType(Switch).props.onChange(false);
      });
      expect(useStore.getState().appearance.queryToolbarCustomization.hidden).toEqual(['fullscreen']);

      act(() => {
        getRow(view, 'save').findByProps({ 'data-toolbar-move-up': 'save' }).props.onClick();
      });
      const { order } = useStore.getState().appearance.queryToolbarCustomization;
      expect(order[0]).toBe('run');
      expect(order[1]).toBe('save');
      expect(order[2]).toBe('execution-log');
    } finally {
      act(() => view.unmount());
    }
  });

  it('persists top toolbar changes and includes running tool-location plugins', async () => {
    vi.spyOn(pluginAPI, 'list').mockResolvedValue([
      {
        digest: 'sha256:abc',
        generation: 1,
        desiredEnabled: true,
        state: 'running',
        manifest: {
          id: 'ssh-tool',
          name: 'SSH Terminal',
          version: '1.0.0',
          window: { title: 'SSH', width: 800, height: 600 },
          contributes: {
            navigation: [{ id: 'nav-ssh', location: 'tools', target: 'window' }],
          },
        },
      } as never,
    ]);

    let view!: ReactTestRenderer;
    await act(async () => {
      view = create(<TopToolbarCustomizationSection />);
      await Promise.resolve();
    });

    try {
      expect(getRowIds(view)).toContain('plugin-window-ssh-tool');
      expect(getRowIds(view)).toContain('ai');

      act(() => {
        getRow(view, 'plugin-window-ssh-tool').findByType(Switch).props.onChange(false);
      });
      expect(useStore.getState().appearance.topToolbarCustomization.hidden).toEqual([
        'plugin-window-ssh-tool',
      ]);
    } finally {
      act(() => view.unmount());
    }
  });
});
