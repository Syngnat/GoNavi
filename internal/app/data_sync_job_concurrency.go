package app

import (
	"context"
	"strings"
	"sync"
	"time"
)

const dataSyncConcurrencyDegradeBackoff = 250 * time.Millisecond

// dataSyncConcurrencyPressureHook 尝试在并发压力错误后降低表并发。
// 返回 true 表示并发上限已下调，调用方应继续重试当前映射。
type dataSyncConcurrencyPressureHook func(error) bool

// dataSyncConcurrencyController 是表级自适应并发闸门。
// 活跃 worker 数不超过 limit；成功完成后按 1.5 倍试探上升，压力错误时减半回退。
type dataSyncConcurrencyController struct {
	mu             sync.Mutex
	limit          int
	maxLimit       int
	active         int
	successStreak  int
	nextIncreaseAt int
	notify         chan struct{}
}

func newDataSyncConcurrencyController(initialLimit, maxLimit int) *dataSyncConcurrencyController {
	if maxLimit < 1 {
		maxLimit = 1
	}
	if initialLimit < 1 {
		initialLimit = 1
	}
	if initialLimit > maxLimit {
		initialLimit = maxLimit
	}
	return &dataSyncConcurrencyController{
		limit:          initialLimit,
		maxLimit:       maxLimit,
		nextIncreaseAt: initialLimit,
		notify:         make(chan struct{}),
	}
}

func (c *dataSyncConcurrencyController) acquire(ctx context.Context) bool {
	for {
		c.mu.Lock()
		if c.active < c.limit {
			c.active++
			c.mu.Unlock()
			return true
		}
		notify := c.notify
		c.mu.Unlock()
		select {
		case <-ctx.Done():
			return false
		case <-notify:
		}
	}
}

func (c *dataSyncConcurrencyController) release() {
	c.mu.Lock()
	if c.active > 0 {
		c.active--
	}
	c.wakeLocked()
	c.mu.Unlock()
}

func (c *dataSyncConcurrencyController) degrade() (int, int, bool) {
	c.mu.Lock()
	previous := c.limit
	if previous <= 1 {
		c.mu.Unlock()
		return previous, previous, false
	}
	next := previous / 2
	if next < 1 {
		next = 1
	}
	c.limit = next
	c.successStreak = 0
	c.nextIncreaseAt = next * 2
	if c.nextIncreaseAt < next+1 {
		c.nextIncreaseAt = next + 1
	}
	if c.nextIncreaseAt > c.maxLimit {
		c.nextIncreaseAt = c.maxLimit
	}
	c.wakeLocked()
	c.mu.Unlock()
	return previous, next, true
}

// recordSuccess records one completed mapping while a job has headroom and
// returns the new limit when a scale-up occurs.
func (c *dataSyncConcurrencyController) recordSuccess() (int, int, bool) {
	c.mu.Lock()
	if c.limit >= c.maxLimit {
		limit := c.limit
		c.mu.Unlock()
		return limit, limit, false
	}
	c.successStreak++
	if c.successStreak < c.nextIncreaseAt {
		limit := c.limit
		c.mu.Unlock()
		return limit, limit, false
	}
	previous := c.limit
	step := previous / 2
	if step < 1 {
		step = 1
	}
	next := previous + step
	if next > c.maxLimit {
		next = c.maxLimit
	}
	c.limit = next
	c.successStreak = 0
	c.nextIncreaseAt = next
	if c.nextIncreaseAt < 2 {
		c.nextIncreaseAt = 2
	}
	c.wakeLocked()
	c.mu.Unlock()
	return previous, next, true
}

func (c *dataSyncConcurrencyController) wakeLocked() {
	close(c.notify)
	c.notify = make(chan struct{})
}

func (c *dataSyncConcurrencyController) currentLimit() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.limit
}

var dataSyncConcurrencyPressurePatterns = []string{
	"too many connections",
	"max_connections",
	"max connections",
	"too many clients",
	"too many sessions",
	"connection limit",
	"max_user_connections",
	"remaining connection slots",
	"too many open connections",
	"pool timeout",
	"cannot acquire connection",
	"timeout",
	"timed out",
	"deadline exceeded",
	"deadlock",
	"lock wait timeout",
	"lock timeout",
	"lock request time out",
	"database is locked",
	"database table is locked",
	"database schema is locked",
	"database is busy",
	"resource busy",
	"sqlite_busy",
	"serialization failure",
	"could not serialize",
	"could not obtain lock",
	"lock not available",
	"try restarting transaction",
	"ora-00018",
	"ora-00020",
	"ora-00054",
	"ora-00060",
	"ora-12516",
	"ora-12519",
	"error 1040",
	"error 1203",
	"error 1205",
	"error 1213",
	"error 1226",
	"sqlstate 53300",
	"sqlstate 40001",
	"sqlstate 40p01",
	"sqlstate 55p03",
	"sqlstate 57014",
	"连接数",
	"连接池",
	"最大连接",
	"死锁",
	"锁等待超时",
	"锁超时",
	"资源忙",
	"超时",
}

// isDataSyncConcurrencyPressureError 判断错误是否可能由并发过高或锁竞争引发。
// 只用于触发降并发重试；最终仍受现有重试次数、写结果未知和永久错误保护约束。
func isDataSyncConcurrencyPressureError(err error) bool {
	if err == nil {
		return false
	}
	message := strings.ToLower(err.Error())
	for _, pattern := range dataSyncConcurrencyPressurePatterns {
		if strings.Contains(message, pattern) {
			return true
		}
	}
	return false
}
