//go:build windows

package app

import (
	"os"
	"syscall"

	"golang.org/x/sys/windows"
)

var (
	kernel32MemoryDLL          = windows.NewLazySystemDLL("kernel32.dll")
	setProcessWorkingSetSizeFn = kernel32MemoryDLL.NewProc("SetProcessWorkingSetSize")
)

const windowsTrimWorkingSetSentinel = ^uintptr(0)

// trimPlatformIdleWorkingSet 在 Windows 下于 Go 归还堆后通知内存管理器修剪进程工作集。
// includeWebViewChildren 为 true（窗口隐藏/最小化且无后台任务）时，一并修剪归属本宿主的
// msedgewebview2.exe 子进程工作集；前台启动收敛阶段仅修剪 GoNavi 自身，避免影响前台渲染。
func trimPlatformIdleWorkingSet(includeWebViewChildren bool) {
	_ = trimWindowsProcessWorkingSet(windows.CurrentProcess())
	if !includeWebViewChildren {
		return
	}
	nodes, err := listWindowsProcessTree()
	if err != nil {
		return
	}
	for _, pid := range selectOwnedWindowsWebViewDescendantPIDs(nodes, uint32(os.Getpid())) {
		handle, openErr := windows.OpenProcess(windows.PROCESS_SET_QUOTA, false, pid)
		if openErr != nil {
			continue
		}
		_ = trimWindowsProcessWorkingSet(handle)
		_ = windows.CloseHandle(handle)
	}
}

func trimWindowsProcessWorkingSet(handle windows.Handle) error {
	if handle == 0 {
		return nil
	}
	if err := setProcessWorkingSetSizeFn.Find(); err != nil {
		return err
	}
	r1, _, callErr := setProcessWorkingSetSizeFn.Call(
		uintptr(handle),
		windowsTrimWorkingSetSentinel,
		windowsTrimWorkingSetSentinel,
	)
	if r1 == 0 {
		if callErr != nil && callErr != syscall.Errno(0) {
			return callErr
		}
		return syscall.EPERM
	}
	return nil
}
