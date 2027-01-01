import { loadCatalog, loadStartupCatalog } from './i18n/catalog';
import { resolveLanguage } from './i18n/resolveLanguage';
import { installWails3Bridge } from './platform/wails3Bridge';
import { migrateLegacyLocalStorageIfNeeded } from './utils/legacyLocalStorageMigration';
import { startEarlyMainWindowReveal } from './utils/earlyMainWindowReveal';
import { waitForMainWindowContentPaint } from './utils/mainWindowStartup';
import { isNativeDetachedWindowRoute } from './utils/nativeDetachedWindowRoute';
import { showBootSplashError } from './utils/bootSplash';
import { PERSIST_STORAGE_KEY, unwrapPersistedStateRecord } from './store/persistIdentity';

type DetachedBootstrapRuntime = {
  loadBootstrap?: () => Promise<{
    payload?: { storeState?: { languagePreference?: string } };
  }>;
};

// 开发模式下 WKWebView 经 wails:// 代理并发拉取上千个 ESM 模块时，
// 偶发单次请求瞬时失败（Importing a module script failed）。WebKit 会把
// 失败结果写进当前文档的模块映射表——同页面内重试同一 URL 不会重新
// 发请求，因此自愈必须整页重载（新文档 = 新模块映射）。已加载的模块
// 走 HTTP 缓存，重载代价很小。用 sessionStorage 计数防死循环。
const ENTRY_RELOAD_COUNT_KEY = 'gonavi-entry-reload-count';
const ENTRY_MAX_RELOADS = 3;
const ENTRY_RELOAD_BASE_DELAY_MS = 500;
const EARLY_REVEAL_WAIT_FALLBACK_MS = 600;

const readBrowserLanguages = (): string[] => {
  if (typeof navigator === 'undefined') return [];
  if (Array.isArray(navigator.languages) && navigator.languages.length > 0) {
    return [...navigator.languages];
  }
  return navigator.language ? [navigator.language] : [];
};

const readDetachedLanguagePreference = async (): Promise<string | undefined> => {
  if (typeof window === 'undefined') return undefined;
  const runtime = (window as typeof window & {
    __GONAVI_DETACHED__?: DetachedBootstrapRuntime;
  }).__GONAVI_DETACHED__;
  if (typeof runtime?.loadBootstrap !== 'function') return undefined;
  try {
    const bootstrap = await runtime.loadBootstrap();
    return bootstrap.payload?.storeState?.languagePreference;
  } catch {
    return undefined;
  }
};

const readPersistedLanguagePreference = (): string | undefined => {
  if (typeof localStorage === 'undefined') return undefined;
  try {
    const raw = localStorage.getItem(PERSIST_STORAGE_KEY);
    if (!raw) return undefined;
    const state = unwrapPersistedStateRecord(JSON.parse(raw));
    const preference = state?.languagePreference;
    return typeof preference === 'string' ? preference : undefined;
  } catch {
    return undefined;
  }
};

const isPluginPageRoute = (): boolean => (
  typeof window !== 'undefined' && window.location.pathname.startsWith('/plugin-pages/')
);

const loadEntry = async (): Promise<void> => {
  // Current v3 builds pin the window to the v2 origin, so the packaged app
  // already sees the v2 localStorage and must not migrate it into itself.
  // The endpoint is a fallback for builds that still use the v3 default
  // origin; it only exists in packaged builds (the Vite dev server does not
  // proxy the Go asset middleware). Plugin pages and detached windows share
  // the app origin but must not run the app-level migration.
  if (!import.meta.env.DEV && !isNativeDetachedWindowRoute() && !isPluginPageRoute()) {
    migrateLegacyLocalStorageIfNeeded();
  }
  // Installed before either entry runs: detached windows and the main window
  // both call the generated v2-shaped bindings from their first render.
  await installWails3Bridge();
  const detached = isNativeDetachedWindowRoute();
  const shouldRevealEarly = !detached && !isPluginPageRoute();
  let earlyWindowRevealed = false;
  if (shouldRevealEarly) {
    // Start restoring geometry and showing the built-in splash while the
    // locale and React entry are still loading.
    const reveal = startEarlyMainWindowReveal();
    let fallbackTimer: number | null = null;
    try {
      // 主入口的模块解析和 React 挂载会占满主线程；先让 5 个串行窗口 RPC
      // 在空载主线程上完成并显示启动遮罩，再加载主包，避免把窗口显示拖到秒级。
      const revealed = await Promise.race([
        reveal,
        new Promise<false>((resolve) => {
          fallbackTimer = window.setTimeout(() => resolve(false), EARLY_REVEAL_WAIT_FALLBACK_MS);
        }),
      ]);
      earlyWindowRevealed = revealed === true;
    } finally {
      if (fallbackTimer !== null) {
        window.clearTimeout(fallbackTimer);
      }
    }
  }
  const preference = detached
    ? await readDetachedLanguagePreference()
    : readPersistedLanguagePreference();
  const language = resolveLanguage(preference, readBrowserLanguages());
  // 首屏只需要实际用到的启动键；完整语言包在首屏绘制后由 I18nProvider 后台补齐。
  const startupCatalog = loadStartupCatalog(language).catch(() => loadCatalog(language));
  if (earlyWindowRevealed) {
    // 窗口显示后先让内置启动遮罩真正完成首帧，再启动主包求值；否则主线程被
    // React 入口占满，WebView2 可能在 400ms 后才提交第一帧。
    await waitForMainWindowContentPaint();
  }
  const entryImport = detached ? import('./nativeDetachedMain') : import('./main');
  await Promise.all([startupCatalog, entryImport]);
};

const readReloadCount = (): number => {
  try {
    return Number(sessionStorage.getItem(ENTRY_RELOAD_COUNT_KEY) || '0') || 0;
  } catch {
    return 0;
  }
};

const clearReloadCount = (): void => {
  try {
    sessionStorage.removeItem(ENTRY_RELOAD_COUNT_KEY);
  } catch {
    // 无痕模式等场景下 sessionStorage 不可用时忽略
  }
};

void loadEntry().then(() => {
  clearReloadCount();
}).catch((error) => {
  console.error('[GoNavi] Failed to load frontend entry', error);
  // 生产构建是本地打包资源，失败重载无意义；仅开发模式自愈。
  if (!import.meta.env.DEV) {
    showBootSplashError(error instanceof Error ? error.message : String(error));
    return;
  }
  const reloadCount = readReloadCount();
  if (reloadCount >= ENTRY_MAX_RELOADS) {
    clearReloadCount();
    showBootSplashError(error instanceof Error ? error.message : String(error));
    return;
  }
  const nextDelay = ENTRY_RELOAD_BASE_DELAY_MS * (reloadCount + 1);
  console.warn(`[GoNavi] 前端入口加载失败，${nextDelay}ms 后整页重载自愈（第 ${reloadCount + 1}/${ENTRY_MAX_RELOADS} 次）`);
  try {
    sessionStorage.setItem(ENTRY_RELOAD_COUNT_KEY, String(reloadCount + 1));
  } catch {
    // sessionStorage 不可用时不计数，靠最长 3 次的自然上限兜底
  }
  window.setTimeout(() => { window.location.reload(); }, nextDelay);
});
