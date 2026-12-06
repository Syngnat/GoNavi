/** @vitest-environment jsdom */

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useWorkbenchToolbarObjectActions } from '../../appShell/hooks/useWorkbenchToolbarObjectActions';
import { I18nProvider } from '../../i18n/provider';
import { useStore } from '../../store';
import { DEFAULT_APPEARANCE } from '../../store/storeConstants';
import { DEFAULT_TOOLBAR_CUSTOMIZATION, TOP_TOOLBAR_ITEMS } from '../../utils/toolbarButtonConfig';
import { LivePreviewTitleBar } from '../settings/preferences/livePreview/LivePreviewTitleBar';
import type { TitleBarQuickAction } from '../TitleBarQuickActions';
import TitleBarQuickActionsHost from '../TitleBarQuickActionsHost';
import TitleBarActionRow from './TitleBarActionRow';

const DEFAULT_QUICK_ACTIONS: TitleBarQuickAction[] = [
  { key: 'connection-tools', label: 'Connection Tools', onClick: vi.fn() },
  { key: 'data-workflow', label: 'Data Workflow', onClick: vi.fn() },
  { key: 'sql-tools', label: 'SQL Tools', dividerBefore: true, onClick: vi.fn() },
  { key: 'session-workbench', label: 'Session Workbench', onClick: vi.fn() },
  { key: 'user-management', label: 'User Management', onClick: vi.fn() },
  { key: 'plugin-window-ssh', label: 'SSH Plugin', afterAI: true, onClick: vi.fn() },
];

const FullToolbarHarness: React.FC<{
  placement?: 'toolbar' | 'titlebar';
  quickActions?: TitleBarQuickAction[];
  trailingActions?: TitleBarQuickAction[];
}> = ({ placement = 'toolbar', quickActions = DEFAULT_QUICK_ACTIONS, trailingActions }) => {
  const objectActions = useWorkbenchToolbarObjectActions();
  const uiLayoutMode = useStore((state) => state.appearance.uiLayoutMode);
  const inline = placement === 'titlebar';
  const row = (
    <TitleBarActionRow
      placement={placement}
      display="icon-text"
      messageQueuePrimary={false}
      onNewQuery={vi.fn()}
      onNewConnection={vi.fn()}
      onManageConnectionGroups={vi.fn()}
      aiActive={false}
      onToggleAI={vi.fn()}
      objectActions={objectActions.node}
      trailingSlot={trailingActions ? <div id="gonavi-titlebar-about-action" className="gonavi-titlebar-quick-actions-slot" /> : undefined}
    />
  );

  return (
    <>
      <TitleBarQuickActionsHost label="Tools" actions={quickActions} trailingActions={trailingActions} />
      <div className="gn-v2-titlebar">
        <div className="gonavi-titlebar-leading" data-testid="leading">
          <div data-titlebar-brand-region="true"><span>GoNavi</span></div>
          {inline && row}
        </div>
      </div>
      {!inline && row}
      {inline && uiLayoutMode === 'navicat' && objectActions.node && (
        <div data-testid="object-actions-row">{objectActions.node}</div>
      )}
    </>
  );
};

describe('TopToolbarCustomization', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    useStore.setState({
      appearance: {
        ...DEFAULT_APPEARANCE,
        uiLayoutMode: 'navicat',
        titlebarActionsPlacement: 'toolbar',
        titlebarActionsDisplay: 'icon-text',
        topToolbarCustomization: { ...DEFAULT_TOOLBAR_CUSTOMIZATION },
      },
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    useStore.setState({
      appearance: {
        ...DEFAULT_APPEARANCE,
        topToolbarCustomization: { ...DEFAULT_TOOLBAR_CUSTOMIZATION },
      },
    });
    vi.unstubAllGlobals();
  });

  const renderNode = async (node: React.ReactNode) => {
    await act(async () => {
      root.render(
        <I18nProvider preference="en-US" systemLanguages={['en-US']} onPreferenceChange={vi.fn()}>
          {node}
        </I18nProvider>,
      );
    });
  };

  it('keeps default visibility, dividers, and omits inline flex order when uncustomized', async () => {
    await renderNode(<FullToolbarHarness />);

    expect(container.querySelector('[data-gonavi-create-connection-action="true"]')).not.toBeNull();
    expect(container.querySelector('[data-gonavi-connection-group-management-action="true"]')).not.toBeNull();
    expect(container.querySelector('[data-gonavi-new-query-action="true"]')).not.toBeNull();
    expect(container.querySelector('[data-gonavi-workbench-object-action="tables"]')).not.toBeNull();
    expect(container.querySelector('[data-gonavi-workbench-object-action="more"]')).not.toBeNull();
    expect(container.querySelector('[data-titlebar-quick-action="sql-tools"]')).not.toBeNull();
    expect(container.querySelector('[data-gonavi-ai-toolbar-action="true"]')).not.toBeNull();
    expect(container.querySelector('[data-titlebar-quick-action="plugin-window-ssh"]')).not.toBeNull();

    // Default dividers: sep-more in object actions, dividerBefore on sql-tools, and afterAI plugin divider.
    expect(container.querySelectorAll('[data-gonavi-workbench-object-actions="true"] .gn-titlebar-toolbar-divider')).toHaveLength(1);
    expect(container.querySelectorAll('#gonavi-titlebar-quick-actions [role="separator"]')).toHaveLength(1);
    expect(container.querySelectorAll('#gonavi-titlebar-after-ai-actions [role="separator"]')).toHaveLength(1);

    // No inline CSS order style when order is untouched.
    const buttons = Array.from(container.querySelectorAll('button'));
    expect(buttons.every((btn) => btn.style.order === '')).toBe(true);
  });

  it('hides items across primary, object, quick, AI, and plugin groups while keeping plugin error/retry visible', async () => {
    useStore.getState().setAppearance({
      topToolbarCustomization: {
        hidden: [
          'create-connection',
          'tables',
          'connection-tools',
          'ai',
          'plugin-window-ssh',
          'plugin-window-failure',
          'plugin-window-retry',
        ],
        order: [],
      },
    });

    await renderNode(
      <FullToolbarHarness
        quickActions={[
          ...DEFAULT_QUICK_ACTIONS,
          { key: 'plugin-window-failure', label: 'Plugin error', disabled: true },
          { key: 'plugin-window-retry', label: 'Retry', onClick: vi.fn() },
        ]}
      />,
    );

    expect(container.querySelector('[data-gonavi-create-connection-action="true"]')).toBeNull();
    expect(container.querySelector('[data-gonavi-new-query-action="true"]')).not.toBeNull();
    expect(container.querySelector('[data-gonavi-workbench-object-action="tables"]')).toBeNull();
    expect(container.querySelector('[data-gonavi-workbench-object-action="views"]')).not.toBeNull();
    expect(container.querySelector('[data-titlebar-quick-action="connection-tools"]')).toBeNull();
    expect(container.querySelector('[data-titlebar-quick-action="data-workflow"]')).not.toBeNull();
    expect(container.querySelector('[data-gonavi-ai-toolbar-action="true"]')).toBeNull();
    expect(container.querySelector('[data-titlebar-quick-action="plugin-window-ssh"]')).toBeNull();

    // Non-customizable plugin fallback actions must remain visible.
    expect(container.querySelector('[data-titlebar-quick-action="plugin-window-failure"]')).not.toBeNull();
    expect(container.querySelector('[data-titlebar-quick-action="plugin-window-retry"]')).not.toBeNull();
  });

  it('suppresses all orphan dividers and empty wrappers when groups are hidden', async () => {
    // 1. Hide primary group completely -> no wrapper rendered (avoids orphan ::after divider).
    // 2. Hide all object buttons except more -> sep-more omitted.
    // 3. Hide connection-tools & data-workflow -> sql-tools divider omitted.
    useStore.getState().setAppearance({
      topToolbarCustomization: {
        hidden: [
          'create-connection',
          'connection-groups',
          'new-query',
          'tables',
          'views',
          'routines',
          'events',
          'saved-queries',
          'backup',
          'connection-tools',
          'data-workflow',
        ],
        order: [],
      },
    });

    await renderNode(<FullToolbarHarness />);

    expect(container.querySelector('[data-titlebar-primary-actions="true"]')).toBeNull();
    expect(container.querySelector('[data-gonavi-workbench-object-action="more"]')).not.toBeNull();
    expect(container.querySelectorAll('[data-gonavi-workbench-object-actions="true"] .gn-titlebar-toolbar-divider')).toHaveLength(0);
    expect(container.querySelectorAll('#gonavi-titlebar-quick-actions [role="separator"]')).toHaveLength(0);

    // 4. Hide all object items including more -> object row is omitted in inline Navicat mode.
    await act(async () => {
      useStore.getState().setAppearance({
        titlebarActionsPlacement: 'titlebar',
        topToolbarCustomization: {
          hidden: TOP_TOOLBAR_ITEMS.map((item) => item.id),
          order: [],
        },
      });
    });

    await renderNode(<FullToolbarHarness placement="titlebar" />);

    expect(container.querySelector('[data-testid="object-actions-row"]')).toBeNull();
    // 5. All non-plugin items hidden -> afterAI plugin divider is omitted too.
    expect(container.querySelector('[data-titlebar-quick-action="plugin-window-ssh"]')).not.toBeNull();
    expect(container.querySelectorAll('#gonavi-titlebar-after-ai-actions [role="separator"]')).toHaveLength(0);
  });

  it('applies cross-producer CSS flex order and omits group dividers when custom order is active', async () => {
    useStore.getState().setAppearance({
      titlebarActionsPlacement: 'titlebar',
      topToolbarCustomization: {
        hidden: [],
        order: ['ai', 'plugin-window-ssh', 'new-query', 'sql-tools', 'tables', 'create-connection'],
      },
    });

    await renderNode(
      <FullToolbarHarness
        placement="titlebar"
        trailingActions={[{ key: 'plugins', label: 'Plugins', onClick: vi.fn() }]}
      />,
    );

    const inlineGroup = container.querySelector('.gonavi-titlebar-inline-actions');
    expect(inlineGroup?.getAttribute('data-toolbar-custom-order')).toBe('true');

    const ai = container.querySelector<HTMLButtonElement>('[data-gonavi-ai-toolbar-action="true"]')!;
    const plugin = container.querySelector<HTMLButtonElement>('[data-titlebar-quick-action="plugin-window-ssh"]')!;
    const newQuery = container.querySelector<HTMLButtonElement>('[data-gonavi-new-query-action="true"]')!;
    const sqlTools = container.querySelector<HTMLButtonElement>('[data-titlebar-quick-action="sql-tools"]')!;
    const tables = container.querySelector<HTMLButtonElement>('[data-gonavi-workbench-object-action="tables"]')!;
    const createConn = container.querySelector<HTMLButtonElement>('[data-gonavi-create-connection-action="true"]')!;
    const trailingPlugins = container.querySelector<HTMLButtonElement>('[data-titlebar-quick-action="plugins"]')!;

    expect(Number(ai.style.order)).toBe(100);
    expect(Number(plugin.style.order)).toBe(101);
    expect(Number(newQuery.style.order)).toBe(102);
    expect(Number(sqlTools.style.order)).toBe(103);
    expect(Number(tables.style.order)).toBe(104);
    expect(Number(createConn.style.order)).toBe(105);
    expect(Number(trailingPlugins.style.order)).toBe(999);

    // Primary DOM order matches custom order within its group too (new-query precedes create-connection).
    expect(newQuery.compareDocumentPosition(createConn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Dividers are suppressed when custom ordering is active.
    expect(container.querySelectorAll('.gn-titlebar-toolbar-divider')).toHaveLength(0);

    // Brand region stays without inline flex order (remains at default order 0).
    const brand = container.querySelector<HTMLElement>('[data-titlebar-brand-region="true"]')!;
    expect(brand.style.order).toBe('');
  });

  it('updates LivePreviewTitleBar and LivePreviewObjectActions from topToolbarCustomization', async () => {
    useStore.getState().setAppearance({
      topToolbarCustomization: {
        hidden: ['create-connection', 'routines', 'more', 'data-workflow'],
        order: ['ai', 'sql-tools', 'new-query', 'views', 'tables'],
      },
    });

    await renderNode(
      <LivePreviewTitleBar
        mode="navicat"
        placement="toolbar"
        onNewConnection={vi.fn()}
        onNewQuery={vi.fn()}
        onLocalAction={vi.fn()}
      />,
    );

    expect(container.querySelector('[data-gonavi-create-connection-action="true"]')).toBeNull();
    expect(container.querySelector('[data-gonavi-workbench-object-action="functions"]')).toBeNull();
    expect(container.querySelector('[data-gonavi-workbench-object-action="open_table"]')).toBeNull();
    expect(container.querySelector('[data-titlebar-quick-action="data-workflow"]')).toBeNull();

    const ai = container.querySelector<HTMLButtonElement>('[data-titlebar-quick-action="ai"]')!;
    const sql = container.querySelector<HTMLButtonElement>('[data-titlebar-quick-action="sql-tools"]')!;
    const newQuery = container.querySelector<HTMLButtonElement>('[data-gonavi-new-query-action="true"]')!;
    const views = container.querySelector<HTMLButtonElement>('[data-gonavi-workbench-object-action="views"]')!;
    const tables = container.querySelector<HTMLButtonElement>('[data-gonavi-workbench-object-action="tables"]')!;

    expect(Number(ai.style.order)).toBeLessThan(Number(sql.style.order));
    expect(Number(sql.style.order)).toBeLessThan(Number(newQuery.style.order));
    expect(Number(newQuery.style.order)).toBeLessThan(Number(views.style.order));
    expect(Number(views.style.order)).toBeLessThan(Number(tables.style.order));
    expect(container.querySelectorAll('.gn-titlebar-toolbar-divider')).toHaveLength(0);
  });
});
