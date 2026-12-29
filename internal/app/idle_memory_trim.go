package app

import (
	"os"
	"runtime"
	"runtime/debug"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"GoNavi-Wails/internal/cloudbackup"
	"GoNavi-Wails/internal/desktop"
	"GoNavi-Wails/internal/logger"
	"GoNavi-Wails/internal/secretstore"
)

const (
	// FrontendIdleStateEvent 由主窗口前端在进入深度空闲或恢复用户交互时发往桌面端，
	// 覆盖“窗口保持可见且获焦但整晚无人操作”的空闲回收盲区。
	FrontendIdleStateEvent = "gonavi:frontend-idle-state"
	// 启动首屏就绪后等待片刻再回收启动峰值堆（dist 校验/解压、绑定注册、SQLite 初始化等）。
	startupMemoryTrimDelay = 4 * time.Second
	// 窗口隐藏/最小化后先等这么久再回收，避免短暂切换窗口就触发 GC 抖动。
	idleMemoryTrimDelay = 30 * time.Second
	// 隐藏期间两次回收之间的最小间隔。
	idleMemoryTrimInterval = 2 * time.Minute
	// 窗口保持可见但长期失焦（例如夜间挂机或锁屏）时，等待该时长后仍回收空闲内存。
	idleUnfocusedTrimDelay = 3 * time.Minute
	// 失焦挂机期间两次回收之间的最小间隔。
	idleUnfocusedTrimInterval = 5 * time.Minute
	// 主窗口可见且获焦、前端已报告深度空闲期间两次回收之间的最小间隔。
	idleFrontendTrimInterval = 5 * time.Minute
	// 检查窗口隐藏/失焦时长的节奏。
	idleMemoryTrimCheckInterval = 15 * time.Second
)

type idleMemoryTrimState struct {
	stopMu         sync.Mutex
	stopCh         chan struct{}
	doneCh         chan struct{}
	startupTimer   *time.Timer
	started        bool
	stopped        bool
	startupOnce    sync.Once
	hidden         atomic.Bool
	hiddenAt       atomic.Int64
	unfocused      atomic.Bool
	unfocusedAt    atomic.Int64
	frontendIdle   atomic.Bool
	frontendIdleAt atomic.Int64
	lastAt         atomic.Int64
}

var (
	startupMemoryTrimFn = func() {
		runtime.GC()
		debug.FreeOSMemory()
		trimPlatformIdleWorkingSet(false)
	}
	idleMemoryTrimFn = func() {
		runtime.GC()
		debug.FreeOSMemory()
		trimPlatformIdleWorkingSet(true)
	}
	setWebViewMemoryTargetLowFn     = desktop.SetWebViewMemoryTargetLow
	flushWebViewIdleMemoryFn        = desktop.FlushWebViewIdleMemory
	isAnyDesktopWindowFocusedFn     = desktop.IsAnyWindowFocused
	isNonMainDesktopWindowFocusedFn = desktop.IsNonMainWindowFocused
	setMainFrontendIdleFn           = desktop.SetMainFrontendIdle
	startupMemoryTrimWait           = startupMemoryTrimDelay
	idleMemoryTrimTickInterval      = idleMemoryTrimCheckInterval
)

// selectOwnedWindowsWebViewDescendantPIDs 返回归属当前 GoNavi 宿主进程树的全部
// msedgewebview2.exe 后代进程（含浏览器主进程、渲染与 GPU 子进程），用于窗口隐藏/最小化
// 期间修剪工作集；绝不触碰其他应用或其他 GoNavi 实例的 WebView2 进程。
func selectOwnedWindowsWebViewDescendantPIDs(nodes []runtimeProcess, selfPID uint32) []uint32 {
	if selfPID <= 4 {
		return nil
	}
	descendants := descendantSet(nodes, selfPID)
	pids := make([]uint32, 0, 8)
	for _, node := range nodes {
		if node.PID <= 4 || node.PID == selfPID || node.ImageName != windowsWebViewImageName {
			continue
		}
		if _, ok := descendants[node.PID]; !ok {
			continue
		}
		pids = append(pids, node.PID)
	}
	return pids
}

// ConfigureDefaultGCPercent 在用户未显式设置 GOGC 环境变量时配置默认 GC 百分比，
// 降低空载与大结果集后的常驻堆膨胀。
func ConfigureDefaultGCPercent(percent int) {
	if strings.TrimSpace(os.Getenv("GOGC")) != "" {
		return
	}
	debug.SetGCPercent(percent)
}

// ScheduleStartupMemoryTrim 在冷启动稳定后一次性归还启动期峰值堆内存给操作系统。
// 同一进程生命周期内只触发一次，避免前端刷新时反复触发 STW GC。
func (a *App) ScheduleStartupMemoryTrim() {
	if a == nil {
		return
	}
	a.idleMemoryTrim.startupOnce.Do(func() {
		delay := startupMemoryTrimWait
		a.idleMemoryTrim.stopMu.Lock()
		if a.idleMemoryTrim.stopped {
			a.idleMemoryTrim.stopMu.Unlock()
			return
		}
		a.idleMemoryTrim.startupTimer = time.AfterFunc(delay, func() {
			a.idleMemoryTrim.stopMu.Lock()
			stopped := a.idleMemoryTrim.stopped
			a.idleMemoryTrim.stopMu.Unlock()
			if stopped || !a.noActiveQueryOrExportTasks() {
				return
			}
			a.idleMemoryTrim.lastAt.Store(time.Now().UnixNano())
			logger.Infof("[startup-trim] 冷启动完成且当前空闲，归还启动峰值堆内存")
			startupMemoryTrimFn()
		})
		a.idleMemoryTrim.stopMu.Unlock()
	})
}

// SetWindowHiddenForMemoryTrim 由桌面入口在窗口隐藏/最小化/恢复时调用。
// 隐藏一段时间且没有查询/导出任务时，周期性把空闲堆归还系统；恢复显示后
// 停止回收。大结果集回收由查询结束钩子单独负责，两者互不替代。
func (a *App) SetWindowHiddenForMemoryTrim(hidden bool) {
	if a == nil {
		return
	}
	if !hidden {
		a.idleMemoryTrim.hidden.Store(false)
		a.idleMemoryTrim.hiddenAt.Store(0)
		a.idleMemoryTrim.frontendIdle.Store(false)
		a.idleMemoryTrim.frontendIdleAt.Store(0)
		setMainFrontendIdleFn(false)
		setWebViewMemoryTargetLowFn(false)
		return
	}
	if !a.idleMemoryTrim.hidden.Swap(true) {
		a.idleMemoryTrim.hiddenAt.Store(time.Now().UnixNano())
	}
	a.ensureIdleMemoryTrimLoop()
}

// SetWindowFocusedForMemoryTrim 由桌面入口在窗口失焦/获焦时调用。
// 覆盖“窗口未最小化但挂在后台一整晚”的场景：失焦超过 idleUnfocusedTrimDelay 且无
// 活跃任务时，同样释放服务端缓存与空闲堆并通知 WebView2 降级内存水位。
func (a *App) SetWindowFocusedForMemoryTrim(focused bool) {
	if a == nil {
		return
	}
	if focused {
		a.idleMemoryTrim.unfocused.Store(false)
		a.idleMemoryTrim.unfocusedAt.Store(0)
		a.idleMemoryTrim.frontendIdle.Store(false)
		a.idleMemoryTrim.frontendIdleAt.Store(0)
		setMainFrontendIdleFn(false)
		setWebViewMemoryTargetLowFn(false)
		return
	}
	if !a.idleMemoryTrim.unfocused.Swap(true) {
		nowNano := time.Now().UnixNano()
		a.idleMemoryTrim.unfocusedAt.Store(nowNano)
		if a.idleMemoryTrim.hidden.Load() {
			a.idleMemoryTrim.hiddenAt.Store(nowNano)
		}
	}
	a.ensureIdleMemoryTrimLoop()
}

// ParseFrontendIdleEventData parses the payload emitted by FrontendIdleStateEvent
// without coupling desktop shells to a single event-bus encoding shape.
func ParseFrontendIdleEventData(data any) (bool, bool) {
	switch value := data.(type) {
	case bool:
		return value, true
	case map[string]any:
		idle, ok := value["idle"].(bool)
		return idle, ok
	case []any:
		if len(value) == 1 {
			return ParseFrontendIdleEventData(value[0])
		}
		return false, false
	default:
		return false, false
	}
}

// SetFrontendIdleForMemoryTrim handles deep-idle and resume notifications from
// the main window frontend without adding a new Wails-bound App method.
// While any detached window holds focus, main-window inactivity never throttles
// backend caches or WebView2 memory targets; user activity immediately restores
// NORMAL mode.
func SetFrontendIdleForMemoryTrim(a *App, idle bool) {
	if a == nil {
		return
	}
	if !idle {
		a.idleMemoryTrim.frontendIdle.Store(false)
		a.idleMemoryTrim.frontendIdleAt.Store(0)
		setMainFrontendIdleFn(false)
		setWebViewMemoryTargetLowFn(false)
		return
	}
	if isNonMainDesktopWindowFocusedFn() {
		a.idleMemoryTrim.frontendIdle.Store(false)
		a.idleMemoryTrim.frontendIdleAt.Store(0)
		setMainFrontendIdleFn(false)
		return
	}
	if !a.idleMemoryTrim.frontendIdle.Swap(true) {
		a.idleMemoryTrim.frontendIdleAt.Store(time.Now().UnixNano())
	}
	setMainFrontendIdleFn(true)
	a.ensureIdleMemoryTrimLoop()
}

func (a *App) ensureIdleMemoryTrimLoop() {
	if a == nil {
		return
	}
	a.idleMemoryTrim.stopMu.Lock()
	if a.idleMemoryTrim.stopped || a.idleMemoryTrim.started {
		a.idleMemoryTrim.stopMu.Unlock()
		return
	}
	stopCh := make(chan struct{})
	doneCh := make(chan struct{})
	a.idleMemoryTrim.stopCh = stopCh
	a.idleMemoryTrim.doneCh = doneCh
	a.idleMemoryTrim.started = true
	tickInterval := idleMemoryTrimTickInterval
	a.idleMemoryTrim.stopMu.Unlock()
	go func() {
		defer close(doneCh)
		a.idleMemoryTrimLoop(stopCh, tickInterval)
	}()
}

// StopIdleMemoryTrim terminates the background idle-trim ticker goroutine on shutdown.
func (a *App) StopIdleMemoryTrim() {
	if a == nil {
		return
	}
	a.idleMemoryTrim.frontendIdle.Store(false)
	a.idleMemoryTrim.frontendIdleAt.Store(0)
	setMainFrontendIdleFn(false)
	a.idleMemoryTrim.stopMu.Lock()
	if !a.idleMemoryTrim.stopped {
		a.idleMemoryTrim.stopped = true
		if a.idleMemoryTrim.startupTimer != nil {
			a.idleMemoryTrim.startupTimer.Stop()
			a.idleMemoryTrim.startupTimer = nil
		}
		if a.idleMemoryTrim.stopCh != nil {
			close(a.idleMemoryTrim.stopCh)
		}
	}
	doneCh := a.idleMemoryTrim.doneCh
	a.idleMemoryTrim.stopMu.Unlock()
	if doneCh != nil {
		<-doneCh
	}
}

func (a *App) reclaimIdleRuntimeCaches(now time.Time) {
	if a == nil {
		return
	}
	if a.resultDiffManager != nil {
		a.resultDiffManager.PruneExpired(now)
	}
	a.pruneExpiredMetadataCache(now)
	a.evictIdleCachedDatabases(now)
	a.sqlAuditMu.RLock()
	auditStore := a.sqlAuditStore
	a.sqlAuditMu.RUnlock()
	if auditStore != nil {
		auditStore.ShrinkMemory()
	}
	a.clearCloudBackupRuntimeCaches()
	cloudbackup.ClearDerivedKeyCache()
	closeSharedDirectCloudBackupTransport()
	invalidateSavedConnectionSnapshotCache(a.configDir)
	pruneExpiredSavedConnectionSnapshotCache(now)
	secretstore.ClearCache(a.secretStore)
}

func (a *App) idleMemoryTrimLoop(stopCh <-chan struct{}, tickInterval time.Duration) {
	if tickInterval <= 0 {
		tickInterval = idleMemoryTrimCheckInterval
	}
	ticker := time.NewTicker(tickInterval)
	defer ticker.Stop()
	for {
		select {
		case <-stopCh:
			return
		case <-ticker.C:
		}
		now := time.Now()
		if !a.shouldTrimIdleMemory(now) {
			continue
		}
		a.idleMemoryTrim.lastAt.Store(now.UnixNano())
		a.reclaimIdleRuntimeCaches(now)
		if !a.isIdleMemoryTrimActive() {
			continue
		}
		flushWebViewIdleMemoryFn()
		setWebViewMemoryTargetLowFn(true)
		if a.idleMemoryTrim.hidden.Load() {
			logger.Infof("[idle-trim] 窗口已隐藏且无运行任务，回收空闲堆内存并降低 WebView2 内存目标")
		} else if a.idleMemoryTrim.unfocused.Load() {
			logger.Infof("[idle-trim] 窗口长时间失焦且无运行任务，回收空闲堆内存并降低 WebView2 内存目标")
		} else {
			logger.Infof("[idle-trim] 前端长时间无交互且无运行任务，回收空闲堆内存并降低 WebView2 内存目标")
		}
		idleMemoryTrimFn()
	}
}

func (a *App) isIdleMemoryTrimActive() bool {
	if a == nil {
		return false
	}
	if a.idleMemoryTrim.hidden.Load() {
		return !isAnyDesktopWindowFocusedFn()
	}
	if a.idleMemoryTrim.unfocused.Load() && !isAnyDesktopWindowFocusedFn() {
		return true
	}
	return a.idleMemoryTrim.frontendIdle.Load() && !isNonMainDesktopWindowFocusedFn()
}

func (a *App) shouldTrimIdleMemory(now time.Time) bool {
	if a == nil {
		return false
	}
	if a.idleMemoryTrim.hidden.Load() {
		if isAnyDesktopWindowFocusedFn() {
			return false
		}
		hiddenAt := a.idleMemoryTrim.hiddenAt.Load()
		if hiddenAt <= 0 || now.Sub(time.Unix(0, hiddenAt)) < idleMemoryTrimDelay {
			return false
		}
		lastAt := a.idleMemoryTrim.lastAt.Load()
		if lastAt > 0 && now.Sub(time.Unix(0, lastAt)) < idleMemoryTrimInterval {
			return false
		}
		return a.noActiveQueryOrExportTasks()
	}
	if a.idleMemoryTrim.unfocused.Load() && !isAnyDesktopWindowFocusedFn() {
		unfocusedAt := a.idleMemoryTrim.unfocusedAt.Load()
		lastAt := a.idleMemoryTrim.lastAt.Load()
		if unfocusedAt > 0 && now.Sub(time.Unix(0, unfocusedAt)) >= idleUnfocusedTrimDelay &&
			(lastAt <= 0 || now.Sub(time.Unix(0, lastAt)) >= idleUnfocusedTrimInterval) {
			return a.noActiveQueryOrExportTasks()
		}
	}
	if a.idleMemoryTrim.frontendIdle.Load() {
		if isNonMainDesktopWindowFocusedFn() {
			return false
		}
		lastAt := a.idleMemoryTrim.lastAt.Load()
		if lastAt > 0 && now.Sub(time.Unix(0, lastAt)) < idleFrontendTrimInterval {
			return false
		}
		return a.noActiveQueryOrExportTasks()
	}
	return false
}

// noActiveQueryOrExportTasks 表示当前没有在跑的查询、导入、导出、驱动下载或批量健康检查。
// 窗口隐藏期间后台任务仍可能运行，此时不能插入 GC 停顿或回收缓存连接。
func (a *App) noActiveQueryOrExportTasks() bool {
	a.queryMu.RLock()
	queries := len(a.runningQueries)
	a.queryMu.RUnlock()
	if queries > 0 {
		return false
	}
	a.exportTaskMu.Lock()
	exports := len(a.exportTasks)
	a.exportTaskMu.Unlock()
	if exports > 0 {
		return false
	}
	a.importTaskMu.Lock()
	imports := len(a.importTasks)
	a.importTaskMu.Unlock()
	if imports > 0 {
		return false
	}
	a.driverDownloadTaskMu.RLock()
	downloads := len(a.driverDownloadActiveTaskIDByType)
	a.driverDownloadTaskMu.RUnlock()
	if downloads > 0 {
		return false
	}
	a.connectionHealthRunsMu.Lock()
	healthRuns := a.activeConnectionHealthRunsLocked()
	a.connectionHealthRunsMu.Unlock()
	return healthRuns == 0
}
