import type { Manifest, Navigation, Page, UINode, UINodeType } from './types.js';

const PAGE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const MAX_PAGES = 32;
const MAX_NAVIGATION = 32;
const MIN_ORDER = -1000;
const MAX_ORDER = 1000;
const MAX_HTML_BYTES = 256 * 1024;
const MAX_NODES = 512;
const MAX_DEPTH = 16;

const TONES = new Set(['default', 'info', 'success', 'warning', 'danger']);
const CODE_LANGUAGES = new Set(['sql', 'json', 'javascript', 'text', 'yaml']);
const FORM_KINDS = new Set(['text', 'number', 'select', 'switch']);
const COMMON_KEYS = ['type', 'text', 'title'];

const ALLOWED_NODE_KEYS: Record<UINodeType, readonly string[]> = {
  text: COMMON_KEYS,
  empty: COMMON_KEYS,
  alert: [...COMMON_KEYS, 'tone', 'confirm'],
  column: [...COMMON_KEYS, 'children'],
  row: [...COMMON_KEYS, 'children'],
  section: [...COMMON_KEYS, 'children'],
  split: [...COMMON_KEYS, 'children'],
  tabs: [...COMMON_KEYS, 'children'],
  card: [...COMMON_KEYS, 'children', 'badge', 'tone'],
  collapsible: [...COMMON_KEYS, 'children', 'badge', 'defaultOpen'],
  button: [...COMMON_KEYS, 'command', 'arguments', 'tone', 'confirm'],
  table: [...COMMON_KEYS, 'columns', 'rows'],
  stat: [...COMMON_KEYS, 'value', 'tone'],
  'key-value': [...COMMON_KEYS, 'items'],
  code: [...COMMON_KEYS, 'language'],
  diff: [...COMMON_KEYS, 'before', 'after', 'language'],
  log: [...COMMON_KEYS, 'lines'],
  badge: [...COMMON_KEYS, 'tone'],
  progress: [...COMMON_KEYS, 'percent', 'tone'],
  form: [...COMMON_KEYS, 'command', 'arguments', 'badge', 'confirm', 'fields'],
};

const encoder = new TextEncoder();

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function utf8Len(value: string): number {
  return encoder.encode(value).length;
}

function boundedText(value: unknown, limit: number): boolean {
  return typeof value === 'string' && value.trim().length > 0 && utf8Len(value) <= limit && !value.includes('\u0000');
}

function optionalBoundedString(value: unknown, limit: number): boolean {
  return value === undefined || (typeof value === 'string' && utf8Len(value) <= limit && !value.includes('\u0000'));
}

function granted(permissions: readonly string[], want: string): boolean {
  return permissions.includes(want);
}

function validateHTML(page: Page, permissions: readonly string[]): void {
  const html = page.html;
  if (html === null || typeof html !== 'object') throw new Error('custom html page is empty');
  if (!granted(permissions, 'ui.html-panel')) throw new Error('custom html page requires the ui.html-panel permission');
  const source = html.source;
  if (typeof source !== 'string' || source.trim().length === 0) throw new Error('custom html page is empty');
  if (utf8Len(source) > MAX_HTML_BYTES) throw new Error('custom html page exceeds size limit');
  if (source.includes('\u0000')) throw new Error('custom html page is not valid text');
}

function validateFormFields(fieldsValue: unknown): void {
  const fields = fieldsValue ?? [];
  if (!Array.isArray(fields) || fields.length > 32) throw new Error('page form fields exceed limit');
  const seen = new Set<string>();
  for (const rawField of fields) {
    if (!isPlainRecord(rawField)) throw new Error('invalid page form field');
    const name = rawField.name;
    if (!boundedText(name, 128) || seen.has(String(name))
      || name === '__proto__' || name === 'constructor' || name === 'prototype') {
      throw new Error('invalid or duplicate page form field');
    }
    seen.add(String(name));
    if (!boundedText(rawField.label, 256) || !optionalBoundedString(rawField.placeholder, 256)) {
      throw new Error('invalid page form field label');
    }
    if (typeof rawField.kind !== 'string' || !FORM_KINDS.has(rawField.kind)) {
      throw new Error('unsupported page form field kind');
    }
    if (rawField.defaultValue !== undefined) {
      const dv = rawField.defaultValue;
      const validDefault = (typeof dv === 'string' && utf8Len(dv) <= 4096 && !dv.includes('\u0000'))
        || (typeof dv === 'number' && Number.isFinite(dv))
        || typeof dv === 'boolean';
      if (!validDefault) throw new Error('invalid page form field default value');
    }
    if (rawField.kind === 'select') {
      if (!Array.isArray(rawField.options) || rawField.options.length < 1 || rawField.options.length > 64) {
        throw new Error('invalid page form select options');
      }
      for (const opt of rawField.options) {
        if (!isPlainRecord(opt) || !boundedText(opt.label, 256)
          || typeof opt.value !== 'string' || utf8Len(opt.value) > 256 || opt.value.includes('\u0000')) {
          throw new Error('invalid page form select option');
        }
      }
    } else if (rawField.options !== undefined && (!Array.isArray(rawField.options) || rawField.options.length > 0)) {
      throw new Error('non-select page form field cannot declare options');
    }
  }
}

function validateNode(value: UINode, commands: ReadonlySet<string>, depth: number, budget: { count: number }): void {
  budget.count += 1;
  if (depth > MAX_DEPTH || budget.count > MAX_NODES) throw new Error('page tree exceeds limit');
  if (!isPlainRecord(value)) throw new Error('invalid page element');
  const node = value as Record<string, unknown>;
  const type = String(node.type) as UINodeType;
  if (!Object.prototype.hasOwnProperty.call(ALLOWED_NODE_KEYS, type)) throw new Error('unsupported page element');

  if (type === 'button' || type === 'form') {
    if (typeof node.command !== 'string' || !commands.has(node.command)) {
      throw new Error(`page ${type} references undeclared command`);
    }
  } else if (node.command !== undefined && node.command !== '') {
    throw new Error('non-button command is unsupported');
  }

  const allowedKeys = ALLOWED_NODE_KEYS[type];
  for (const [key, fieldVal] of Object.entries(node)) {
    if (fieldVal === undefined) continue;
    if (!allowedKeys.includes(key)) throw new Error('page element field is not supported');
  }

  if (node.text !== undefined && (typeof node.text !== 'string' || utf8Len(node.text) > 16384)) {
    throw new Error('page text or arguments exceed limit');
  }
  if (node.title !== undefined && (typeof node.title !== 'string' || utf8Len(node.title) > 1024)) {
    throw new Error('page text exceeds limit');
  }
  if (node.arguments !== undefined && utf8Len(JSON.stringify(node.arguments)) > 64 * 1024) {
    throw new Error('page arguments exceed limit');
  }
  if (!optionalBoundedString(node.badge, 256) || !optionalBoundedString(node.confirm, 512) || !optionalBoundedString(node.value, 1024)) {
    throw new Error('page element attribute exceeds limit');
  }
  if (node.tone !== undefined && (typeof node.tone !== 'string' || !TONES.has(node.tone))) {
    throw new Error('unsupported page tone');
  }
  if (node.language !== undefined && (typeof node.language !== 'string' || !CODE_LANGUAGES.has(node.language))) {
    throw new Error('unsupported page code language');
  }
  if (node.defaultOpen !== undefined && typeof node.defaultOpen !== 'boolean') {
    throw new Error('invalid page collapsible defaultOpen');
  }
  if ((node.before !== undefined && (typeof node.before !== 'string' || utf8Len(node.before) > 16384))
    || (node.after !== undefined && (typeof node.after !== 'string' || utf8Len(node.after) > 16384))) {
    throw new Error('page diff exceeds limit');
  }

  const children = node.children === undefined ? [] : node.children;
  if (!Array.isArray(children) || children.length > 128) throw new Error('page data exceeds limit');
  if (type === 'split' && (children.length < 1 || children.length > 2)) throw new Error('page split requires one or two children');
  if (type === 'tabs' && children.length < 1) throw new Error('page tabs require at least one child');
  if (type === 'progress') {
    if (typeof node.percent !== 'number' || !Number.isFinite(node.percent) || node.percent < 0 || node.percent > 100) {
      throw new Error('invalid page progress percent');
    }
  }
  if (type === 'key-value') {
    const items = node.items ?? [];
    if (!Array.isArray(items) || items.length > 64) throw new Error('page key-value items exceed limit');
    for (const item of items) {
      if (!isPlainRecord(item) || !boundedText(item.label, 256)
        || typeof item.value !== 'string' || utf8Len(item.value) > 4096 || item.value.includes('\u0000')
        || (item.mono !== undefined && typeof item.mono !== 'boolean')) {
        throw new Error('invalid page key-value item');
      }
    }
  }
  if (type === 'log') {
    const lines = node.lines ?? [];
    if (!Array.isArray(lines) || lines.length > 200) throw new Error('page log lines exceed limit');
    let total = 0;
    for (const line of lines) {
      if (typeof line !== 'string' || line.includes('\u0000')) throw new Error('invalid page log line');
      total += utf8Len(line);
    }
    if (total > 64 * 1024) throw new Error('page log exceeds byte limit');
  }
  if (type === 'form') {
    if (node.arguments !== undefined && !isPlainRecord(node.arguments)) {
      throw new Error('page form arguments must be an object');
    }
    validateFormFields(node.fields);
  }

  const columns = Array.isArray(node.columns) ? node.columns : [];
  const rows = Array.isArray(node.rows) ? node.rows : [];
  if (columns.length > 32 || rows.length > 500) throw new Error('page data exceeds limit');
  const keys = new Set<string>();
  for (const column of columns) {
    const item = column as unknown as Record<string, unknown>;
    const key = item.key;
    if (!boundedText(key, 128) || !boundedText(item.title, 256) || keys.has(String(key))) throw new Error('invalid page column');
    keys.add(String(key));
  }
  let dataBytes = 0;
  for (const row of rows) {
    const cells = (row ?? {}) as Record<string, unknown>;
    if (Object.keys(cells).length > 32) throw new Error('page row exceeds limit');
    for (const [key, cell] of Object.entries(cells)) {
      dataBytes += utf8Len(key + JSON.stringify(cell));
      if (!keys.has(key)) throw new Error('invalid page cell');
    }
  }
  if (dataBytes > 256 * 1024) throw new Error('page data exceeds byte limit');
  for (const child of children) validateNode(child as UINode, commands, depth + 1, budget);
}

function validatePageEntries(pages: readonly Page[], permissions: readonly string[], commands: ReadonlySet<string>): Set<string> {
  const declared = new Set<string>();
  const budget = { count: 0 };
  for (const page of pages) {
    if (!PAGE_ID.test(page.id ?? '') || declared.has(page.id) || !boundedText(page.title, 256)) throw new Error('invalid or duplicate page');
    declared.add(page.id);
    const hasBody = page.body !== undefined && page.body !== null;
    const hasHTML = page.html !== undefined && page.html !== null;
    if (hasBody && hasHTML) throw new Error('page declares both a declarative body and custom html');
    if (hasHTML) validateHTML(page, permissions);
    else if (hasBody) validateNode(page.body as UINode, commands, 0, budget);
    else throw new Error('page declares no body');
  }
  return declared;
}

function validateNavigationEntries(navigation: readonly Navigation[], pages: ReadonlySet<string>, hasWindow: boolean): void {
  const declared = new Set<string>();
  for (const entry of navigation) {
    if (!PAGE_ID.test(entry.id ?? '') || declared.has(entry.id) || !boundedText(entry.title, 256)) throw new Error('invalid or duplicate navigation entry');
    declared.add(entry.id);
    const rawTarget: unknown = entry.target;
    const target = rawTarget == null || rawTarget === '' ? 'page' : rawTarget;
    if (target === 'page') {
      if (entry.page === undefined || !pages.has(entry.page)) throw new Error('navigation references an undeclared page');
    } else if (target === 'window') {
      if (!hasWindow) throw new Error('window navigation requires a window');
      if (entry.page !== undefined && entry.page !== '') throw new Error('window navigation cannot declare a page');
    } else {
      throw new Error('unsupported navigation target');
    }
    if (entry.location !== 'tools') throw new Error('unsupported navigation location');
    const order = entry.order ?? 0;
    if (!Number.isInteger(order) || order < MIN_ORDER || order > MAX_ORDER) throw new Error('navigation order exceeds limit');
  }
}

/** Checks contributes.pages and contributes.navigation with the host rules. It renders nothing and grants no capability. */
export function validatePages(manifest: Manifest): void {
  const contributes = manifest.contributes;
  const pages = contributes?.pages ?? [];
  const navigation = contributes?.navigation ?? [];
  if (pages.length === 0 && navigation.length === 0) return;
  const permissions = Array.isArray(manifest.permissions) ? manifest.permissions : [];
  const declaresPages = pages.length > 0 || navigation.some((entry) => (entry.target ?? 'page') !== 'window');
  if (declaresPages && !granted(permissions, 'ui.pages')) throw new Error('pages or navigation require the ui.pages permission');
  if (pages.length > MAX_PAGES || navigation.length > MAX_NAVIGATION) throw new Error('too many pages or navigation entries');
  const commands = new Set<string>();
  for (const command of contributes?.commands ?? []) commands.add(command.id);
  for (const source of contributes?.dataSources ?? []) commands.delete(source.command);
  for (const provider of contributes?.aiProviders ?? []) commands.delete(provider.command);
  for (const exporter of contributes?.exporters ?? []) commands.delete(exporter.command);
  const declared = validatePageEntries(pages, permissions, commands);
  validateNavigationEntries(navigation, declared, manifest.window != null);
}
