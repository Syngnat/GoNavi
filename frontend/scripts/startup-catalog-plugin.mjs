import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.dirname(scriptDir);
const repoRoot = path.dirname(frontendDir);
const i18nDir = path.join(repoRoot, 'shared', 'i18n');
const LANGUAGES = ['zh-CN', 'zh-TW', 'en-US', 'ja-JP', 'de-DE', 'ru-RU'];
const EXTRA_STARTUP_PREFIXES = ['jvm_resource.presentation.action.'];

const readCatalog = (language) => JSON.parse(
  readFileSync(path.join(i18nDir, `${language}.json`), 'utf8'),
);

const normalizeModulePath = (id) => String(id || '').replace(/\\/g, '/').split('?')[0];

const toCatalogKey = (key) => {
  const actionAliases = {
    'common.action.cancel': 'common.cancel',
    'common.action.close': 'common.close',
    'common.action.confirm': 'common.confirm',
    'common.action.continue': 'common.continue',
    'common.action.delete': 'common.delete',
    'common.action.save': 'common.save',
  };
  if (actionAliases[key]) return actionAliases[key];
  if (key.startsWith('connection.modal.')) {
    return `connection_modal.${key.slice('connection.modal.'.length)}`;
  }
  if (key.startsWith('driver.manager.')) {
    return `driver_manager.${key.slice('driver.manager.'.length)}`;
  }
  return key;
};

const toCatalogPrefix = (prefix) => {
  if (prefix.startsWith('connection.modal.')) {
    return `connection_modal.${prefix.slice('connection.modal.'.length)}`;
  }
  if (prefix.startsWith('driver.manager.')) {
    return `driver_manager.${prefix.slice('driver.manager.'.length)}`;
  }
  if (prefix.startsWith('common.action.')) {
    return `common.${prefix.slice('common.action.'.length)}`;
  }
  return prefix;
};

const collectInitialModuleFiles = (bundle) => {
  const visitedChunks = new Set();
  const files = new Set();
  const visitChunk = (fileName) => {
    if (!fileName || visitedChunks.has(fileName)) return;
    const chunk = bundle[fileName];
    if (!chunk || chunk.type !== 'chunk') return;
    visitedChunks.add(fileName);
    for (const moduleId of Object.keys(chunk.modules || {})) {
      files.add(normalizeModulePath(moduleId));
    }
    for (const imported of chunk.imports || []) {
      visitChunk(imported);
    }
  };
  for (const [fileName, item] of Object.entries(bundle)) {
    if (item.type === 'chunk' && item.isEntry) {
      visitChunk(fileName);
    }
  }
  for (const [fileName, item] of Object.entries(bundle)) {
    if (item.type !== 'chunk') continue;
    const containsMain = Object.keys(item.modules || {}).some(
      (id) => normalizeModulePath(id).endsWith('/src/main.tsx'),
    );
    if (containsMain) {
      visitChunk(fileName);
    }
  }
  return files;
};

const collectStartupKeys = (sourceFiles, catalogKeys) => {
  const keys = new Set();
  const prefixes = new Set(EXTRA_STARTUP_PREFIXES.map(toCatalogPrefix));

  for (const file of sourceFiles) {
    if (!/\.(?:[cm]?[jt]sx?)$/.test(file) || !existsSync(file)) continue;
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(/(['"`])([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+)\1/g)) {
      const catalogKey = toCatalogKey(match[2]);
      if (catalogKeys.has(catalogKey)) {
        keys.add(catalogKey);
      }
    }
    // i18n 实现自身的 `connection_modal.${...}` 归一化模板不是界面用法，不能按
    // 前缀展开成整域键，否则会把 799 个连接弹窗和 457 个驱动管理键全部带回首屏。
    if (/\/src\/i18n\//.test(file)) continue;
    for (const match of source.matchAll(/`([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)*\.)\$\{/g)) {
      prefixes.add(toCatalogPrefix(match[1]));
    }
    for (const match of source.matchAll(/(['"])([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)*\.)\1\s*\+/g)) {
      prefixes.add(toCatalogPrefix(match[2]));
    }
  }

  for (const prefix of prefixes) {
    for (const key of catalogKeys) {
      if (key.startsWith(prefix)) {
        keys.add(key);
      }
    }
  }
  return keys;
};

export const startupCatalogPlugin = () => ({
  name: 'gonavi-startup-catalog',
  generateBundle(_options, bundle) {
    const englishCatalog = readCatalog('en-US');
    const catalogKeys = new Set(Object.keys(englishCatalog));
    const initialFiles = collectInitialModuleFiles(bundle);
    const selectedKeys = collectStartupKeys(initialFiles, catalogKeys);
    if (selectedKeys.size === 0) {
      this.warn('startup catalog selection is empty; falling back to full catalog at runtime');
      return;
    }

    for (const language of LANGUAGES) {
      const fullCatalog = readCatalog(language);
      const startupCatalog = {};
      for (const [key, value] of Object.entries(fullCatalog)) {
        if (selectedKeys.has(key)) {
          startupCatalog[key] = value;
        }
      }
      const source = JSON.stringify(startupCatalog);
      this.emitFile({
        type: 'asset',
        fileName: `startup-catalog/${language}.json`,
        source,
      });
    }
  },
});
