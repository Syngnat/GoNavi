package app

import (
	"os"
	"runtime"
	"runtime/debug"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"GoNavi-Wails/internal/logger"
)

const (
	// 启动首屏就绪后等待片刻再回收启动峰值堆（dist 校验/解压、绑定注册、SQLite 初始化等）。
	startupMemoryTrimDelay = 4 * time.Second
	// 窗口隐藏/最小化后先等这么久再回收，避免短暂切换窗口就触发 GC 抖动。
	idleMemoryTrimDelay = 30 * time.Second
	// 隐藏期间两次回收之间的最小间隔。
	idleMemoryTrimInterval = 2 * time.Minute
	// 检查窗口隐藏时长的节奏。
	idleMemoryTrimCheckInterval = 15 * time.Second
)

type idleMemoryTrimState struct {
	once        sync.Once
	startupOnce sync.Once
	hidden      atomic.Bool
	hiddenAt    atomic.Int64
	lastAt      atomic.Int64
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
	startupMemoryTrimWait = startupMemoryTrimDelay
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
		time.AfterFunc(delay, func() {
			if !a.noActiveQueryOrExportTasks() {
				return
			}
			a.idleMemoryTrim.lastAt.Store(time.Now().UnixNano())
			logger.Infof("[startup-trim] 冷启动完成且当前空闲，归还启动峰值堆内存")
			startupMemoryTrimFn()
		})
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
		return
	}
	if !a.idleMemoryTrim.hidden.Swap(true) {
		a.idleMemoryTrim.hiddenAt.Store(time.Now().UnixNano())
	}
	a.idleMemoryTrim.once.Do(func() { go a.idleMemoryTrimLoop() })
}

func (a *App) idleMemoryTrimLoop() {
	ticker := time.NewTicker(idleMemoryTrimCheckInterval)
	defer ticker.Stop()
	for range ticker.C {
		if !a.shouldTrimIdleMemory(time.Now()) {
			continue
		}
		a.idleMemoryTrim.lastAt.Store(time.Now().UnixNano())
		logger.Infof("[idle-trim] 窗口已隐藏且无运行任务，回收空闲堆内存")
		idleMemoryTrimFn()
	}
}

func (a *App) shouldTrimIdleMemory(now time.Time) bool {
	if a == nil || !a.idleMemoryTrim.hidden.Load() {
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

// noActiveQueryOrExportTasks 表示当前没有在跑的查询、导入或导出。窗口隐藏
// 期间后台任务仍可能运行，此时不能插入 GC 停顿。
func (a *App) noActiveQueryOrExportTasks() bool {
	a.queryMu.RLock()
	queries := len(a.runningQueries)
	a.queryMu.RUnlock()
	a.exportTaskMu.Lock()
	exports := len(a.exportTasks)
	a.exportTaskMu.Unlock()
	return queries == 0 && exports == 0
}
