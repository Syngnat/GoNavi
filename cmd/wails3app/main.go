//go:build wails3

// Command wails3app is the Wails v3 migration entry point. It is built only
// with the wails3 tag so the shipping v2 desktop build and CI keep their
// current dependency graph until the migration lands.
package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"runtime/debug"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	frontendbundle "GoNavi-Wails/frontend"
	"GoNavi-Wails/internal/agenttools"
	"GoNavi-Wails/internal/ai/runharness"
	aiservice "GoNavi-Wails/internal/ai/service"
	appcore "GoNavi-Wails/internal/app"
	"GoNavi-Wails/internal/appdata"
	"GoNavi-Wails/internal/deeplink"
	"GoNavi-Wails/internal/desktop"
	"GoNavi-Wails/internal/fileassoc"
	"GoNavi-Wails/internal/logger"
	"GoNavi-Wails/internal/mcpserver"
	"GoNavi-Wails/internal/nativewindow"
	"GoNavi-Wails/internal/plugin"
	"GoNavi-Wails/internal/uievents"
	"GoNavi-Wails/shared/i18n"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

// devBuild is set by the local Taskfile DEV build (-X main.devBuild=1); local
// development instances stay out of the production single-instance id and
// gonavi:// handler so they can run beside an installed build.
var devBuild = "0"

// devChannelBuild is set by dev-channel release builds
// (-X main.devChannelBuild=1). They use a dedicated single-instance id while
// still enforcing one desktop instance within the dev channel.
var devChannelBuild = "0"

// lifecycleService receives the v3 application context before any window is
// shown, mirroring the v2 OnStartup hook the desktop backend expects.
type lifecycleService struct {
	backend *appcore.App
	ai      *aiservice.Service
}

// desktopEventEmitter adapts the v3 event bus to uievents. Wails v2 injected an
// "events" value into the startup context; v3 does not, so every backend push
// would otherwise be dropped silently.
type desktopEventEmitter struct{}

func (desktopEventEmitter) Emit(name string, args ...any) {
	desktop.EventsEmit(context.Background(), name, args...)
}

func (s *lifecycleService) ServiceStartup(ctx context.Context, _ application.ServiceOptions) error {
	ctx = uievents.WithEmitter(ctx, desktopEventEmitter{})
	appcore.InitializeLifecycle(s.backend, ctx)
	aiservice.InitializeLifecycle(s.ai, ctx)
	// Portable updates rename the executable; refresh GoNavi-managed MCP client
	// commands so external clients keep launching the current path.
	if err := aiservice.RepairInstalledLocalMCPClientConfigs(s.ai); err != nil {
		log.Printf("repair local MCP client configs failed: %v", err)
	}
	return nil
}

func (s *lifecycleService) ServiceShutdown() error {
	runBoundedDesktopShutdown(
		desktopServiceShutdownTimeout,
		desktop.HideAllWindows,
		func() {
			appcore.StartWindowsRuntimeProcessReaper()
			aiservice.ShutdownWithContext(s.ai, context.Background())
			s.backend.Shutdown()
		},
	)
	return nil
}

// pluginWindowHost keeps plugin windows on the isolated v2 child path while the
// main window runs on v3. Plugin JavaScript can then never reach the host's Go
// services directly: it only sees the token-scoped loopback bridge.
type pluginWindowHost struct {
	controller *nativewindow.PluginController
}

func (h pluginWindowHost) Open(ctx context.Context, pluginID, windowKey string, launchContext json.RawMessage, locale, theme string) (any, error) {
	return h.controller.Open(ctx, pluginID, windowKey, launchContext, locale, theme)
}

func (h pluginWindowHost) Revoke(id string) {
	h.controller.Revoke(id)
}

func (h pluginWindowHost) Close(ctx context.Context) error {
	return h.controller.Close(ctx)
}

// UpdatePreferences implements the optional host capability probed by
// App.PluginUpdateWindowPreferences; without it, open plugin windows would keep
// their launch-time locale/theme.
func (h pluginWindowHost) UpdatePreferences(raw json.RawMessage) error {
	return h.controller.UpdatePreferences(raw)
}

// pluginWindowRuntimeAssets prefers the Vite-built directory during wails3 dev
// so plugin UI edits are visible without rebuilding the embedded bundle.
func pluginWindowRuntimeAssets() (fs.FS, error) {
	if strings.TrimSpace(os.Getenv("FRONTEND_DEVSERVER_URL")) != "" {
		return os.DirFS(filepath.Join("frontend", "dist", "plugin-window")), nil
	}
	return fs.Sub(frontendbundle.Assets, "plugin-window")
}

func newPluginWindowFactory(backend *appcore.App) appcore.PluginWindowFactory {
	return func(ctx context.Context, manager *plugin.Manager) (appcore.PluginWindowHost, error) {
		runtimeAssets, err := pluginWindowRuntimeAssets()
		if err != nil {
			return nil, err
		}
		controller, err := nativewindow.NewPluginController(manager, nativewindow.PluginControllerOptions{
			Assets:     runtimeAssets,
			Capability: appcore.PluginWindowCapabilityHandler(backend),
			OnWindowClosed: func(ctx context.Context, info nativewindow.PluginWindowInfo) {
				if _, invokeErr := manager.InvokeGeneration(ctx, info.PluginID, info.Generation, "session.teardown", nil); invokeErr != nil {
					log.Printf("plugin window closed teardown failed: %s generation %d", info.PluginID, info.Generation)
				}
			},
		})
		if err != nil {
			return nil, err
		}
		if err := controller.Start(ctx); err != nil {
			return nil, err
		}
		return pluginWindowHost{controller: controller}, nil
	}
}

func main() {
	// MSI brand-icon helper: must run before the update-maintenance gate, which
	// is held for the whole install this action is part of.
	if handled, code := appcore.HandleWindowsInstallerBrandIconArgs(os.Args[1:]); handled {
		if code != 0 {
			os.Exit(code)
		}
		return
	}
	if len(os.Args) > 1 && strings.EqualFold(strings.TrimSpace(os.Args[1]), "--disable-plugins") {
		_ = os.Setenv("GONAVI_DISABLE_PLUGINS", "1")
		os.Args = append(os.Args[:1], os.Args[2:]...)
	}
	if appcore.HandleWindowsRuntimeReaperArgs(os.Args[1:]) {
		return
	}
	// An update restart launches the new process before the old one exits. Wait
	// here so Wails' SingleInstance acquisition does not mistake the new process
	// for a second instance and exit.
	if err := appcore.WaitForWindowsRestartParent(os.Args[1:]); err != nil {
		log.Printf("wait for restart parent failed: %v", err)
		return
	}
	// Match a tight idle & export memory profile: lower GC target when GOGC is unset
	// so startup peaks and large exports return heap pages promptly instead of floating.
	appcore.ConfigureDefaultGCPercent(30)
	isLocalDevRuntime := devBuild == "1" || strings.TrimSpace(os.Getenv("FRONTEND_DEVSERVER_URL")) != ""
	isDevChannel := devChannelBuild == "1"
	isDevRuntime := isLocalDevRuntime || isDevChannel
	// The maintenance gate must run before headless dispatch: scheduled jobs and
	// MCP clients can start during an MSI replacement and would lock the exe.
	if executablePath, err := os.Executable(); err == nil {
		active, checkErr := appcore.WindowsUpdateMaintenanceActive(runtime.GOOS, executablePath)
		if checkErr != nil {
			log.Printf("check Windows update maintenance failed: %v", checkErr)
			return
		}
		if active {
			log.Printf("GoNavi installation is being updated; refusing to start")
			return
		}
	}
	if handled, code := runHeadlessMode(os.Args[1:]); handled {
		if code != 0 {
			os.Exit(code)
		}
		return
	}
	webviewBrowserPath := ""
	var startupWindowPresented atomic.Bool
	defer func() {
		if r := recover(); r != nil {
			reportStartupFailure("panic", fmt.Sprint(r), webviewBrowserPath, debug.Stack())
			logger.Close()
			os.Exit(2)
		}
	}()
	if runtime.GOOS == "windows" {
		if executablePath, err := os.Executable(); err == nil {
			webviewBrowserPath = appdata.ResolveWindowsWebviewBrowserPath(executablePath)
		}
		if !preflightWindowsWebView2(webviewBrowserPath) {
			return
		}
	}
	// The process identity must be fixed before Wails creates its HWND, or
	// Explorer groups the window under the executable's default identity.
	if err := appcore.InitializeWindowsApplicationIdentity(); err != nil {
		log.Printf("initialize Windows application identity failed: %v", err)
	}

	backend := appcore.NewApp()
	appcore.ConfigurePluginWindows(backend, newPluginWindowFactory(backend))
	// Clear WebView2 processes left behind by an earlier exit, then arm the
	// reaper for this process (same lifecycle as the v2 entry point).
	appcore.ReapOrphanedWindowsWebViewProcesses()
	appcore.StartWindowsRuntimeProcessReaper()
	if runtime.GOOS == "windows" && !isDevRuntime {
		// v3's SingleInstance forwards protocol launches as second-instance
		// arguments; registering the handler still has to happen before the
		// marketplace or sign-in pages open a gonavi:// link.
		if executablePath, err := os.Executable(); err == nil {
			if _, err := deeplink.Register(executablePath); err != nil {
				log.Printf("register gonavi:// handler failed: %v", err)
			} else {
				aiservice.SetBuiltinAILoginStartHook(func() {
					if _, err := deeplink.Register(executablePath); err != nil {
						log.Printf("re-register gonavi:// handler failed: %v", err)
					}
				})
			}
			syncWindowsSQLFileAssociation(
				appcore.IsWindowsMSIInstallExecutable(runtime.GOOS, executablePath),
				executablePath,
				fileassoc.Register,
				fileassoc.Unregister,
			)
		}
	}
	// Serve the built-in MCP HTTP endpoint in-process: enabling it no longer
	// costs a second GoNavi process. The child-process mode stays as a fallback
	// when the in-process server cannot start.
	var aiService *aiservice.Service
	aiservice.SetMCPHTTPProcessStarter(func(ctx context.Context, options aiservice.MCPHTTPStartOptions) (aiservice.MCPHTTPProcess, error) {
		mcpBackend, err := mcpserver.NewAppBackendFromApp(backend)
		if err != nil {
			return nil, err
		}
		return mcpserver.StartStreamableHTTPServer(ctx, mcpBackend, mcpserver.HTTPServerOptions{
			Addr:                   options.Addr,
			Path:                   options.Path,
			Token:                  options.Token,
			SchemaOnly:             options.SchemaOnly,
			AccessMode:             options.AccessMode,
			AllowedConnectionIDs:   options.AllowedConnectionIDs,
			ExposeWorkspaceContext: options.ExposeWorkspaceContext,
			ExposePluginTools:      options.ExposePluginTools,
			WorkspaceSnapshotProvider: func(reqCtx context.Context) (*runharness.WorkspaceSnapshot, error) {
				return aiservice.LatestWorkspaceSnapshot(reqCtx, aiService)
			},
		})
	})
	aiService = aiservice.NewServiceWithConfigChangeHandler(appcore.NewCloudBackupChangeHandler(backend))
	// 供应商导入能力必须写活动 Service：宿主把供应商缓存在内存、保存时整表回写，
	// 绕过 Service 直接改 ai_config.json 的结果会被下一次保存覆盖掉。
	backend.SetAIProviderStore(appcore.NewAIServiceProviderStore(aiService))
	if err := aiservice.ConfigurePluginProviderFactory(aiService, appcore.PluginAIProviderFactoryForIntegration(backend)); err != nil {
		log.Printf("configure plugin AI provider failed: %v", err)
	}
	aiservice.SetBuiltinAIClientVersion(appcore.CurrentVersion())
	aiservice.PreloadConfig(aiService)
	aiservice.RegisterLazyModelCatalog(aiService)
	agentTools, agentToolsErr := agenttools.NewDesktopToolCatalog(backend, aiService)
	if agentToolsErr != nil {
		log.Printf("initialize AI agent tool catalog failed: %v", agentToolsErr)
	} else if err := aiservice.ConfigureAgentHarnessDependencies(aiService, aiservice.AgentHarnessDependencies{
		Tools: agentTools,
	}); err != nil {
		log.Printf("configure AI agent harness dependencies failed: %v", err)
	}

	var wailsApp *application.App
	var mainWindow *application.WebviewWindow
	showInitialWindow := func(reason string) {
		if mainWindow != nil && startupWindowPresented.CompareAndSwap(false, true) {
			if reason == "fallback_timeout" {
				logger.Warnf("前端首屏握手超时，仍显示主窗口：场景=桌面应用启动 | 操作=显示主窗口 | 结果=降级成功 | 失败阶段=frontend_ready | 初步判断=前端未在5秒内上报就绪事件 | 建议=检查前端启动日志或WebView加载状态")
			} else {
				logger.Infof("主窗口首次显示完成：场景=桌面应用启动 | 操作=显示主窗口 | 结果=成功 | 触发来源=%s", reason)
			}
			presentMainWindow(mainWindow)
		}
	}
	presentExistingWindow := func(reason string) {
		if mainWindow == nil {
			return
		}
		if startupWindowPresented.CompareAndSwap(false, true) {
			logger.Infof("主窗口首次显示完成：场景=桌面应用启动 | 操作=显示主窗口 | 结果=成功 | 触发来源=%s", reason)
		}
		presentMainWindow(mainWindow)
	}
	queueOrDispatchDeepLink(nil, firstDeepLinkArg(os.Args[1:]))
	queueStartupOpenFiles(os.Args[1:], runtime.GOOS)
	closeGuard := appcore.NewBeforeCloseHandler(backend)
	var quitting atomic.Bool
	var brandIconOnce sync.Once

	appOptions := application.Options{
		Name:             "GoNavi",
		Description:      "Database client",
		FileAssociations: wailsFileAssociations,
		Services: []application.Service{
			application.NewService(backend),
			application.NewService(aiService),
			application.NewService(&lifecycleService{backend: backend, ai: aiService}),
		},
		Assets: application.AssetOptions{
			Handler:    detachedWindowAssetHandler(frontendbundle.Assets),
			Middleware: appcore.GalleryAssetMiddleware(backend, frontendbundle.Assets),
		},
		Windows: application.WindowsOptions{
			// Keep the same WebView2 profile as the v2 build so localStorage
			// (theme, proxy, background image) survives the upgrade/rollback.
			WebviewUserDataPath: appdata.ResolveWindowsWebviewUserDataPath(),
			// Use bundled/external WebView2 109 Fixed Version when present (Windows 7 offline/portable).
			WebviewBrowserPath:    webviewBrowserPath,
			DisabledFeatures:      appdata.DefaultWindowsWebView2DisabledFeatures(),
			AdditionalBrowserArgs: appdata.DefaultWindowsWebView2BrowserArgs(),
		},
		Linux: application.LinuxOptions{
			// Pin GTK g_set_prgname() so Wayland app_id and X11 WM_CLASS stay
			// aligned with gonavi.desktop (StartupWMClass=gonavi) regardless of
			// the executable basename (/usr/bin/gonavi vs gonavi-build-linux-*).
			ProgramName: "gonavi",
		},
		ShouldQuit: func() bool {
			// Cmd+Q and the menu quit path must honour the same pending-edit
			// confirmation as the window close button. ForceQuitApplication sets
			// the handler's allow flag, so the retried quit passes through.
			return shouldAllowApplicationQuit(&quitting, closeGuard)
		},
		PanicHandler: func(details *application.PanicDetails) {
			handleWailsRuntimePanic(details, startupWindowPresented.Load(), webviewBrowserPath, reportStartupFailure, func() {
				logger.Close()
				os.Exit(1)
			})
		},
		ErrorHandler: func(err error) {
			handleWailsRuntimeError(err, startupWindowPresented.Load(), webviewBrowserPath, reportStartupFailure)
		},
		PostShutdown: desktop.DestroyRemainingWindowsForExit,
	}
	singleInstance := resolveSingleInstancePolicy(isLocalDevRuntime, isDevChannel)
	if singleInstance.Enabled {
		appOptions.SingleInstance = &application.SingleInstanceOptions{
			UniqueID: singleInstance.UniqueID,
			OnSecondInstanceLaunch: func(data application.SecondInstanceData) {
				presentExistingWindow("second_instance")
				queueOrDispatchDeepLink(wailsApp, firstDeepLinkArg(data.Args))
				queueOrOpenFiles(wailsApp, sqlFileArgs(data.Args))
			},
		}
	}
	if os.Getenv("GONAVI_V3_DEBUG") == "1" {
		// Lets the migration harness drive the WebView through CDP. Never set in
		// release builds.
		appOptions.Windows.AdditionalBrowserArgs = append(appOptions.Windows.AdditionalBrowserArgs, "--remote-debugging-port=9222")
	}
	if extra := strings.TrimSpace(os.Getenv("GONAVI_V3_BROWSER_ARGS")); extra != "" {
		// Diagnostics switch for WebView2/Chromium flags (memory experiments,
		// tracing). Empty in normal runs.
		appOptions.Windows.AdditionalBrowserArgs = append(appOptions.Windows.AdditionalBrowserArgs, strings.Fields(extra)...)
	}
	wailsApp = application.New(appOptions)

	windowManager := nativewindow.NewV3Manager(wailsApp)
	wailsApp.RegisterService(application.NewService(windowManager))

	if runtime.GOOS == "darwin" {
		menu := wailsApp.Menu.New()
		menu.AddRole(application.AppMenu)
		menu.AddRole(application.EditMenu)
		menu.AddRole(application.WindowMenu)
		sqlMenu := menu.AddSubmenu("SQL")
		sqlMenu.Add("Copy Current Line").
			SetAccelerator("CmdOrCtrl+E").
			OnClick(func(*application.Context) {
				wailsApp.Event.Emit("gonavi:native-select-current-line")
			})
		startupMenuLanguage := resolveStartupMenuLanguage()
		localizer, localizerErr := i18n.NewLocalizer(startupMenuLanguage)
		if localizerErr != nil {
			logger.Warnf("加载 macOS 原生菜单语言目录失败：场景=桌面应用启动 | 操作=初始化原生菜单 | 结果=降级继续 | 失败阶段=加载i18n目录 | 初步判断=内置语言目录读取失败 | 建议=检查安装包完整性 | 语言=%s | 错误=%v", startupMenuLanguage, localizerErr)
			log.Printf("load menu language catalog failed: %v", localizerErr)
		} else {
			logger.Debugf("macOS 原生菜单初始化完成：场景=桌面应用启动 | 操作=初始化原生菜单 | 结果=成功 | 初始语言=%s", startupMenuLanguage)
		}
		preferences := newMacPreferencesMenu(localizer, func(event string) {
			wailsApp.Event.Emit(event)
		})
		preferences.appendTo(menu)
		wailsApp.Menu.SetApplicationMenu(menu)
		wailsApp.Event.On(nativeMenuLanguageEvent, func(event *application.CustomEvent) {
			if event == nil {
				return
			}
			if value, ok := parseMacMenuStringPayload(event.Data); ok {
				preferences.setLanguage(value)
			} else if event.Data != nil {
				logger.Warnf("忽略无效 macOS 原生菜单语言事件：场景=桌面菜单同步 | 操作=解析语言载荷 | 结果=忽略 | 失败阶段=载荷解析 | 初步判断=前端事件载荷格式不符合预期 | 建议=检查前端事件契约 | 事件=%s | 类型=%T", nativeMenuLanguageEvent, event.Data)
			}
		})
		wailsApp.Event.On(nativeMenuThemeEvent, func(event *application.CustomEvent) {
			if event == nil {
				return
			}
			if value, ok := parseMacMenuStringPayload(event.Data); ok {
				preferences.setTheme(value)
			} else if event.Data != nil {
				logger.Warnf("忽略无效 macOS 原生菜单主题事件：场景=桌面菜单同步 | 操作=解析主题载荷 | 结果=忽略 | 失败阶段=载荷解析 | 初步判断=前端事件载荷格式不符合预期 | 建议=检查前端事件契约 | 事件=%s | 类型=%T", nativeMenuThemeEvent, event.Data)
			}
		})
		wailsApp.Event.On(nativeMenuSyncEvent, func(event *application.CustomEvent) {
			if event == nil {
				return
			}
			if payload, ok := parseMacMenuSyncPayload(event.Data); ok {
				preferences.syncPreferences(payload)
			} else if event.Data != nil {
				logger.Warnf("忽略无效 macOS 原生菜单合并同步事件：场景=桌面菜单同步 | 操作=解析合并同步载荷 | 结果=忽略 | 失败阶段=载荷解析 | 初步判断=前端事件载荷格式不符合预期 | 建议=检查前端事件契约 | 事件=%s | 类型=%T", nativeMenuSyncEvent, event.Data)
			}
		})
	}

	// The frontend registers its listeners during startup; replay everything
	// queued before it signalled readiness. The flag and both queues share one
	// mutex so a concurrent reload cannot drop an event between them.
	wailsApp.Event.On(frontendReadyEvent, func(*application.CustomEvent) {
		markFrontendReadyAndReplay(wailsApp)

		// A reload drops the editor's in-memory transaction IDs while the backend
		// transaction still holds row locks; roll the orphaned ones back.
		appcore.HandleFrontendDomReady(backend)
		appcore.SetFrontendIdleForMemoryTrim(backend, false)
		desktop.TuneWebViewDevToolsMemory()
		backend.ScheduleStartupMemoryTrim()
		presentExistingWindow("frontend_ready")
		if runtime.GOOS == "windows" {
			brandIconOnce.Do(func() {
				if err := appcore.InitializePersistedNativeBrandIcon(backend, context.Background()); err != nil {
					log.Printf("apply persisted brand icon failed: %v", err)
				}
			})
		}
	})
	wailsApp.Event.On(appcore.FrontendIdleStateEvent, func(event *application.CustomEvent) {
		if event == nil {
			return
		}
		if event.Sender != "" && mainWindow != nil && event.Sender != mainWindow.Name() {
			return
		}
		if idle, ok := appcore.ParseFrontendIdleEventData(event.Data); ok {
			appcore.SetFrontendIdleForMemoryTrim(backend, idle)
		}
	})
	wailsApp.Event.OnApplicationEvent(events.Common.ApplicationLaunchedWithUrl, func(event *application.ApplicationEvent) {
		// macOS delivers cold-start URLs here, not through os.Args; queue until
		// the React listeners exist.
		if queueOrDispatchDeepLink(wailsApp, event.Context().URL()) {
			presentExistingWindow("deep_link")
		}
	})
	wailsApp.Event.OnApplicationEvent(events.Common.ApplicationOpenedWithFile, func(event *application.ApplicationEvent) {
		eventContext := event.Context()
		if queueOrOpenNativeFiles(wailsApp, openedFilePaths(eventContext.Filename(), eventContext.OpenedFiles()), runtime.GOOS == "windows") {
			presentExistingWindow("open_file")
		}
	})

	hideUntilFrontendReady := runtime.GOOS == "windows" || runtime.GOOS == "darwin"
	frameless, backgroundType, backgroundColour, macWindow := resolveV3WindowChrome(runtime.GOOS)
	windowOptions := application.WebviewWindowOptions{
		Title:            "GoNavi",
		Width:            1440,
		Height:           900,
		MinWidth:         desktop.MainWindowMinWidth,
		MinHeight:        desktop.MainWindowMinHeight,
		Hidden:           hideUntilFrontendReady,
		Frameless:        frameless,
		BackgroundType:   backgroundType,
		BackgroundColour: backgroundColour,
		Mac:              macWindow,
		URL:              resolveV3StartURL(runtime.GOOS),
		// Wails v3 native file-drop coordinate scaling calls Win10+ GetDpiForWindow
		// without a Proc.Find guard; disable native drop on Windows 7 to avoid a panic.
		EnableFileDrop: !appdata.IsWindows7OrOlder(),
		Windows: application.WindowsWindow{
			// Windows 7 Basic/Classic/RDP disables DWM composition (Aero), causing
			// DwmExtendFrameIntoClientArea in WM_ACTIVATE to fail fatally unless disabled.
			DisableFramelessWindowDecorations: appdata.IsWindows7OrOlder(),
		},
	}
	if os.Getenv("GONAVI_V3_DEBUG") == "1" {
		windowOptions.OpenInspectorOnStartup = true
	}
	mainWindow = wailsApp.Window.NewWithOptions(windowOptions)
	desktop.Bind(wailsApp, mainWindow)
	// Closing the main window goes through the same pending-edit confirmation
	// the v2 OnBeforeClose hook used; the frontend answers with
	// ForceQuitApplication, which lets the retried close pass.
	// Hooks run synchronously before Wails' built-in close listener, so Cancel
	// reliably blocks the close. OnWindowEvent is asynchronous and could let the
	// window close before the pending-edit confirmation appears.
	mainWindow.RegisterHook(events.Common.WindowClosing, func(event *application.WindowEvent) {
		if !shouldAllowApplicationQuit(&quitting, closeGuard) {
			event.Cancel()
		}
	})
	// Hidden or minimised windows hand idle Go heap back to the OS after a
	// delay; the trim skips while queries, imports or exports are running.
	desktop.SetWindowFocusChangedHandler(backend.SetWindowFocusedForMemoryTrim)
	for _, eventType := range []events.WindowEventType{events.Common.WindowHide, events.Common.WindowMinimise} {
		mainWindow.OnWindowEvent(eventType, func(*application.WindowEvent) {
			desktop.ReportWindowFocused(desktop.MainWindowFocusID, false)
			backend.SetWindowHiddenForMemoryTrim(true)
		})
	}
	for _, eventType := range []events.WindowEventType{events.Common.WindowRestore, events.Common.WindowUnMinimise, events.Common.WindowShow} {
		mainWindow.OnWindowEvent(eventType, func(*application.WindowEvent) {
			backend.SetWindowHiddenForMemoryTrim(false)
		})
	}
	mainWindow.OnWindowEvent(desktop.WindowLostFocusEvent(), func(*application.WindowEvent) {
		desktop.ReportWindowFocused(desktop.MainWindowFocusID, false)
	})
	mainWindow.OnWindowEvent(events.Common.WindowFocus, func(*application.WindowEvent) {
		desktop.ReportWindowFocused(desktop.MainWindowFocusID, true)
	})
	// Every navigation (including Ctrl+R) re-creates the frontend while backend
	// transactions survive; roll back the orphaned ones before the new UI runs.
	mainWindow.OnWindowEvent(events.Common.WindowRuntimeReady, func(*application.WindowEvent) {
		// Every navigation recreates the frontend. Queue file/deep-link events
		// again until the new document registers its listeners.
		markFrontendNotReady()
		appcore.SetFrontendIdleForMemoryTrim(backend, false)
		desktop.TuneWebViewDevToolsMemory()
		appcore.HandleFrontendDomReady(backend)
	})
	// v3 reports native drops as a window event; the frontend keeps its v2
	// OnFileDrop contract through the compatibility runtime.
	mainWindow.OnWindowEvent(events.Common.WindowFilesDropped, func(event *application.WindowEvent) {
		context := event.Context()
		payload := map[string]any{
			"x":     0,
			"y":     0,
			"paths": context.DroppedFiles(),
		}
		if details := context.DropTargetDetails(); details != nil {
			payload["x"] = details.X
			payload["y"] = details.Y
			payload["dropTarget"] = details
		}
		// Deliver only to the window that received the drop; EmitEvent goes through
		// the application-wide bus and would make every detached workbench open
		// the same file.
		mainWindow.DispatchWailsEvent(&application.CustomEvent{
			Name:   "gonavi:file-drop",
			Data:   payload,
			Sender: mainWindow.Name(),
		})
	})
	if hideUntilFrontendReady {
		// The frontend shows the window after its first paint; this fallback
		// keeps a broken bundle visible instead of leaving an invisible app.
		time.AfterFunc(5*time.Second, func() {
			showInitialWindow("fallback_timeout")
		})
	} else {
		showInitialWindow("immediate")
	}

	if err := wailsApp.Run(); err != nil {
		reportStartupFailure("run", safeErrorMessage(err), webviewBrowserPath, debug.Stack())
		logger.Close()
		log.Fatal(err)
	}
}

// detachedWindowAssetHandler serves the SPA and injects the detached-window
// runtime for /__gonavi/detached/window/<id>. The injected script reuses the
// same window.go bindings every other page uses, so no HTTP bridge or token is
// needed between windows in the v3 build.
func detachedWindowAssetHandler(frontendFS fs.FS) http.Handler {
	static := application.AssetFileServerFS(frontendFS)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		const prefix = "/__gonavi/detached/window/"
		detached := strings.HasPrefix(r.URL.Path, prefix)
		if !detached && r.URL.Path != "/" && r.URL.Path != "/index.html" {
			static.ServeHTTP(w, r)
			return
		}

		id := ""
		if detached {
			id = strings.Trim(strings.TrimPrefix(r.URL.Path, prefix), "/")
			if id == "" {
				http.NotFound(w, r)
				return
			}
		}

		// Ask the v3 asset handler for the SPA document instead of reading the
		// embedded FS directly: in wails3 dev it proxies Vite (so the injected
		// page keeps HMR), and in production it serves the embedded bundle.
		sub := r.Clone(r.Context())
		sub.URL.Path = "/"
		sub.URL.RawPath = ""
		captured := &responseCapture{header: make(http.Header)}
		static.ServeHTTP(captured, sub)
		contentType := strings.ToLower(captured.header.Get("Content-Type"))
		if captured.status != http.StatusOK || !strings.Contains(contentType, "text/html") {
			captured.writeTo(w)
			return
		}

		// The flag tells the frontend bundle it is running inside Wails v3
		// before any frame script executes; the v3 runtime itself is injected
		// only after navigation completes, which is too late for the first
		// binding calls and would otherwise fall through to the browser mock.
		script := `<script>window.__GONAVI_WAILS3__=true;</script>`
		if detached {
			script += fmt.Sprintf(
				`<script>(function(){var id=%s;window.__GONAVI_DETACHED_ID__=id;window.__GONAVI_DETACHED__={loadBootstrap:function(){return window.go.nativewindow.Manager.Bootstrap(id);},action:function(action,payload){return window.go.nativewindow.Manager.Action(id,action,payload||{});},present:function(){return window.go.nativewindow.Manager.Present(id);}};})();</script>`,
				strconv.Quote(id),
			)
		}
		page := strings.Replace(captured.body.String(), "</head>", script+"</head>", 1)
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(page))
	})
}

// responseCapture lets the index injection pass through the v3 asset handler
// (including its dev-server proxy) without writing to the real response.
type responseCapture struct {
	header http.Header
	status int
	body   bytes.Buffer
}

func (c *responseCapture) Header() http.Header { return c.header }

func (c *responseCapture) WriteHeader(status int) {
	if c.status == 0 {
		c.status = status
	}
}

func (c *responseCapture) Write(payload []byte) (int, error) {
	if c.status == 0 {
		c.status = http.StatusOK
	}
	return c.body.Write(payload)
}

func (c *responseCapture) writeTo(w http.ResponseWriter) {
	for name, values := range c.header {
		w.Header()[name] = values
	}
	status := c.status
	if status == 0 {
		status = http.StatusOK
	}
	w.WriteHeader(status)
	_, _ = w.Write(c.body.Bytes())
}
