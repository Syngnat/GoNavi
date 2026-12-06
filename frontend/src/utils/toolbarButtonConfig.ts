export interface ToolbarCustomization {
  hidden: string[];
  order: string[];
}

export const DEFAULT_TOOLBAR_CUSTOMIZATION: ToolbarCustomization = {
  hidden: [],
  order: [],
};

export type TopToolbarItemGroup = 'primary' | 'objects' | 'tools' | 'ai';
export type TopToolbarLayoutScope = 'navicat' | 'classic';

export interface TopToolbarItemDef {
  id: string;
  labelKey: string;
  group: TopToolbarItemGroup;
  layoutScope?: TopToolbarLayoutScope;
}

export type QueryToolbarModeScope = 'sql-only';

export interface QueryToolbarItemDef {
  id: string;
  labelKey: string;
  locked?: boolean;
  modeScope?: QueryToolbarModeScope;
}

export const TOP_TOOLBAR_ITEMS: readonly TopToolbarItemDef[] = [
  // Primary
  { id: 'create-connection', labelKey: 'connection.new', group: 'primary' },
  { id: 'connection-groups', labelKey: 'connection.sidebar.management.title', group: 'primary' },
  { id: 'new-query', labelKey: 'query.new', group: 'primary' },
  // Objects (Navicat layout)
  { id: 'tables', labelKey: 'workbench.toolbar.tables', group: 'objects', layoutScope: 'navicat' },
  { id: 'views', labelKey: 'workbench.toolbar.views', group: 'objects', layoutScope: 'navicat' },
  { id: 'routines', labelKey: 'workbench.toolbar.functions', group: 'objects', layoutScope: 'navicat' },
  { id: 'events', labelKey: 'workbench.toolbar.events', group: 'objects', layoutScope: 'navicat' },
  { id: 'saved-queries', labelKey: 'workbench.toolbar.saved_queries', group: 'objects', layoutScope: 'navicat' },
  { id: 'backup', labelKey: 'workbench.toolbar.backup', group: 'objects', layoutScope: 'navicat' },
  { id: 'more', labelKey: 'workbench.toolbar.more', group: 'objects', layoutScope: 'navicat' },
  // Tools
  { id: 'connection-tools', labelKey: 'app.titlebar.toolbar.connection_tools', group: 'tools' },
  { id: 'data-workflow', labelKey: 'app.tools.group.workflow.title', group: 'tools' },
  { id: 'sql-tools', labelKey: 'sidebar.action.sql_tools', group: 'tools' },
  { id: 'table-ddl', labelKey: 'status_bar.action.table_ddl', group: 'tools', layoutScope: 'classic' },
  { id: 'session-workbench', labelKey: 'session_workbench.title', group: 'tools' },
  { id: 'user-management', labelKey: 'sidebar.action.user_management', group: 'tools' },
  // AI
  { id: 'ai', labelKey: 'app.titlebar.toolbar.ai', group: 'ai' },
];

export const QUERY_TOOLBAR_ITEMS: readonly QueryToolbarItemDef[] = [
  { id: 'run', labelKey: 'query_editor.action.run', locked: true },
  { id: 'execution-log', labelKey: 'log_panel.title' },
  { id: 'save', labelKey: 'query_editor.action.save' },
  { id: 'ai', labelKey: 'app.titlebar.toolbar.ai' },
  { id: 'analysis', labelKey: 'query_editor.action.analysis', modeScope: 'sql-only' },
  { id: 'more', labelKey: 'query_editor.action.more', modeScope: 'sql-only' },
  { id: 'find', labelKey: 'query_editor.action.find_in_editor', modeScope: 'sql-only' },
  { id: 'word-wrap', labelKey: 'settings.toolbar_customization.query_item.word_wrap', modeScope: 'sql-only' },
  { id: 'format', labelKey: 'query_editor.action.format_sql' },
  { id: 'format-settings', labelKey: 'settings.toolbar_customization.query_item.editor_settings', modeScope: 'sql-only' },
  { id: 'fullscreen', labelKey: 'settings.toolbar_customization.query_item.fullscreen' },
];

export const QUERY_TOOLBAR_LOCKED_IDS = ['run'] as const;
export const TOP_TOOLBAR_PLUGIN_ID_PREFIX = 'plugin-window-';

const NON_CUSTOMIZABLE_TOP_TOOLBAR_PLUGIN_IDS = new Set<string>([
  'plugin-window-failure',
  'plugin-window-retry',
]);

const MAX_PLUGIN_ID_SUFFIX_LENGTH = 128;

const TOP_TOOLBAR_ITEM_ID_SET = new Set<string>(TOP_TOOLBAR_ITEMS.map((item) => item.id));
const QUERY_TOOLBAR_ITEM_ID_SET = new Set<string>(QUERY_TOOLBAR_ITEMS.map((item) => item.id));
const QUERY_TOOLBAR_LOCKED_ID_SET = new Set<string>(QUERY_TOOLBAR_LOCKED_IDS);

export const isCustomizableTopToolbarPluginId = (id: string): boolean => {
  if (typeof id !== 'string') return false;
  if (!id.startsWith(TOP_TOOLBAR_PLUGIN_ID_PREFIX)) return false;
  if (NON_CUSTOMIZABLE_TOP_TOOLBAR_PLUGIN_IDS.has(id)) return false;
  const suffix = id.slice(TOP_TOOLBAR_PLUGIN_ID_PREFIX.length);
  return suffix.length > 0 && suffix.length <= MAX_PLUGIN_ID_SUFFIX_LENGTH && !/\s/.test(suffix);
};

const isAllowedTopToolbarId = (id: string): boolean => (
  TOP_TOOLBAR_ITEM_ID_SET.has(id) || isCustomizableTopToolbarPluginId(id)
);

const sanitizeIdList = (
  raw: unknown,
  accept: (id: string) => boolean,
): string[] => {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') continue;
    const id = entry.trim();
    if (!id || seen.has(id) || !accept(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
};

export const sanitizeTopToolbarCustomization = (raw: unknown): ToolbarCustomization => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { hidden: [], order: [] };
  }
  const source = raw as Record<string, unknown>;
  return {
    hidden: sanitizeIdList(source.hidden, isAllowedTopToolbarId),
    order: sanitizeIdList(source.order, isAllowedTopToolbarId),
  };
};

export const sanitizeQueryToolbarCustomization = (raw: unknown): ToolbarCustomization => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { hidden: [], order: [] };
  }
  const source = raw as Record<string, unknown>;
  const hidden = sanitizeIdList(
    source.hidden,
    (id) => QUERY_TOOLBAR_ITEM_ID_SET.has(id) && !QUERY_TOOLBAR_LOCKED_ID_SET.has(id),
  );
  const rawOrder = sanitizeIdList(source.order, (id) => QUERY_TOOLBAR_ITEM_ID_SET.has(id));
  const rawOrderSet = new Set(rawOrder);
  const lockedPrefix = QUERY_TOOLBAR_LOCKED_IDS.filter((id) => rawOrderSet.has(id));
  const movable = rawOrder.filter((id) => !QUERY_TOOLBAR_LOCKED_ID_SET.has(id));
  return {
    hidden,
    order: [...lockedPrefix, ...movable],
  };
};

export const resolveOrderedToolbarIds = (
  availableIds: readonly string[],
  customization: ToolbarCustomization,
  lockedIds: readonly string[] = [],
): string[] => {
  const uniqueAvailable: string[] = [];
  const availableSet = new Set<string>();
  for (const id of availableIds) {
    if (!id || availableSet.has(id)) continue;
    availableSet.add(id);
    uniqueAvailable.push(id);
  }

  const lockedSet = new Set(lockedIds);
  const emitted = new Set<string>();
  const result: string[] = [];

  for (const id of lockedIds) {
    if (availableSet.has(id) && !emitted.has(id)) {
      emitted.add(id);
      result.push(id);
    }
  }

  for (const id of customization.order) {
    if (availableSet.has(id) && !lockedSet.has(id) && !emitted.has(id)) {
      emitted.add(id);
      result.push(id);
    }
  }

  for (const id of uniqueAvailable) {
    if (!emitted.has(id)) {
      emitted.add(id);
      result.push(id);
    }
  }

  return result;
};

export const isToolbarItemVisible = (
  id: string,
  customization: ToolbarCustomization,
  lockedIds: readonly string[] = [],
): boolean => {
  if (lockedIds.includes(id)) return true;
  return !customization.hidden.includes(id);
};

export const resolveVisibleToolbarIds = (
  availableIds: readonly string[],
  customization: ToolbarCustomization,
  lockedIds: readonly string[] = [],
): string[] => (
  resolveOrderedToolbarIds(availableIds, customization, lockedIds).filter((id) => (
    isToolbarItemVisible(id, customization, lockedIds)
  ))
);

// Offset by 100 so flex order never precedes brand/titlebar chrome; unknown items sort last.
export const resolveTopToolbarItemCssOrder = (
  id: string,
  resolvedOrder: readonly string[],
): number => {
  const index = resolvedOrder.indexOf(id);
  return index >= 0 ? 100 + index : 999;
};

export const hasCustomToolbarOrder = (customization: ToolbarCustomization): boolean => (
  customization.order.length > 0
);

export const hasToolbarCustomizationChanges = (customization: ToolbarCustomization): boolean => (
  customization.hidden.length > 0 || customization.order.length > 0
);

export const toggleToolbarItemVisibility = (
  customization: ToolbarCustomization,
  id: string,
  visible: boolean,
  lockedIds: readonly string[] = [],
): ToolbarCustomization => {
  const targetId = id.trim();
  if (!targetId) return customization;
  if (!visible && lockedIds.includes(targetId)) {
    return customization;
  }
  const currentlyHidden = customization.hidden.includes(targetId);
  if (visible) {
    if (!currentlyHidden) return customization;
    return {
      ...customization,
      hidden: customization.hidden.filter((item) => item !== targetId),
    };
  }
  if (currentlyHidden) return customization;
  return {
    ...customization,
    hidden: [...customization.hidden, targetId],
  };
};

export const reorderToolbarItems = (
  customization: ToolbarCustomization,
  currentIds: readonly string[],
  activeId: string,
  overId: string,
  lockedIds: readonly string[] = [],
): ToolbarCustomization => {
  if (!activeId || !overId || activeId === overId) {
    return customization;
  }
  const lockedSet = new Set(lockedIds);
  if (lockedSet.has(activeId)) {
    return customization;
  }

  const currentOrder = resolveOrderedToolbarIds(currentIds, customization, lockedIds);
  const currentSet = new Set(currentOrder);
  if (!currentSet.has(activeId) || !currentSet.has(overId)) {
    return customization;
  }

  const lockedPrefix = currentOrder.filter((id) => lockedSet.has(id));
  const movable = currentOrder.filter((id) => !lockedSet.has(id));
  const fromIndex = movable.indexOf(activeId);
  if (fromIndex < 0) return customization;

  const toIndex = lockedSet.has(overId) ? 0 : movable.indexOf(overId);
  if (toIndex < 0 || fromIndex === toIndex) return customization;

  const nextMovable = [...movable];
  const [moved] = nextMovable.splice(fromIndex, 1);
  nextMovable.splice(toIndex, 0, moved);

  const unseenOrderIds = customization.order.filter((id) => !currentSet.has(id));
  return {
    ...customization,
    order: [...lockedPrefix, ...nextMovable, ...unseenOrderIds],
  };
};
