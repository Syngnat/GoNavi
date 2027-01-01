import React, { useEffect, useSyncExternalStore } from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
// import './index.css' // Optional global styles

import { setCurrentLanguage } from './i18n';
import { I18nProvider } from './i18n/provider'
import { applyDayjsLocale } from './i18n/runtime'
import { useStore } from './store'
import RootErrorBoundary from './components/RootErrorBoundary'
import { hideBootSplash, isWindowsUserAgent } from './utils/bootSplash'
import {
    signalMainWindowFrontendReady, waitForMainWindowContentPaint,
    waitForStartupWindowGeometrySettled,
} from './utils/mainWindowStartup'
import { isEarlyMainWindowRevealed } from './utils/earlyMainWindowReveal'
import { setMainWindowSplashBackground } from './utils/mainWindowRuntime'
import { configureAntdStaticOverlayLayer } from './utils/overlayZIndex'
import { devHarnessMode } from './dev/devHarnessMode';
import { startPluginInstallDeeplinkListener } from './components/pluginManager/pluginInstallDeeplink';
import { installIpcMeter } from './utils/ipcMeter';
import { installTabSwitchProbe } from './utils/tabSwitchProbe';

configureAntdStaticOverlayLayer();

const needsBrowserMockRuntime = (
    typeof window !== 'undefined'
    && !(window as any).__GONAVI_WAILS3__
    && (
        typeof (window as any).go?.app?.App?.GetSavedConnections !== 'function'
        || typeof (window as any).go?.aiservice?.Service?.AIGetProviders !== 'function'
    )
);
if (needsBrowserMockRuntime) {
    const hasAppBinding = typeof (window as any).go?.app?.App?.GetSavedConnections === 'function';
    const hasAIBinding = typeof (window as any).go?.aiservice?.Service?.AIGetProviders === 'function';
    const {
        installBrowserMockRuntime,
        shouldInstallBrowserMockScriptWorkbench,
    } = await import('./dev/browserMock/installBrowserMockRuntime');
    installBrowserMockRuntime({
        includeScriptWorkbench: shouldInstallBrowserMockScriptWorkbench(hasAppBinding, hasAIBinding),
    });
}
// 诊断设施安装点（各一行，默认关闭、只读计量）。放在 mock 之后：dev/Web 模式下绑定由 mock 提供。
installIpcMeter();
installTabSwitchProbe(useStore);
const rootNode = document.getElementById('root')!;

const readBrowserLanguages = (): string[] => {
    if (typeof navigator === 'undefined') return [];
    if (Array.isArray(navigator.languages) && navigator.languages.length > 0) {
        return [...navigator.languages];
    }
    return navigator.language ? [navigator.language] : [];
};

const serializeBrowserLanguages = (languages: readonly string[]) => languages.join('\n');

const deserializeBrowserLanguages = (snapshot: string) =>
    snapshot ? snapshot.split('\n').filter(Boolean) : [];

const getBrowserLanguageSnapshot = () => serializeBrowserLanguages(readBrowserLanguages());

const subscribeBrowserLanguageChange = (listener: () => void) => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
        return () => {};
    }
    window.addEventListener('languagechange', listener);
    return () => {
        if (typeof window.removeEventListener === 'function') {
            window.removeEventListener('languagechange', listener);
        }
    };
};

const subscribeStoreHydration = (listener: () => void) => {
    if (useStore.persist.hasHydrated()) {
        listener();
        return () => {};
    }
    return useStore.persist.onFinishHydration(() => {
        listener();
    });
};

const getStoreHydrationSnapshot = () => useStore.persist.hasHydrated();

const Root = ({ rootComponent }: { rootComponent: React.ReactNode }) => {
    const isStoreHydrated = useSyncExternalStore(
        subscribeStoreHydration,
        getStoreHydrationSnapshot,
        getStoreHydrationSnapshot,
    );
    const languagePreference = useStore((state) => state.languagePreference);
    const setLanguagePreference = useStore((state) => state.setLanguagePreference);
    const browserLanguageSnapshot = useSyncExternalStore(
        subscribeBrowserLanguageChange,
        getBrowserLanguageSnapshot,
        getBrowserLanguageSnapshot,
    );

    useEffect(() => {
        if (!isStoreHydrated) {
            return;
        }
        // 市场网站 gonavi://plugin/install 的接收端；订阅先行，早于首屏握手发出。
        const stopPluginInstallDeeplink = startPluginInstallDeeplinkListener();
        let cancelled = false;
        // Windows 桌面窗口保持隐藏时 rAF 和 setTimeout 都会被 Chromium 节流到秒级。
        // 因此先让启动遮罩在原生窗口内显示，再等真正可见后的两帧撤掉遮罩；
        // 非 Windows 维持原顺序，避免改变 WebKit 与 Web 模式的既有首帧行为。
        const runStartupHandshake = async () => {
            if (isWindowsUserAgent()) {
                await waitForStartupWindowGeometrySettled(1500);
                if (cancelled) return;
                if (isEarlyMainWindowRevealed()) {
                    await waitForMainWindowContentPaint();
                    if (cancelled) return;
                    hideBootSplash();
                    await signalMainWindowFrontendReady();
                    return;
                }
                await setMainWindowSplashBackground();
                if (cancelled) return;
                await signalMainWindowFrontendReady();
                if (cancelled) return;
                await waitForMainWindowContentPaint();
                if (cancelled) return;
                hideBootSplash();
                return;
            }
            await waitForMainWindowContentPaint();
            if (cancelled) return;
            hideBootSplash();
            await waitForStartupWindowGeometrySettled();
            if (cancelled) return;
            await signalMainWindowFrontendReady();
        };
        void runStartupHandshake().catch((error) => {
            console.warn('[GoNavi] Startup window handshake failed:', error);
            if (!cancelled) {
                hideBootSplash();
                void signalMainWindowFrontendReady();
            }
        });
        return () => {
            cancelled = true;
            stopPluginInstallDeeplink();
        };
    }, [isStoreHydrated]);

    if (!isStoreHydrated) {
        return null;
    }

    const systemLanguages = deserializeBrowserLanguages(browserLanguageSnapshot);
    const resolvedLanguage = setCurrentLanguage(languagePreference, systemLanguages);
    applyDayjsLocale(resolvedLanguage);

    return (
        <I18nProvider
            preference={languagePreference}
            onPreferenceChange={setLanguagePreference}
            systemLanguages={systemLanguages}
        >
            {rootComponent}
        </I18nProvider>
    );
};

const renderRoot = async () => {
    let rootComponent: React.ReactNode = <App />;
    if (devHarnessMode === 'datagrid-perf') {
        const { default: PerfDataGridHarness } = await import('./dev/PerfDataGridHarness');
        rootComponent = <PerfDataGridHarness />;
    }

    ReactDOM.createRoot(rootNode).render(
      <React.StrictMode>
        <RootErrorBoundary>
          <Root rootComponent={rootComponent} />
        </RootErrorBoundary>
      </React.StrictMode>,
    );
};

void renderRoot();
