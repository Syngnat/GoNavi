// @vitest-environment jsdom
import React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../i18n';
import { useStore } from '../../store';
import type { OnboardingGuideControlPreset } from '../../utils/onboardingGuideCatalog';
import { buildOverlayWorkbenchTheme } from '../../utils/overlayWorkbenchTheme';
import OnboardingStepControls from './OnboardingStepControls';

vi.mock('../../i18n/provider', () => ({
  useI18n: () => ({ t }),
  useOptionalI18n: () => ({ t }),
}));

vi.mock('@ant-design/icons', async () => {
  const ReactModule = await import('react');
  const Icon = (props: Record<string, unknown>) => ReactModule.createElement('i', props);
  return {
    CheckOutlined: Icon,
    LockOutlined: Icon,
  };
});

const overlayTheme = buildOverlayWorkbenchTheme(false);

const initialSnapshot = (() => {
  const s = useStore.getState();
  return {
    appearance: structuredClone(s.appearance),
    queryOptions: structuredClone(s.queryOptions),
    theme: s.theme,
    themePreference: s.themePreference,
    aiPanelVisible: s.aiPanelVisible,
    aiChatOpenMode: s.aiChatOpenMode,
    detachedAIChatWindow: s.detachedAIChatWindow,
  };
})();

const restoreStore = () => {
  useStore.setState({
    appearance: structuredClone(initialSnapshot.appearance),
    queryOptions: structuredClone(initialSnapshot.queryOptions),
    theme: initialSnapshot.theme,
    themePreference: initialSnapshot.themePreference,
    aiPanelVisible: initialSnapshot.aiPanelVisible,
    aiChatOpenMode: initialSnapshot.aiChatOpenMode,
    detachedAIChatWindow: initialSnapshot.detachedAIChatWindow,
  });
};

const renderControls = (preset: OnboardingGuideControlPreset): ReactTestRenderer => {
  let renderer: ReactTestRenderer;
  act(() => {
    renderer = create(
      <OnboardingStepControls preset={preset} darkMode={false} overlayTheme={overlayTheme} />,
    );
  });
  return renderer!;
};

const findToggle = (root: ReactTestInstance, toggleId: string): ReactTestInstance | undefined =>
  root.findAll((node) => node.type === 'button' && node.props['data-onboarding-toggle'] === toggleId)[0];

describe('OnboardingStepControls', () => {
  beforeEach(() => {
    restoreStore();
  });

  afterEach(() => {
    restoreStore();
  });

  it('filters top-toolbar groups by layout mode, toggles visibility, and resets hidden items', () => {
    useStore.getState().setAppearance({
      uiLayoutMode: 'classic',
      topToolbarCustomization: { hidden: [], order: [] },
    });
    const renderer = renderControls('top-toolbar');

    expect(
      renderer.root.findAll((n) => n.props['data-onboarding-control-group'] === 'objects'),
    ).toHaveLength(0);
    expect(findToggle(renderer.root, 'top-toolbar:table-ddl')).toBeDefined();

    const aiChip = findToggle(renderer.root, 'top-toolbar:ai')!;
    expect(aiChip.props['data-active']).toBe('true');

    act(() => {
      aiChip.props.onClick();
    });
    expect(useStore.getState().appearance.topToolbarCustomization.hidden).toContain('ai');

    const resetBtn = renderer.root.find(
      (n) => n.type === 'button' && n.props['data-onboarding-controls-reset'] === 'top-toolbar',
    );
    act(() => {
      resetBtn.props.onClick();
    });
    expect(useStore.getState().appearance.topToolbarCustomization.hidden).toEqual([]);

    act(() => {
      useStore.getState().setAppearance({ uiLayoutMode: 'navicat' });
    });
    expect(
      renderer.root.findAll((n) => n.props['data-onboarding-control-group'] === 'objects'),
    ).toHaveLength(1);
    expect(findToggle(renderer.root, 'top-toolbar:table-ddl')).toBeUndefined();

    act(() => {
      renderer.unmount();
    });
  });

  it('keeps run locked in query-toolbar and toggles optional items', () => {
    useStore.getState().setAppearance({
      queryToolbarCustomization: { hidden: [], order: [] },
    });
    const renderer = renderControls('query-toolbar');

    const runChip = findToggle(renderer.root, 'query-toolbar:run')!;
    expect(runChip.props.disabled).toBe(true);
    expect(runChip.props['data-locked']).toBe('true');

    const formatChip = findToggle(renderer.root, 'query-toolbar:format')!;
    act(() => {
      runChip.props.onClick();
      formatChip.props.onClick();
    });
    expect(useStore.getState().appearance.queryToolbarCustomization.hidden).toEqual(['format']);

    act(() => {
      renderer.unmount();
    });
  });

  it('toggles sidebar-tree, sidebar-search, ai-assistant, data-workflows, and appearance-layout settings', () => {
    const sidebarTree = renderControls('sidebar-tree');
    act(() => {
      findToggle(sidebarTree.root, 'single-database')!.props.onClick();
      findToggle(sidebarTree.root, 'double-click-open-design')!.props.onClick();
    });
    expect(useStore.getState().appearance.sidebarSingleDatabaseExpansion).toBe(true);
    expect(useStore.getState().appearance.tableDoubleClickAction).toBe('open-design');
    act(() => sidebarTree.unmount());

    const sidebarSearch = renderControls('sidebar-search');
    act(() => {
      findToggle(sidebarSearch.root, 'sidebar-search-filter')!.props.onClick();
    });
    expect(useStore.getState().appearance.v2SidebarSearchMode).toBe('filter');
    act(() => sidebarSearch.unmount());

    const aiControls = renderControls('ai-assistant');
    act(() => {
      findToggle(aiControls.root, 'ai-panel-visible')!.props.onClick();
      findToggle(aiControls.root, 'ai-open-detached')!.props.onClick();
    });
    expect(useStore.getState().aiPanelVisible).toBe(true);
    expect(useStore.getState().aiChatOpenMode).toBe('detached');
    act(() => aiControls.unmount());

    const workflows = renderControls('data-workflows');
    const rowNumberBefore = useStore.getState().appearance.showDataTableRowNumber === true;
    act(() => {
      findToggle(workflows.root, 'show-sql-log')!.props.onClick();
      findToggle(workflows.root, 'show-row-number')!.props.onClick();
    });
    expect(useStore.getState().queryOptions.showSqlExecutionLog).toBe(false);
    expect(useStore.getState().appearance.showDataTableRowNumber).toBe(!rowNumberBefore);
    act(() => workflows.unmount());

    const appearanceControls = renderControls('appearance-layout');
    const transparencyBefore = useStore.getState().appearance.enabled === true;
    act(() => {
      findToggle(appearanceControls.root, 'theme-dark')!.props.onClick();
      findToggle(appearanceControls.root, 'layout-navicat')!.props.onClick();
      findToggle(appearanceControls.root, 'appearance-transparency')!.props.onClick();
    });
    expect(useStore.getState().themePreference).toBe('dark');
    expect(useStore.getState().theme).toBe('dark');
    expect(useStore.getState().appearance.uiLayoutMode).toBe('navicat');
    expect(useStore.getState().appearance.enabled).toBe(!transparencyBefore);
    act(() => appearanceControls.unmount());
  });
});
