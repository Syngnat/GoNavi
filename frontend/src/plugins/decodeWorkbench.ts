import { PluginAPIError, requireRecord } from './apiResult';

export const ALLOWED_SETTINGS_SLOTS = new Set<string>([
  'appearance.background',
  'ai.providers.extra',
  'editor.formatting',
  'security.audit',
  'diagnostics.tools',
]);

const UI_NODE_KEYS = [
  'type', 'text', 'title', 'children', 'command', 'arguments', 'columns', 'rows',
  'badge', 'tone', 'confirm', 'defaultOpen', 'value', 'items', 'language', 'before', 'after',
  'lines', 'percent', 'fields',
] as const;

const DIALECT_PATTERN = /^[a-z0-9][a-z0-9._:-]{0,127}$/;
const FORMAT_HINT_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:/+-]{0,63}$/;
const LOCAL_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

const encoder = new TextEncoder();
const utf8Within = (value: string, limit: number): boolean => encoder.encode(value).length <= limit;

function invalid(): never {
  throw new PluginAPIError('plugin.error.invalid_response');
}

function onlyKeys(value: Record<string, unknown>, allowed: readonly string[]): void {
  if (Object.keys(value).some((key) => !allowed.includes(key))) invalid();
}

function validLocalID(value: unknown): value is string {
  return typeof value === 'string' && LOCAL_ID_PATTERN.test(value);
}

function validTitle(value: unknown, limit = 256): value is string {
  return typeof value === 'string' && value.trim() !== '' && utf8Within(value, limit) && !value.includes('\u0000');
}

export function onlyUINodeV2(value: Record<string, unknown>): void {
  onlyKeys(value, UI_NODE_KEYS);
  if (Array.isArray(value.children)) {
    for (const child of value.children) onlyUINodeV2(requireRecord(child));
  }
  if (Array.isArray(value.columns)) {
    for (const column of value.columns) onlyKeys(requireRecord(column), ['key', 'title']);
  }
  if (Array.isArray(value.items)) {
    for (const item of value.items) onlyKeys(requireRecord(item), ['label', 'value', 'mono']);
  }
  if (Array.isArray(value.fields)) {
    for (const rawField of value.fields) {
      const field = requireRecord(rawField);
      onlyKeys(field, ['name', 'label', 'kind', 'placeholder', 'defaultValue', 'options']);
      if (Array.isArray(field.options)) {
        for (const opt of field.options) onlyKeys(requireRecord(opt), ['label', 'value']);
      }
    }
  }
}

export function collectPublicCommandIDs(contributes: Record<string, unknown>): Set<string> {
  const publicCommands = new Set<string>();
  for (const item of Array.isArray(contributes.commands) ? contributes.commands : []) {
    const id = requireRecord(item).id;
    if (typeof id === 'string') publicCommands.add(id);
  }
  for (const key of ['dataSources', 'aiProviders', 'exporters'] as const) {
    for (const item of Array.isArray(contributes[key]) ? contributes[key] : []) {
      const cmd = requireRecord(item).command;
      if (typeof cmd === 'string') publicCommands.delete(cmd);
    }
  }
  return publicCommands;
}

export function decodeQueryEditorActions(
  entries: unknown,
  permissions: readonly string[],
  publicCommands: ReadonlySet<string>,
): void {
  if (!Array.isArray(entries) || entries.length > 16) invalid();
  if (entries.length === 0) return;
  if (!permissions.includes('ui.editor-actions')) invalid();
  const seen = new Set<string>();
  for (const item of entries) {
    const action = requireRecord(item);
    onlyKeys(action, ['id', 'title', 'description', 'command', 'dialects', 'requireSelection', 'mode']);
    if (!validLocalID(action.id) || seen.has(action.id) || !validTitle(action.title)) invalid();
    seen.add(action.id);
    if (action.description != null && (typeof action.description !== 'string' || !utf8Within(action.description, 4096) || action.description.includes('\u0000'))) invalid();
    if (typeof action.command !== 'string' || !publicCommands.has(action.command)) invalid();
    if (action.requireSelection != null && typeof action.requireSelection !== 'boolean') invalid();
    if (action.mode != null && action.mode !== 'replace-selection' && action.mode !== 'inspect-result') invalid();
    if (action.dialects != null) {
      if (!Array.isArray(action.dialects) || action.dialects.length > 32) invalid();
      const seenDialects = new Set<string>();
      for (const dialect of action.dialects) {
        if (typeof dialect !== 'string' || !DIALECT_PATTERN.test(dialect) || seenDialects.has(dialect)) invalid();
        seenDialects.add(dialect);
      }
    }
  }
}

export function decodeDataGridCellRenderers(
  entries: unknown,
  permissions: readonly string[],
  publicCommands: ReadonlySet<string>,
): void {
  if (!Array.isArray(entries) || entries.length > 16) invalid();
  if (entries.length === 0) return;
  if (!permissions.includes('ui.datagrid-renderers')) invalid();
  const seen = new Set<string>();
  for (const item of entries) {
    const renderer = requireRecord(item);
    onlyKeys(renderer, ['id', 'title', 'description', 'command', 'formatHints']);
    if (!validLocalID(renderer.id) || seen.has(renderer.id) || !validTitle(renderer.title)) invalid();
    seen.add(renderer.id);
    if (renderer.description != null && (typeof renderer.description !== 'string' || !utf8Within(renderer.description, 4096) || renderer.description.includes('\u0000'))) invalid();
    if (typeof renderer.command !== 'string' || !publicCommands.has(renderer.command)) invalid();
    if (renderer.formatHints != null) {
      if (!Array.isArray(renderer.formatHints) || renderer.formatHints.length > 32) invalid();
      const seenHints = new Set<string>();
      for (const hint of renderer.formatHints) {
        if (typeof hint !== 'string' || !FORMAT_HINT_PATTERN.test(hint) || seenHints.has(hint)) invalid();
        seenHints.add(hint);
      }
    }
  }
}

export function decodeStatusBarWidgets(
  entries: unknown,
  permissions: readonly string[],
  publicCommands: ReadonlySet<string>,
  pageIDs: ReadonlySet<string>,
  hasWindow: boolean,
): void {
  if (!Array.isArray(entries) || entries.length > 8) invalid();
  if (entries.length === 0) return;
  if (!permissions.includes('ui.statusbar')) invalid();
  const seen = new Set<string>();
  for (const item of entries) {
    const widget = requireRecord(item);
    onlyKeys(widget, ['id', 'title', 'command', 'refreshSeconds', 'target', 'order']);
    if (!validLocalID(widget.id) || seen.has(widget.id) || !validTitle(widget.title)) invalid();
    seen.add(widget.id);
    if (typeof widget.command !== 'string' || !publicCommands.has(widget.command)) invalid();
    if (widget.refreshSeconds != null) {
      if (typeof widget.refreshSeconds !== 'number' || !Number.isInteger(widget.refreshSeconds)
        || widget.refreshSeconds < 5 || widget.refreshSeconds > 3600) invalid();
    }
    if (widget.order != null) {
      if (typeof widget.order !== 'number' || !Number.isInteger(widget.order)
        || widget.order < -1000 || widget.order > 1000) invalid();
    }
    if (widget.target != null) {
      const target = requireRecord(widget.target);
      onlyKeys(target, ['type', 'page']);
      if (target.type === 'window') {
        if (target.page != null || !hasWindow) invalid();
      } else if (target.type === 'page') {
        if (typeof target.page !== 'string' || !permissions.includes('ui.pages') || !pageIDs.has(target.page)) invalid();
      } else {
        invalid();
      }
    }
  }
}
