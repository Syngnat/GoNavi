export type JSONValue = null | boolean | number | string | JSONValue[] | { [key: string]: JSONValue };
export type PluginState = 'disabled' | 'starting' | 'running' | 'stopping' | 'faulted' | 'blocked';
export interface PluginCommand {
  id: string;
  title: string;
  description?: string;
  inputSchema?: JSONValue;
  effect?: 'read' | 'write' | 'unknown';
}
export type UITone = 'default' | 'info' | 'success' | 'warning' | 'danger';
export type UICodeLanguage = 'sql' | 'json' | 'javascript' | 'text' | 'yaml';
export type UINodeType =
  | 'text' | 'alert' | 'column' | 'row' | 'button' | 'table'
  | 'section' | 'card' | 'split' | 'tabs' | 'collapsible'
  | 'stat' | 'key-value' | 'code' | 'diff' | 'log' | 'badge' | 'progress' | 'empty'
  | 'form';
export interface UIKeyValueItem {
  label: string;
  value: string;
  mono?: boolean;
}
export type UIFormFieldKind = 'text' | 'number' | 'select' | 'switch';
export interface UIFormOption {
  label: string;
  value: string;
}
export interface UIFormField {
  name: string;
  label: string;
  kind: UIFormFieldKind;
  placeholder?: string;
  defaultValue?: string | number | boolean;
  options?: UIFormOption[];
}
export interface UINode {
  type: UINodeType;
  text?: string;
  title?: string;
  children?: UINode[];
  command?: string;
  arguments?: JSONValue;
  columns?: { key: string; title: string }[];
  rows?: Record<string, JSONValue>[];
  badge?: string;
  tone?: UITone;
  confirm?: string;
  defaultOpen?: boolean;
  value?: string;
  items?: UIKeyValueItem[];
  language?: UICodeLanguage;
  before?: string;
  after?: string;
  lines?: string[];
  percent?: number;
  fields?: UIFormField[];
}
export interface PluginPanel {
  id: string;
  title: string;
  body?: unknown;
  html?: { source: string };
}
export interface PluginPage {
  id: string;
  title: string;
  body?: unknown;
  html?: { source: string };
}
export interface PluginNavigation {
  id: string;
  title: string;
  /** `page` opens the declared page in a tab; `window` opens the manifest window. */
  target?: 'page' | 'window';
  page?: string;
  location: 'tools' | 'statusbar' | 'command';
  order?: number;
}
export interface PluginManifest {
  schemaVersion: number;
  apiVersion: number;
  id: string;
  name: string;
  version: string;
  description?: string;
  author?: string;
  license?: string;
  icon?: string;
  minHostVersion?: string;
  permissions: string[];
  permissionNotes?: Record<string, string>;
  requires?: { id: string; minVersion?: string; optional?: boolean }[];
  contributes?: {
    commands?: PluginCommand[];
    panels?: PluginPanel[];
    dataSources?: { id: string; name: string; dialect: string; command: string; defaultPort?: number; readOnly: boolean }[];
    aiProviders?: { id: string; name: string; command: string; icon?: string; defaultBaseUrl?: string; supportsTools: boolean; supportsImages: boolean; models: { id: string; name: string; contextWindow: number; maxOutputTokens: number }[] }[];
    exporters?: { id: string; name: string; command: string; extension: string; contentType: string; streaming?: boolean }[];
    skills?: { id: string; name: string; description: string; entry: string; resources?: string[] }[];
    pages?: PluginPage[];
    navigation?: PluginNavigation[];
    connectionActions?: PluginConnectionAction[];
    sidebar?: PluginSidebarGroup[];
    views?: PluginView[];
    keybindings?: PluginKeybinding[];
    settingsSections?: PluginSettingsSection[];
    queryEditorActions?: PluginQueryEditorAction[];
    dataGridCellRenderers?: PluginDataGridCellRenderer[];
    statusBarWidgets?: PluginStatusBarWidget[];
  };
  backend?: { default?: { executable: string; args?: string[]; runtime?: string }; platforms?: Record<string, { executable: string; args?: string[]; runtime?: string }> };
  window?: { entry: string; title?: string; width?: number; height?: number };
}
export interface PluginConnectionAction {
  id: string;
  title: string;
  description?: string;
  connectionTypes: string[];
  scopes?: string[];
  target: { type: 'window' | 'page'; page?: string };
}

/** One expandable group the plugin contributes to the left connection tree. */
export interface PluginSidebarGroup {
  id: string;
  title: string;
  icon?: string;
  listCommand: string;
  emptyText?: string;
  open?: { type: 'page' | 'window' | 'panel'; page?: string; view?: string };
  order?: number;
}

/** One host-wide shortcut that opens a declared page or window. */
export interface PluginKeybinding {
  id: string;
  title: string;
  /** e.g. `CmdOrCtrl+Shift+T`; modifiers are order-insensitive. */
  keys: string;
  target: { type: 'page' | 'window'; page?: string };
}

export type PluginSettingsSlot =
  | 'appearance.background'
  | 'ai.providers.extra'
  | 'editor.formatting'
  | 'security.audit'
  | 'diagnostics.tools';

// One plugin page embedded in a host-owned settings slot. The host keeps the
// slot position and fallback entry, so the setting stays in place whether or not
// a plugin provides it.
export interface PluginSettingsSection {
  id: string;
  slot: PluginSettingsSlot;
  page: string;
  title?: string;
  description?: string;
  order?: number;
}

export interface PluginLaunchTarget {
  type: 'window' | 'page';
  page?: string;
}

export interface PluginQueryEditorAction {
  id: string;
  title: string;
  description?: string;
  command: string;
  dialects?: string[];
  requireSelection?: boolean;
  mode?: 'replace-selection' | 'inspect-result';
}

export interface PluginDataGridCellRenderer {
  id: string;
  title: string;
  description?: string;
  command: string;
  formatHints?: string[];
}

export interface PluginStatusBarWidget {
  id: string;
  title: string;
  command: string;
  refreshSeconds?: number;
  target?: PluginLaunchTarget;
  order?: number;
}

export type QueryEditorAction = PluginQueryEditorAction;
export type DataGridCellRenderer = PluginDataGridCellRenderer;
export type StatusBarWidget = PluginStatusBarWidget;

/** One page docked to a host surface; version one supports the right dock. */
export interface PluginView {
  id: string;
  title: string;
  page: string;
  location: 'right' | 'bottom';
  icon?: string;
  order?: number;
}

export interface PluginStatus {
  manifest: PluginManifest;
  digest: string;
  state: PluginState;
  desiredEnabled: boolean;
  generation: number;
  lastError?: string;
  installedAt: string;
  // Manifest failed current contract decoding after a host upgrade; keep only
  // identity fields so the UI can display the quarantine reason and allow removal.
  manifestDegraded?: boolean;
}
export interface PluginInspection {
  manifest: PluginManifest;
  digest: string;
  sourcePath: string;
  sizeBytes: number;
}
export interface PluginRuntimeInfo { safeMode: boolean; managementAllowed: boolean; webRuntime?: boolean }
export interface PluginRemoteSource { kind: 'github' | 'npm'; spec: string; url: string; name: string; version: string }
export interface PluginRemoteInspection {
  inspection: PluginInspection;
  source: PluginRemoteSource;
  artifactDigest: string;
  approvalToken: string;
  expiresAt: string;
}
