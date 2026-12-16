package app

import (
	"sync"
	"time"

	"GoNavi-Wails/internal/logger"
)

const (
	// shutdownResourceCloseTimeout bounds best-effort network/driver close calls
	// during application exit so half-open TCP/SSH connections cannot stall the
	// desktop UI thread or leave a zombie process holding SingleInstance.
	shutdownResourceCloseTimeout = 2 * time.Second
	// shutdownWaitGroupTimeout bounds background WaitGroup drains during exit.
	shutdownWaitGroupTimeout = 2 * time.Second
	// dataSyncJobOperationsDrainTimeout bounds waiting for in-flight sync schedule
	// operations (such as Windows schtasks calls) during exit.
	dataSyncJobOperationsDrainTimeout = 3 * time.Second
)

type boundedShutdownStep struct {
	name string
	fn   func()
}

func waitGroupWithTimeout(wg *sync.WaitGroup, timeout time.Duration) bool {
	if wg == nil {
		return true
	}
	done := make(chan struct{})
	go func() {
		wg.Wait()
		close(done)
	}()
	if timeout <= 0 {
		<-done
		return true
	}
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	select {
	case <-done:
		return true
	case <-timer.C:
		return false
	}
}

// runBoundedShutdownSteps executes independent shutdown cleanup steps in
// parallel and returns the names of any steps still running after timeout.
func runBoundedShutdownSteps(timeout time.Duration, steps ...boundedShutdownStep) []string {
	if len(steps) == 0 {
		return nil
	}
	var (
		mu       sync.Mutex
		finished = make([]bool, len(steps))
		wg       sync.WaitGroup
	)
	for idx, step := range steps {
		if step.fn == nil {
			finished[idx] = true
			continue
		}
		wg.Add(1)
		go func(i int, s boundedShutdownStep) {
			defer wg.Done()
			defer func() {
				if recovered := recover(); recovered != nil {
					logger.Warnf("应用关闭清理步骤发生异常：step=%s panic=%v", s.name, recovered)
				}
				mu.Lock()
				finished[i] = true
				mu.Unlock()
			}()
			s.fn()
		}(idx, step)
	}
	if waitGroupWithTimeout(&wg, timeout) {
		return nil
	}
	mu.Lock()
	defer mu.Unlock()
	pending := make([]string, 0, len(steps))
	for idx, step := range steps {
		if !finished[idx] {
			pending = append(pending, step.name)
		}
	}
	return pending
}

// closeCachedDatabasesWithTimeout closes cached database instances in parallel
// so a single dead TCP/SSH socket cannot block shutdown indefinitely.
func closeCachedDatabasesWithTimeout(targets []cachedDatabaseCloseTarget, timeout time.Duration) []string {
	if len(targets) == 0 {
		return nil
	}
	steps := make([]boundedShutdownStep, 0, len(targets))
	for _, target := range targets {
		if target.inst == nil {
			continue
		}
		current := target
		label := shortCacheKey(current.key)
		steps = append(steps, boundedShutdownStep{
			name: label,
			fn: func() {
				if err := current.inst.Close(); err != nil {
					logger.Error(err, "关闭数据库连接失败：缓存Key=%s", label)
				}
			},
		})
	}
	return runBoundedShutdownSteps(timeout, steps...)
}
