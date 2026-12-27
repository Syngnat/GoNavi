import { boundedJSON, isRecord } from './jsonBoundary';
import { MANIFEST_JSON_LIMITS } from './decode';
import type { UINode, UINodeType } from './types';

export const UI_LIMITS = {
  depth: 16,
  nodes: 512,
  rows: 500,
  columns: 32,
  children: 128,
  keyValueItems: 64,
  formFields: 32,
  formOptions: 64,
  logLines: 200,
  logBytes: 64 * 1024,
  bytes: 8 * 1024 * 1024,
  cellBytes: 256 * 1024,
} as const;

export const UI_JSON_LIMITS = {
  bytes: UI_LIMITS.bytes,
  text: UI_LIMITS.cellBytes,
  depth: MANIFEST_JSON_LIMITS.depth,
  values: UI_LIMITS.bytes,
} as const;

const common = ['type', 'text', 'title'];
const allowed: Record<UINodeType, readonly string[]> = {
  text: common,
  empty: common,
  alert: [...common, 'tone', 'confirm'],
  column: [...common, 'children'],
  row: [...common, 'children'],
  section: [...common, 'children'],
  split: [...common, 'children'],
  tabs: [...common, 'children'],
  card: [...common, 'children', 'badge', 'tone'],
  collapsible: [...common, 'children', 'badge', 'defaultOpen'],
  button: [...common, 'command', 'arguments', 'tone', 'confirm'],
  table: [...common, 'columns', 'rows'],
  stat: [...common, 'value', 'tone'],
  'key-value': [...common, 'items'],
  code: [...common, 'language'],
  diff: [...common, 'before', 'after', 'language'],
  log: [...common, 'lines'],
  badge: [...common, 'tone'],
  progress: [...common, 'percent', 'tone'],
  form: [...common, 'command', 'arguments', 'badge', 'confirm', 'fields'],
};

const CHILD_CONTAINER_TYPES = new Set<UINodeType>([
  'column', 'row', 'section', 'card', 'split', 'tabs', 'collapsible',
]);
const ALLOWED_TONES = new Set(['default', 'info', 'success', 'warning', 'danger']);
const ALLOWED_LANGUAGES = new Set(['sql', 'json', 'javascript', 'text', 'yaml']);
const ALLOWED_FORM_KINDS = new Set(['text', 'number', 'select', 'switch']);
const encoder = new TextEncoder();
const utf8Len = (value: string): number => encoder.encode(value).length;
function invalid(): never {
  throw new Error('plugin.ui.invalid_schema');
}

function validRequiredLabel(value: unknown, maxBytes: number): value is string {
  return typeof value === 'string' && value.trim() !== '' && utf8Len(value) <= maxBytes && !value.includes('\u0000');
}

function validOptionalText(value: unknown, maxBytes: number): boolean {
  return value == null || (typeof value === 'string' && utf8Len(value) <= maxBytes && !value.includes('\u0000'));
}

function validateFormNode(node: Record<string, unknown>): void {
  if (node.arguments !== undefined && !isRecord(node.arguments)) return invalid();
  const fields = node.fields ?? [];
  if (!Array.isArray(fields) || fields.length > UI_LIMITS.formFields) return invalid();
  const seen = new Set<string>();
  for (const field of fields) {
    if (!isRecord(field)) return invalid();
    if (Object.keys(field).some((key) => !['name', 'label', 'kind', 'placeholder', 'defaultValue', 'options'].includes(key))) invalid();
    if (!validRequiredLabel(field.name, 128) || seen.has(field.name)
      || field.name === '__proto__' || field.name === 'constructor' || field.name === 'prototype') return invalid();
    seen.add(field.name);
    if (!validRequiredLabel(field.label, 256) || !validOptionalText(field.placeholder, 256)) invalid();
    if (typeof field.kind !== 'string' || !ALLOWED_FORM_KINDS.has(field.kind)) invalid();
    if (field.defaultValue !== undefined) {
      const dv = field.defaultValue;
      const ok = (typeof dv === 'string' && utf8Len(dv) <= 4096 && !dv.includes('\u0000'))
        || (typeof dv === 'number' && Number.isFinite(dv))
        || typeof dv === 'boolean';
      if (!ok) invalid();
    }
    if (field.kind === 'select') {
      if (!Array.isArray(field.options) || field.options.length < 1 || field.options.length > UI_LIMITS.formOptions) return invalid();
      for (const opt of field.options) {
        if (!isRecord(opt) || Object.keys(opt).some((k) => k !== 'label' && k !== 'value')
          || !validRequiredLabel(opt.label, 256)
          || typeof opt.value !== 'string' || utf8Len(opt.value) > 256 || opt.value.includes('\u0000')) invalid();
      }
    } else if (field.options !== undefined && (!Array.isArray(field.options) || field.options.length > 0)) {
      invalid();
    }
  }
}

export function validateUINode(value: unknown, commands: ReadonlySet<string>): UINode {
  boundedJSON(value, UI_JSON_LIMITS.bytes, UI_JSON_LIMITS.text, UI_JSON_LIMITS.depth, UI_JSON_LIMITS.values);
  let count = 0;
  const visit = (node: unknown, depth: number): void => {
    if (++count > UI_LIMITS.nodes || depth > UI_LIMITS.depth || !isRecord(node)) return invalid();
    if (typeof node.type !== 'string' || !Object.prototype.hasOwnProperty.call(allowed, node.type)) return invalid();
    const type = node.type as UINodeType;
    if (Object.keys(node).some((key) => node[key] !== undefined && !allowed[type].includes(key))) return invalid();
    if ([node.text, node.title].some((text) => text != null && typeof text !== 'string')) return invalid();
    if (typeof node.text === 'string' && utf8Len(node.text) > 16384) return invalid();
    if (typeof node.title === 'string' && utf8Len(node.title) > 1024) return invalid();
    if (!validOptionalText(node.badge, 256) || !validOptionalText(node.confirm, 512) || !validOptionalText(node.value, 1024)) return invalid();
    if (node.tone !== undefined && (typeof node.tone !== 'string' || !ALLOWED_TONES.has(node.tone))) return invalid();
    if (node.language !== undefined && (typeof node.language !== 'string' || !ALLOWED_LANGUAGES.has(node.language))) return invalid();
    if (node.defaultOpen !== undefined && typeof node.defaultOpen !== 'boolean') return invalid();
    if ((node.before !== undefined && (typeof node.before !== 'string' || utf8Len(node.before) > 16384))
      || (node.after !== undefined && (typeof node.after !== 'string' || utf8Len(node.after) > 16384))) return invalid();
    if ((type === 'button' || type === 'form') && (typeof node.command !== 'string' || !commands.has(node.command))) return invalid();
    if (node.arguments != null && utf8Len(JSON.stringify(node.arguments)) > 64 * 1024) return invalid();
    if (CHILD_CONTAINER_TYPES.has(type)) {
      const children = node.children ?? [];
      if (!Array.isArray(children) || children.length > UI_LIMITS.children) return invalid();
      if (type === 'split' && (children.length < 1 || children.length > 2)) return invalid();
      if (type === 'tabs' && children.length < 1) return invalid();
      children.forEach((child) => visit(child, depth + 1));
    }
    if (type === 'progress') {
      if (typeof node.percent !== 'number' || !Number.isFinite(node.percent) || node.percent < 0 || node.percent > 100) return invalid();
    }
    if (type === 'key-value') {
      const items = node.items ?? [];
      if (!Array.isArray(items) || items.length > UI_LIMITS.keyValueItems) return invalid();
      for (const item of items) {
        if (!isRecord(item) || Object.keys(item).some((k) => !['label', 'value', 'mono'].includes(k))
          || !validRequiredLabel(item.label, 256)
          || typeof item.value !== 'string' || utf8Len(item.value) > 4096 || item.value.includes('\u0000')
          || (item.mono !== undefined && typeof item.mono !== 'boolean')) return invalid();
      }
    }
    if (type === 'log') {
      const lines = node.lines ?? [];
      if (!Array.isArray(lines) || lines.length > UI_LIMITS.logLines) return invalid();
      let total = 0;
      for (const line of lines) {
        if (typeof line !== 'string' || line.includes('\u0000')) return invalid();
        total += utf8Len(line);
      }
      if (total > UI_LIMITS.logBytes) return invalid();
    }
    if (type === 'form') validateFormNode(node);
    if (type === 'table') {
      const columns = node.columns ?? [];
      const rows = node.rows ?? [];
      if (!Array.isArray(columns) || columns.length > UI_LIMITS.columns
        || !Array.isArray(rows) || rows.length > UI_LIMITS.rows) return invalid();
      const keys = new Set<string>();
      for (const col of columns) {
        if (!isRecord(col) || typeof col.key !== 'string' || typeof col.title !== 'string' || keys.has(col.key)
          || col.key.trim() === '' || utf8Len(col.key) > 128 || col.key.includes('\u0000')
          || col.title.trim() === '' || utf8Len(col.title) > 256 || col.title.includes('\u0000')) return invalid();
        keys.add(col.key);
      }
      let dataBytes = 0;
      for (const row of rows) {
        if (!isRecord(row) || Object.keys(row).length > UI_LIMITS.columns) return invalid();
        for (const [key, cell] of Object.entries(row)) {
          if (!keys.has(key)) return invalid();
          dataBytes += utf8Len(key + JSON.stringify(cell));
        }
      }
      if (dataBytes > UI_LIMITS.cellBytes) return invalid();
    }
  };
  visit(value, 0);
  return value as UINode;
}
