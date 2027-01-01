import type {
  PluginDataGridCellRenderer,
  PluginQueryEditorAction,
  PluginStatus,
  PluginStatusBarWidget,
} from './types';

export const DEFAULT_STATUS_BAR_REFRESH_SECONDS = 30;

export interface PluginQueryEditorActionEntry {
  pluginID: string;
  pluginId: string;
  pluginName: string;
  generation: number;
  action: PluginQueryEditorAction;
}

export interface PluginDataGridCellRendererEntry {
  pluginID: string;
  pluginId: string;
  pluginName: string;
  generation: number;
  renderer: PluginDataGridCellRenderer;
}

export interface PluginStatusBarWidgetEntry {
  pluginID: string;
  pluginId: string;
  pluginName: string;
  generation: number;
  refreshSeconds: number;
  widget: PluginStatusBarWidget;
}

function isRunningPluginWithPermission(plugin: PluginStatus, permission: string): boolean {
  return (
    plugin.state === 'running'
    && plugin.desiredEnabled
    && !plugin.manifestDegraded
    && Array.isArray(plugin.manifest.permissions)
    && plugin.manifest.permissions.includes(permission)
  );
}

// Collects query editor actions from running, enabled plugins matching dialect.
// When dialect is undefined or null, all active actions are returned; when dialect is
// a non-empty string, actions with no dialects filter or containing that dialect match;
// when dialect is an empty string, only dialect-agnostic actions match.
export function collectActiveQueryEditorActions(
  plugins: readonly PluginStatus[],
  dialect?: string | null,
): PluginQueryEditorActionEntry[] {
  const filterByDialect = dialect !== undefined && dialect !== null;
  const normalizedDialect = filterByDialect ? String(dialect).trim().toLowerCase() : '';
  const entries: PluginQueryEditorActionEntry[] = [];

  for (const plugin of plugins) {
    if (!isRunningPluginWithPermission(plugin, 'ui.editor-actions')) continue;
    for (const action of plugin.manifest.contributes?.queryEditorActions ?? []) {
      const actionDialects = action.dialects?.map((d) => String(d).trim().toLowerCase()).filter(Boolean) ?? [];
      if (filterByDialect && actionDialects.length > 0) {
        if (!normalizedDialect || !actionDialects.includes(normalizedDialect)) continue;
      }
      entries.push({
        pluginID: plugin.manifest.id,
        pluginId: plugin.manifest.id,
        pluginName: plugin.manifest.name,
        generation: plugin.generation,
        action,
      });
    }
  }
  return entries;
}

// Collects data grid cell renderers from running, enabled plugins.
// When formatHint is provided and non-empty, filters to renderers without formatHints
// or declaring a matching hint (case-insensitive).
export function collectActiveDataGridCellRenderers(
  plugins: readonly PluginStatus[],
  formatHint?: string | null,
): PluginDataGridCellRendererEntry[] {
  const normalizedHint = formatHint ? String(formatHint).trim().toLowerCase() : '';
  const entries: PluginDataGridCellRendererEntry[] = [];

  for (const plugin of plugins) {
    if (!isRunningPluginWithPermission(plugin, 'ui.datagrid-renderers')) continue;
    for (const renderer of plugin.manifest.contributes?.dataGridCellRenderers ?? []) {
      if (normalizedHint) {
        const hints = renderer.formatHints?.map((h) => String(h).trim().toLowerCase()).filter(Boolean) ?? [];
        if (hints.length > 0 && !hints.includes(normalizedHint)) continue;
      }
      entries.push({
        pluginID: plugin.manifest.id,
        pluginId: plugin.manifest.id,
        pluginName: plugin.manifest.name,
        generation: plugin.generation,
        renderer,
      });
    }
  }
  return entries;
}

// Collects status bar widgets from running, enabled plugins sorted by order, plugin ID, and widget ID.
export function collectActiveStatusBarWidgets(
  plugins: readonly PluginStatus[],
): PluginStatusBarWidgetEntry[] {
  const entries: PluginStatusBarWidgetEntry[] = [];

  for (const plugin of plugins) {
    if (!isRunningPluginWithPermission(plugin, 'ui.statusbar')) continue;
    for (const widget of plugin.manifest.contributes?.statusBarWidgets ?? []) {
      const rawRefresh = widget.refreshSeconds;
      const refreshSeconds = typeof rawRefresh === 'number' && Number.isInteger(rawRefresh) && rawRefresh >= 5 && rawRefresh <= 3600
        ? rawRefresh
        : DEFAULT_STATUS_BAR_REFRESH_SECONDS;
      entries.push({
        pluginID: plugin.manifest.id,
        pluginId: plugin.manifest.id,
        pluginName: plugin.manifest.name,
        generation: plugin.generation,
        refreshSeconds,
        widget,
      });
    }
  }

  entries.sort((left, right) => {
    const orderDiff = (left.widget.order ?? 0) - (right.widget.order ?? 0);
    if (orderDiff !== 0) return orderDiff;
    const pluginDiff = left.pluginID.localeCompare(right.pluginID);
    if (pluginDiff !== 0) return pluginDiff;
    return left.widget.id.localeCompare(right.widget.id);
  });
  return entries;
}
