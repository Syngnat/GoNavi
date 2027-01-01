/**
 * Wails v3 compatibility bridge.
 *
 * The shipping v2 build injects `window.go` and `window.runtime` before the
 * app loads. Wails v3 injects its runtime only after navigation completes and
 * ships no v2-shaped globals, so this bridge installs them as soon as the Go
 * side marks the document with `__GONAVI_WAILS3__`. Bindings and runtime calls
 * wait for `window._wails` and then load `@wailsio/runtime` lazily, which keeps
 * the v2 and browser builds untouched.
 */

type AnyRecord = Record<string, any>;
type WailsRuntime = typeof import('@wailsio/runtime');

const PACKAGE_NAMESPACES: Record<string, string> = {
    app: 'GoNavi-Wails/internal/app',
    aiservice: 'GoNavi-Wails/internal/ai/service',
    nativewindow: 'GoNavi-Wails/internal/nativewindow',
};

// The v3 build registers V3Manager (native windows in the same process); the
// frontend keeps calling the v2-generated Manager namespace.
const SERVICE_ALIASES: Record<string, string> = {
    'nativewindow.Manager': 'V3Manager',
};

let runtimePromise: Promise<WailsRuntime> | null = null;
let removeFileDropListener: (() => void) | null = null;
const WAILS_RUNTIME_CONFIG_READY_EVENT = 'wails:runtime-config-ready';
const wailsRuntimeReadyWaiters = new Set<() => void>();

function ensureWailsRuntimeWatcher(): void {
    if (typeof window === 'undefined') return;
    const w = window as AnyRecord & { _wails?: unknown };
    const descriptor = Object.getOwnPropertyDescriptor(window, '_wails');
    if (descriptor?.get && descriptor?.set) return;
    if (w._wails || (descriptor && descriptor.configurable === false)) return;
    try {
        let current = w._wails;
        Object.defineProperty(window, '_wails', {
            configurable: true,
            enumerable: true,
            get: () => current,
            set: (value: unknown) => {
                current = value;
                if (!value) return;
                const waiters = Array.from(wailsRuntimeReadyWaiters);
                wailsRuntimeReadyWaiters.clear();
                waiters.forEach((notify) => notify());
            },
        });
    } catch {
        // Non-configurable hosts fall back to the bounded timer below.
    }
}

function loadWails3Runtime(): Promise<WailsRuntime> {
    if (runtimePromise) return runtimePromise;
    ensureWailsRuntimeWatcher();
    runtimePromise = new Promise<WailsRuntime>((resolve, reject) => {
        let settled = false;
        let retryTimer: number | null = null;
        const cleanup = () => {
            window.removeEventListener(WAILS_RUNTIME_CONFIG_READY_EVENT, finish);
            wailsRuntimeReadyWaiters.delete(finish);
            if (retryTimer !== null) {
                window.clearTimeout(retryTimer);
                retryTimer = null;
            }
        };
        const scheduleFallback = () => {
            retryTimer = window.setTimeout(() => {
                retryTimer = null;
                if (!finish()) scheduleFallback();
            }, 1000);
        };
        function finish(): boolean {
            if (settled) return true;
            if (!(window as AnyRecord)._wails) return false;
            settled = true;
            cleanup();
            void import('@wailsio/runtime').then(resolve, (error) => {
                runtimePromise = null;
                reject(error);
            });
            return true;
        }
        window.addEventListener(WAILS_RUNTIME_CONFIG_READY_EVENT, finish);
        if (!finish()) {
            wailsRuntimeReadyWaiters.add(finish);
            scheduleFallback();
        }
    });
    return runtimePromise;
}

function whenRuntime(callback: (rt: WailsRuntime) => void): void {
    void loadWails3Runtime().then(callback);
}

function bindingName(namespace: string, service: string, method: string): string {
    const pkg = PACKAGE_NAMESPACES[namespace] ?? namespace;
    const serviceName = SERVICE_ALIASES[`${namespace}.${service}`] ?? service;
    return `${pkg}.${serviceName}.${method}`;
}

type ProxyCache = Map<string, AnyRecord>;

function createServiceProxy(namespace: string, service: string, serviceCache: ProxyCache): AnyRecord {
    const cacheKey = `${namespace}.${service}`;
    const cachedService = serviceCache.get(cacheKey);
    if (cachedService) {
        return cachedService;
    }
    const methodCache = new Map<string, (...args: unknown[]) => Promise<unknown>>();
    const proxy = new Proxy(
        {},
        {
            get: (target, method) => {
                if (typeof method !== 'string') {
                    return undefined;
                }
                if (Object.prototype.hasOwnProperty.call(target, method)) {
                    return Reflect.get(target, method);
                }
                let cachedMethod = methodCache.get(method);
                if (!cachedMethod) {
                    cachedMethod = (...args: unknown[]) =>
                        loadWails3Runtime().then((rt) =>
                            rt.Call.ByName(bindingName(namespace, service, method), ...args),
                        );
                    methodCache.set(method, cachedMethod);
                }
                return cachedMethod;
            },
        },
    );
    serviceCache.set(cacheKey, proxy);
    return proxy;
}

function createDetachedControlService(id: string, serviceCache: ProxyCache): AnyRecord {
    const cacheKey = `nativewindow.Control:${id}`;
    const cachedService = serviceCache.get(cacheKey);
    if (cachedService) {
        return cachedService;
    }
    const callManager = (method: string, ...args: unknown[]) =>
        loadWails3Runtime().then((rt) =>
            rt.Call.ByName(`GoNavi-Wails/internal/nativewindow.V3Manager.${method}`, ...args),
        );
    const hideForAISettings = async (
        revision: number,
        providerId?: string,
    ) => {
        const normalized = Math.trunc(Number(revision)) || 0;
        // Match the v2 Control order: park the window first,
        // then ask the host to open settings. Restore focus
        // when the host rejects the request as stale.
        const hidden = await callManager('HideWithRevision', id, normalized);
        if (hidden?.success === false) {
            return hidden;
        }
        const result = await callManager('Action', id, 'open-ai-settings', {
            visibilityRevision: normalized,
            providerId: String(providerId || ''),
        });
        if (result?.applied === false) {
            await callManager('Focus', id);
            return {
                success: false,
                message: 'open AI settings was superseded by a newer window focus',
                visibilityRevision: result?.visibilityRevision,
            };
        }
        return result;
    };
    const service = {
        Hide: (revision?: number) =>
            callManager('HideWithRevision', id, Math.trunc(Number(revision)) || 0),
        HideForAISettings: (revision: number) => hideForAISettings(revision),
        HideForAISettingsProvider: (revision: number, providerId?: string) =>
            hideForAISettings(revision, providerId),
        Close: () => callManager('Close', id),
        CancelClose: () => callManager('Action', id, 'cancel-close', {}),
    };
    serviceCache.set(cacheKey, service);
    return service;
}

function createNamespaceProxy(namespace: string, namespaceCache: ProxyCache, serviceCache: ProxyCache): AnyRecord {
    const cachedNamespace = namespaceCache.get(namespace);
    if (cachedNamespace) {
        return cachedNamespace;
    }
    const proxy = new Proxy(
        {},
        {
            get: (target, service) => {
                if (typeof service !== 'string') {
                    return undefined;
                }
                if (Object.prototype.hasOwnProperty.call(target, service)) {
                    return Reflect.get(target, service);
                }
                // Detached windows used a per-window Control service in the
                // v2 child. The v3 manager targets the same window by the id
                // injected into the detached document.
                if (namespace === 'nativewindow' && service === 'Control') {
                    const id = String((window as AnyRecord).__GONAVI_DETACHED_ID__ || '').trim();
                    if (id) {
                        return createDetachedControlService(id, serviceCache);
                    }
                }
                return createServiceProxy(namespace, service, serviceCache);
            },
        },
    );
    namespaceCache.set(namespace, proxy);
    return proxy;
}

function createGoProxy(): AnyRecord {
    const namespaceCache: ProxyCache = new Map();
    const serviceCache: ProxyCache = new Map();
    return new Proxy(
        {},
        {
            get: (target, namespace) => {
                if (typeof namespace !== 'string') {
                    return undefined;
                }
                if (Object.prototype.hasOwnProperty.call(target, namespace)) {
                    return Reflect.get(target, namespace);
                }
                return createNamespaceProxy(namespace, namespaceCache, serviceCache);
            },
        },
    );
}

function spreadEventData(data: unknown, callback: (...args: unknown[]) => void): void {
    if (data === undefined || data === null) {
        callback();
        return;
    }
    if (Array.isArray(data)) {
        callback(...data);
        return;
    }
    callback(data);
}

function subscribeEvent(
    name: string,
    callback: (...args: unknown[]) => void,
): () => void {
    let cancelled = false;
    let unsubscribe: (() => void) | null = null;
    void loadWails3Runtime().then((rt) => {
        if (cancelled) {
            return;
        }
        unsubscribe = rt.Events.On(name, (event) => spreadEventData(event?.data, callback));
    });
    return () => {
        cancelled = true;
        unsubscribe?.();
    };
}

function createRuntimeShim(): AnyRecord {
    const log = (level: 'log' | 'info' | 'warn' | 'error' | 'debug') => (message: unknown) =>
        console[level](message);

    return {
        LogPrint: log('log'),
        LogTrace: log('debug'),
        LogDebug: log('debug'),
        LogInfo: log('info'),
        LogWarning: log('warn'),
        LogError: log('error'),

        EventsOn: subscribeEvent,
        EventsOnce: (name: string, callback: (...args: unknown[]) => void) => {
            let cancelled = false;
            let unsubscribe: (() => void) | null = null;
            void loadWails3Runtime().then((rt) => {
                if (!cancelled) {
                    unsubscribe = rt.Events.Once(name, (event) =>
                        spreadEventData(event?.data, callback),
                    );
                }
            });
            return () => {
                cancelled = true;
                unsubscribe?.();
            };
        },
        EventsOnMultiple: (name: string, callback: (...args: unknown[]) => void, count: number) => {
            let cancelled = false;
            let unsubscribe: (() => void) | null = null;
            void loadWails3Runtime().then((rt) => {
                if (!cancelled) {
                    unsubscribe = rt.Events.OnMultiple(
                        name,
                        (event) => spreadEventData(event?.data, callback),
                        count,
                    );
                }
            });
            return () => {
                cancelled = true;
                unsubscribe?.();
            };
        },
        // v3 Emit takes one payload; Go stores multiple arguments as an array.
        EventsEmit: (name: string, ...data: unknown[]) =>
            loadWails3Runtime().then((rt) => {
                const emit = rt.Events.Emit as (eventName: string, ...payload: unknown[]) => Promise<boolean>;
                if (data.length === 0) {
                    return emit(name);
                }
                return emit(name, data.length === 1 ? data[0] : data);
            }),
        EventsOff: (...names: string[]) => {
            if (names.length === 0) {
                return;
            }
            whenRuntime((rt) => {
                (rt.Events.Off as (...eventNames: string[]) => void)(...names);
            });
        },
        EventsOffAll: () => whenRuntime((rt) => rt.Events.OffAll()),

        BrowserOpenURL: (url: string) => whenRuntime((rt) => void rt.Browser.OpenURL(url)),

        WindowGetSize: () =>
            loadWails3Runtime().then((rt) =>
                rt.Window.Size().then((size) => ({ w: size.width, h: size.height })),
            ),
        WindowGetPosition: () => loadWails3Runtime().then((rt) => rt.Window.Position()),
        // Window mutation methods return the runtime promise so startup can
        // await InvokeSync completion instead of polling with hidden timers.
        WindowSetSize: (width: number, height: number) =>
            loadWails3Runtime().then((rt) => rt.Window.SetSize(width, height)),
        WindowSetPosition: (x: number, y: number) =>
            loadWails3Runtime().then((rt) => rt.Window.SetPosition(x, y)),
        WindowSetTitle: (title: string) => whenRuntime((rt) => void rt.Window.SetTitle(title)),
        WindowSetMinSize: (width: number, height: number) =>
            whenRuntime((rt) => void rt.Window.SetMinSize(width, height)),
        WindowSetMaxSize: (width: number, height: number) =>
            whenRuntime((rt) => void rt.Window.SetMaxSize(width, height)),
        WindowSetAlwaysOnTop: (onTop: boolean) =>
            whenRuntime((rt) => void rt.Window.SetAlwaysOnTop(onTop)),
        WindowCenter: () => whenRuntime((rt) => void rt.Window.Center()),
        WindowShow: () => loadWails3Runtime().then((rt) => rt.Window.Show()),
        WindowHide: () => whenRuntime((rt) => void rt.Window.Hide()),
        WindowMaximise: () => loadWails3Runtime().then((rt) => rt.Window.Maximise()),
        WindowUnmaximise: () => loadWails3Runtime().then((rt) => rt.Window.UnMaximise()),
        WindowToggleMaximise: () => whenRuntime((rt) => void rt.Window.ToggleMaximise()),
        WindowMinimise: () => whenRuntime((rt) => void rt.Window.Minimise()),
        WindowUnminimise: () => whenRuntime((rt) => void rt.Window.UnMinimise()),
        WindowFullscreen: () => whenRuntime((rt) => void rt.Window.Fullscreen()),
        WindowUnfullscreen: () => whenRuntime((rt) => void rt.Window.UnFullscreen()),
        WindowIsFullscreen: () => loadWails3Runtime().then((rt) => rt.Window.IsFullscreen()),
        WindowIsMaximised: () => loadWails3Runtime().then((rt) => rt.Window.IsMaximised()),
        WindowIsMinimised: () => loadWails3Runtime().then((rt) => rt.Window.IsMinimised()),
        WindowIsNormal: () =>
            loadWails3Runtime().then((rt) =>
                Promise.all([
                    rt.Window.IsFullscreen(),
                    rt.Window.IsMaximised(),
                    rt.Window.IsMinimised(),
                ]).then(([fullscreen, maximised, minimised]) => !fullscreen && !maximised && !minimised),
            ),
        WindowReload: () => whenRuntime((rt) => void rt.Window.Reload()),
        WindowReloadApp: () => whenRuntime((rt) => void rt.Window.ForceReload()),
        WindowSetBackgroundColour: (r: number, g: number, b: number, a: number) =>
            loadWails3Runtime().then((rt) => rt.Window.SetBackgroundColour(r, g, b, a)),
        WindowSetSystemDefaultTheme: () => undefined,
        WindowSetLightTheme: () => undefined,
        WindowSetDarkTheme: () => undefined,

        ClipboardGetText: () => loadWails3Runtime().then((rt) => rt.Clipboard.Text()),
        ClipboardSetText: (text: string) =>
            loadWails3Runtime().then((rt) => rt.Clipboard.SetText(text)),

        Environment: () =>
            loadWails3Runtime().then((rt) =>
                rt.System.Environment().then((environment) => ({
                    buildType: environment.Debug ? 'dev' : 'production',
                    platform: environment.OS,
                    arch: environment.Arch,
                })),
            ),

        Quit: () => whenRuntime((rt) => void rt.Application.Quit()),
        Show: () => whenRuntime((rt) => void rt.Application.Show()),
        Hide: () => whenRuntime((rt) => void rt.Application.Hide()),

        // v3 delivers native drops to the window event bus in Go; the desktop
        // host forwards them as `gonavi:file-drop` for this shim.
        OnFileDrop: (
            callback: (x: number, y: number, paths: string[]) => void,
            useDropTarget = false,
        ) => {
            removeFileDropListener?.();
            removeFileDropListener = subscribeEvent('gonavi:file-drop', (payload) => {
                const record = (payload ?? {}) as {
                    x?: number;
                    y?: number;
                    paths?: string[];
                    dropTarget?: unknown;
                };
                // v2 semantics: useDropTarget only fires when the drop landed on a
                // [data-file-drop-target] element.
                if (useDropTarget && !record.dropTarget) {
                    return;
                }
                callback(Number(record.x ?? 0), Number(record.y ?? 0), record.paths ?? []);
            });
        },
        OnFileDropOff: () => {
            removeFileDropListener?.();
            removeFileDropListener = null;
        },
        CanResolveFilePaths: () => false,
    };
}

// v2's detached runtime script translated Manager commands into DOM custom
// events. The React close/hide hooks still listen for those DOM events, so the
// v3 bridge must provide the same translation.
function installDetachedCommandBridge(): void {
    const w = window as AnyRecord;
    const id = String(w.__GONAVI_DETACHED_ID__ || '').trim();
    if (!id) {
        return;
    }
    subscribeEvent('gonavi:native-detached-command', (command) => {
        const record = (command ?? {}) as AnyRecord;
        if (String(record.id || '') !== id) {
            return;
        }
        if (record.action === 'close') {
            window.dispatchEvent(new CustomEvent('gonavi:native-detached-request-close', {
                detail: { reason: String(record.reason || record.payload?.reason || '') },
            }));
            return;
        }
        if (record.action === 'hide') {
            window.dispatchEvent(new CustomEvent('gonavi:native-detached-request-hide', {
                detail: {
                    visibilityRevision: Math.trunc(Number(record.payload?.visibilityRevision)) || 0,
                },
            }));
        }
    });
}

export function installWails3Bridge(): void {
    if (typeof window === 'undefined') {
        return;
    }
    const w = window as AnyRecord;
    const isWails3 = w.__GONAVI_WAILS3__ === true || Boolean(w._wails);
    if (!isWails3 || w.__GONAVI_V3_BRIDGE__) {
        return;
    }
    w.__GONAVI_V3_BRIDGE__ = true;
    // Replace the browser mock and any partial v2 compatibility object before
    // the app renders. The proxies resolve once the v3 runtime is injected.
    w.go = createGoProxy();
    w.runtime = createRuntimeShim();
    installDetachedCommandBridge();
}

export const wails3Bridge = { installWails3Bridge };
