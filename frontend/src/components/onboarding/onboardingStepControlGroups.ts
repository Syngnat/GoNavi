import type { ThemeMode, ThemePreference } from '../../store/storeStateTypes';
import type { AIChatOpenMode, AppearanceSettings, QueryOptions } from '../../store/storeStateTypes';
import type { OnboardingGuideControlPreset } from '../../utils/onboardingGuideCatalog';
import {
  DEFAULT_TOOLBAR_CUSTOMIZATION,
  QUERY_TOOLBAR_ITEMS,
  QUERY_TOOLBAR_LOCKED_IDS,
  TOP_TOOLBAR_ITEMS,
  type TopToolbarItemGroup,
  type ToolbarCustomization,
  isToolbarItemVisible,
  toggleToolbarItemVisibility,
} from '../../utils/toolbarButtonConfig';

export interface ControlChipItem {
  id: string;
  label: string;
  active: boolean;
  locked?: boolean;
  onToggle: () => void;
}

export interface ControlGroupDef {
  id: string;
  label: string;
  items: ControlChipItem[];
}

export interface OnboardingControlsContext {
  preset: OnboardingGuideControlPreset;
  t: (key: string) => string;
  appearance: AppearanceSettings;
  queryOptions: QueryOptions;
  themePreference: ThemePreference;
  aiPanelVisible: boolean;
  aiChatOpenMode: AIChatOpenMode;
  setAppearance: (patch: Partial<AppearanceSettings>) => void;
  setQueryOptions: (patch: Partial<QueryOptions>) => void;
  setTheme: (theme: ThemeMode) => void;
  setThemePreference: (themePreference: ThemePreference) => void;
  setAIPanelVisible: (visible: boolean) => void;
  setAIChatOpenMode: (mode: AIChatOpenMode) => void;
}

const TOP_TOOLBAR_GROUP_ORDER: readonly TopToolbarItemGroup[] = [
  'primary',
  'objects',
  'tools',
  'ai',
];

const QUERY_CORE_IDS = new Set<string>(['run', 'save', 'execution-log', 'ai']);
const WORKFLOW_TOP_TOOLBAR_IDS = [
  'data-workflow',
  'sql-tools',
  'session-workbench',
  'user-management',
] as const;

const getTopCustomization = (ctx: OnboardingControlsContext): ToolbarCustomization =>
  ctx.appearance.topToolbarCustomization ?? DEFAULT_TOOLBAR_CUSTOMIZATION;

const getQueryCustomization = (ctx: OnboardingControlsContext): ToolbarCustomization =>
  ctx.appearance.queryToolbarCustomization ?? DEFAULT_TOOLBAR_CUSTOMIZATION;

const toggleTopItem = (ctx: OnboardingControlsContext, itemId: string) => {
  const top = getTopCustomization(ctx);
  const active = isToolbarItemVisible(itemId, top);
  ctx.setAppearance({
    topToolbarCustomization: toggleToolbarItemVisibility(top, itemId, !active),
  });
};

const toggleQueryItem = (ctx: OnboardingControlsContext, itemId: string, locked?: boolean) => {
  if (locked) return;
  const query = getQueryCustomization(ctx);
  const active = isToolbarItemVisible(itemId, query, QUERY_TOOLBAR_LOCKED_IDS);
  ctx.setAppearance({
    queryToolbarCustomization: toggleToolbarItemVisibility(
      query,
      itemId,
      !active,
      QUERY_TOOLBAR_LOCKED_IDS,
    ),
  });
};

const buildTopToolbarGroups = (ctx: OnboardingControlsContext): ControlGroupDef[] => {
  const uiLayoutMode = ctx.appearance.uiLayoutMode ?? 'classic';
  const top = getTopCustomization(ctx);
  const available = TOP_TOOLBAR_ITEMS.filter(
    (item) => !item.layoutScope || item.layoutScope === uiLayoutMode,
  );
  return TOP_TOOLBAR_GROUP_ORDER.map((group) => ({
    id: group,
    label: ctx.t(`settings.toolbar_customization.group.${group}`),
    items: available
      .filter((item) => item.group === group)
      .map((item) => ({
        id: `top-toolbar:${item.id}`,
        label: ctx.t(item.labelKey),
        active: isToolbarItemVisible(item.id, top),
        onToggle: () => toggleTopItem(ctx, item.id),
      })),
  })).filter((group) => group.items.length > 0);
};

const buildQueryToolbarGroups = (ctx: OnboardingControlsContext): ControlGroupDef[] => {
  const query = getQueryCustomization(ctx);
  const toChip = (item: (typeof QUERY_TOOLBAR_ITEMS)[number]): ControlChipItem => {
    const locked = Boolean(item.locked);
    return {
      id: `query-toolbar:${item.id}`,
      label: ctx.t(item.labelKey),
      locked,
      active: isToolbarItemVisible(item.id, query, QUERY_TOOLBAR_LOCKED_IDS),
      onToggle: () => toggleQueryItem(ctx, item.id, locked),
    };
  };
  return [
    {
      id: 'query-core',
      label: ctx.t('onboarding.guide.controls.group.query_core'),
      items: QUERY_TOOLBAR_ITEMS.filter((item) => QUERY_CORE_IDS.has(item.id)).map(toChip),
    },
    {
      id: 'query-editing',
      label: ctx.t('onboarding.guide.controls.group.query_editing'),
      items: QUERY_TOOLBAR_ITEMS.filter((item) => !QUERY_CORE_IDS.has(item.id)).map(toChip),
    },
  ];
};

const buildSidebarTreeGroups = (ctx: OnboardingControlsContext): ControlGroupDef[] => {
  const singleDb = ctx.appearance.sidebarSingleDatabaseExpansion === true;
  const autoCollapse = ctx.appearance.workbenchSidebarAutoCollapse === true;
  const doubleClick = ctx.appearance.tableDoubleClickAction ?? 'open-data';
  return [
    {
      id: 'sidebar-tree',
      label: ctx.t('onboarding.guide.controls.group.sidebar_tree'),
      items: [
        {
          id: 'single-database',
          label: ctx.t('app.theme.appearance.single_database_expansion_title'),
          active: singleDb,
          onToggle: () => ctx.setAppearance({ sidebarSingleDatabaseExpansion: !singleDb }),
        },
        {
          id: 'sidebar-auto-collapse',
          label: ctx.t('app.theme.appearance.workbench_sidebar_auto_collapse_title'),
          active: autoCollapse,
          onToggle: () => ctx.setAppearance({ workbenchSidebarAutoCollapse: !autoCollapse }),
        },
      ],
    },
    {
      id: 'table-double-click',
      label: ctx.t('app.theme.data_table.table_double_click_action'),
      items: [
        {
          id: 'double-click-open-data',
          label: ctx.t('app.theme.data_table.table_double_click_action.open_data'),
          active: doubleClick === 'open-data',
          onToggle: () => ctx.setAppearance({ tableDoubleClickAction: 'open-data' }),
        },
        {
          id: 'double-click-open-design',
          label: ctx.t('app.theme.data_table.table_double_click_action.open_design'),
          active: doubleClick === 'open-design',
          onToggle: () => ctx.setAppearance({ tableDoubleClickAction: 'open-design' }),
        },
      ],
    },
  ];
};

const buildSidebarSearchGroups = (ctx: OnboardingControlsContext): ControlGroupDef[] => {
  const searchMode = ctx.appearance.v2SidebarSearchMode ?? 'command';
  return [
    {
      id: 'sidebar-search-mode',
      label: ctx.t('app.theme.ui_version.sidebar_search.title'),
      items: [
        {
          id: 'sidebar-search-command',
          label: ctx.t('app.theme.ui_version.sidebar_search.command'),
          active: searchMode === 'command',
          onToggle: () => ctx.setAppearance({ v2SidebarSearchMode: 'command' }),
        },
        {
          id: 'sidebar-search-filter',
          label: ctx.t('app.theme.ui_version.sidebar_search.filter'),
          active: searchMode === 'filter',
          onToggle: () => ctx.setAppearance({ v2SidebarSearchMode: 'filter' }),
        },
      ],
    },
  ];
};

const buildAiAssistantGroups = (ctx: OnboardingControlsContext): ControlGroupDef[] => {
  const top = getTopCustomization(ctx);
  const query = getQueryCustomization(ctx);
  const openMode = ctx.aiChatOpenMode ?? 'dock';
  return [
    {
      id: 'ai-entries',
      label: ctx.t('onboarding.guide.controls.group.ai_entries'),
      items: [
        {
          id: 'ai-top-toolbar',
          label: ctx.t('onboarding.guide.controls.toggle.ai_top_toolbar'),
          active: isToolbarItemVisible('ai', top),
          onToggle: () => toggleTopItem(ctx, 'ai'),
        },
        {
          id: 'ai-query-toolbar',
          label: ctx.t('onboarding.guide.controls.toggle.ai_query_toolbar'),
          active: isToolbarItemVisible('ai', query, QUERY_TOOLBAR_LOCKED_IDS),
          onToggle: () => toggleQueryItem(ctx, 'ai'),
        },
        {
          id: 'ai-panel-visible',
          label: ctx.t('onboarding.guide.controls.toggle.ai_panel'),
          active: ctx.aiPanelVisible === true,
          onToggle: () => ctx.setAIPanelVisible(!ctx.aiPanelVisible),
        },
      ],
    },
    {
      id: 'ai-open-mode',
      label: ctx.t('ai_settings.open_mode.title'),
      items: [
        {
          id: 'ai-open-dock',
          label: ctx.t('ai_settings.open_mode.dock.label'),
          active: openMode === 'dock',
          onToggle: () => ctx.setAIChatOpenMode('dock'),
        },
        {
          id: 'ai-open-detached',
          label: ctx.t('ai_settings.open_mode.detached.label'),
          active: openMode === 'detached',
          onToggle: () => ctx.setAIChatOpenMode('detached'),
        },
      ],
    },
  ];
};

const buildDataWorkflowGroups = (ctx: OnboardingControlsContext): ControlGroupDef[] => {
  const top = getTopCustomization(ctx);
  const showSqlLog = ctx.queryOptions.showSqlExecutionLog !== false;
  const showRowNumber = ctx.appearance.showDataTableRowNumber === true;
  const showBorders = ctx.appearance.showDataTableVerticalBorders === true;
  const workflowItems = WORKFLOW_TOP_TOOLBAR_IDS
    .map((id) => TOP_TOOLBAR_ITEMS.find((item) => item.id === id))
    .filter((item): item is NonNullable<typeof item> => Boolean(item));
  return [
    {
      id: 'workflow-entries',
      label: ctx.t('onboarding.guide.controls.group.workflow_entries'),
      items: workflowItems.map((item) => ({
        id: item.id,
        label: ctx.t(item.labelKey),
        active: isToolbarItemVisible(item.id, top),
        onToggle: () => toggleTopItem(ctx, item.id),
      })),
    },
    {
      id: 'query-data',
      label: ctx.t('onboarding.guide.controls.group.query_data'),
      items: [
        {
          id: 'show-sql-log',
          label: ctx.t('app.theme.data_table.show_sql_execution_log'),
          active: showSqlLog,
          onToggle: () => ctx.setQueryOptions({ showSqlExecutionLog: !showSqlLog }),
        },
        {
          id: 'show-row-number',
          label: ctx.t('app.theme.data_table.row_number'),
          active: showRowNumber,
          onToggle: () => ctx.setAppearance({ showDataTableRowNumber: !showRowNumber }),
        },
        {
          id: 'show-vertical-borders',
          label: ctx.t('app.theme.data_table.vertical_borders'),
          active: showBorders,
          onToggle: () => ctx.setAppearance({ showDataTableVerticalBorders: !showBorders }),
        },
      ],
    },
  ];
};

const buildAppearanceLayoutGroups = (ctx: OnboardingControlsContext): ControlGroupDef[] => {
  const isNavicat = (ctx.appearance.uiLayoutMode ?? 'classic') === 'navicat';
  const transparency = ctx.appearance.enabled === true;
  const reduceMotion = ctx.appearance.reduceMotion === true;
  return [
    {
      id: 'theme-mode',
      label: ctx.t('app.theme.mode_title'),
      items: [
        {
          id: 'theme-light',
          label: ctx.t('app.theme.mode.light.label'),
          active: ctx.themePreference === 'light',
          onToggle: () => {
            ctx.setThemePreference('light');
            ctx.setTheme('light');
          },
        },
        {
          id: 'theme-dark',
          label: ctx.t('app.theme.mode.dark.label'),
          active: ctx.themePreference === 'dark',
          onToggle: () => {
            ctx.setThemePreference('dark');
            ctx.setTheme('dark');
          },
        },
        {
          id: 'theme-system',
          label: ctx.t('app.theme.mode.system.label'),
          active: ctx.themePreference === 'system',
          onToggle: () => ctx.setThemePreference('system'),
        },
      ],
    },
    {
      id: 'layout-effects',
      label: ctx.t('onboarding.guide.controls.group.layout_effects'),
      items: [
        {
          id: 'layout-navicat',
          label: ctx.t('app.theme.appearance.navicat_layout_title'),
          active: isNavicat,
          onToggle: () => ctx.setAppearance({ uiLayoutMode: isNavicat ? 'classic' : 'navicat' }),
        },
        {
          id: 'appearance-transparency',
          label: ctx.t('app.theme.appearance.transparency_blur_title'),
          active: transparency,
          onToggle: () => ctx.setAppearance({ enabled: !transparency }),
        },
        {
          id: 'reduce-motion',
          label: ctx.t('app.theme.appearance.reduce_motion'),
          active: reduceMotion,
          onToggle: () => ctx.setAppearance({ reduceMotion: !reduceMotion }),
        },
      ],
    },
  ];
};

const PRESET_BUILDERS: Record<
  OnboardingGuideControlPreset,
  (ctx: OnboardingControlsContext) => ControlGroupDef[]
> = {
  'top-toolbar': buildTopToolbarGroups,
  'query-toolbar': buildQueryToolbarGroups,
  'sidebar-tree': buildSidebarTreeGroups,
  'sidebar-search': buildSidebarSearchGroups,
  'ai-assistant': buildAiAssistantGroups,
  'data-workflows': buildDataWorkflowGroups,
  'appearance-layout': buildAppearanceLayoutGroups,
};

export const buildOnboardingControlGroups = (ctx: OnboardingControlsContext): ControlGroupDef[] =>
  PRESET_BUILDERS[ctx.preset](ctx);
