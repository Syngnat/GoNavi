import type { I18nParams, SupportedLanguage } from "./types";

export type I18nKey = keyof typeof import("../../../shared/i18n/en-US.json");
export type Catalog = Record<I18nKey, string>;

type CatalogRegistry = Partial<Record<SupportedLanguage, Catalog>>;

const TEST_CATALOG_CACHE_KEY = "__GONAVI_TEST_I18N_CATALOGS__";
const testGlobal = globalThis as typeof globalThis & {
  [TEST_CATALOG_CACHE_KEY]?: CatalogRegistry;
};
const registry: CatalogRegistry = import.meta.env.MODE === "test"
  ? (testGlobal[TEST_CATALOG_CACHE_KEY] ??= {})
  : {};
const completeCatalogs = new Set<SupportedLanguage>();
const catalogListeners = new Set<() => void>();
let catalogRevision = 0;

export const catalogs = registry as Record<SupportedLanguage, Catalog>;

const catalogLoaders: Record<SupportedLanguage, () => Promise<Catalog>> = {
  "zh-CN": () => import("../../../shared/i18n/zh-CN.json").then((module) => module.default as Catalog),
  "zh-TW": () => import("../../../shared/i18n/zh-TW.json").then((module) => module.default as Catalog),
  "en-US": () => import("../../../shared/i18n/en-US.json").then((module) => module.default as Catalog),
  "ja-JP": () => import("../../../shared/i18n/ja-JP.json").then((module) => module.default as Catalog),
  "de-DE": () => import("../../../shared/i18n/de-DE.json").then((module) => module.default as Catalog),
  "ru-RU": () => import("../../../shared/i18n/ru-RU.json").then((module) => module.default as Catalog),
};

const catalogLoads: Partial<Record<SupportedLanguage, Promise<Catalog>>> = {};
const startupCatalogLoads: Partial<Record<SupportedLanguage, Promise<Catalog>>> = {};

export const hasCatalog = (language: SupportedLanguage): boolean => Boolean(registry[language]);
export const hasCompleteCatalog = (language: SupportedLanguage): boolean => (
  import.meta.env.MODE === "test" ? Boolean(registry[language]) : completeCatalogs.has(language)
);

export const getCatalogRevision = (): number => catalogRevision;

export const subscribeCatalogChanges = (listener: () => void): (() => void) => {
  catalogListeners.add(listener);
  return () => {
    catalogListeners.delete(listener);
  };
};

const notifyCatalogChanged = (): void => {
  catalogRevision += 1;
  catalogListeners.forEach((listener) => listener());
};

const fetchStartupCatalog = async (language: SupportedLanguage): Promise<Catalog> => {
  const response = await fetch(`/startup-catalog/${language}.json`, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`startup catalog request failed: ${response.status}`);
  }
  const catalog = await response.json() as unknown;
  if (!catalog || typeof catalog !== "object" || Array.isArray(catalog)) {
    throw new Error("startup catalog payload is invalid");
  }
  return catalog as Catalog;
};

export const loadStartupCatalog = async (language: SupportedLanguage): Promise<Catalog> => {
  if (import.meta.env.MODE === "test" || import.meta.env.DEV) {
    return loadCatalog(language);
  }
  const loaded = registry[language];
  if (loaded) return loaded;
  const pending = startupCatalogLoads[language] ?? fetchStartupCatalog(language);
  startupCatalogLoads[language] = pending;
  try {
    const catalog = await pending;
    if (hasCompleteCatalog(language)) {
      return registry[language] as Catalog;
    }
    if (!registry[language]) {
      registry[language] = catalog;
      notifyCatalogChanged();
    }
    return registry[language] as Catalog;
  } finally {
    delete startupCatalogLoads[language];
  }
};

export const loadCatalog = async (language: SupportedLanguage): Promise<Catalog> => {
  if (hasCompleteCatalog(language)) {
    return registry[language] as Catalog;
  }
  const pending = catalogLoads[language] ?? catalogLoaders[language]();
  catalogLoads[language] = pending;
  try {
    const catalog = await pending;
    registry[language] = catalog;
    completeCatalogs.add(language);
    notifyCatalogChanged();
    return catalog;
  } finally {
    delete catalogLoads[language];
  }
};

export const loadAllCatalogs = async (): Promise<void> => {
  await Promise.all((Object.keys(catalogLoaders) as SupportedLanguage[]).map(loadCatalog));
};

export function getCatalogKeys(language: SupportedLanguage): string[] {
  return Object.keys(registry[language] ?? {}).sort();
}

export function t(
  language: SupportedLanguage,
  key: I18nKey | string,
  params: I18nParams = {},
): string {
  const catalog = registry[language] as Record<string, string> | undefined;
  const fallbackCatalog = registry["en-US"] as Record<string, string> | undefined;
  let template = catalog?.[key] || fallbackCatalog?.[key] || key;
  Object.entries(params).forEach(([name, value]) => {
    template = template.split(`{{${name}}}`).join(value == null ? "" : String(value));
  });
  return template;
}
