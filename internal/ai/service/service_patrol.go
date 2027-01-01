package aiservice

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"GoNavi-Wails/internal/ai"
	"GoNavi-Wails/internal/ai/runharness"

	"github.com/google/uuid"
)

const (
	healthPatrolSettingsFileName = "health_patrol_settings.json"
	healthPatrolReportsFileName  = "health_patrol_reports.json"
	maxPersistedPatrolReports    = 30
)

var healthPatrolStoreMu sync.RWMutex

// HealthPatrolSettings configures background and manual database health inspections.
type HealthPatrolSettings struct {
	Enabled                bool     `json:"enabled"`
	IntervalMinutes        int      `json:"intervalMinutes"`
	ConnectionIDs          []string `json:"connectionIds,omitempty"`
	SlowSessionThresholdMs int64    `json:"slowSessionThresholdMs"`
}

// HealthPatrolFinding describes one health or lock anomaly observed during inspection.
type HealthPatrolFinding struct {
	Severity string `json:"severity"`
	Category string `json:"category"`
	Title    string `json:"title"`
	Detail   string `json:"detail"`
}

// HealthPatrolReport records a point-in-time read-only health check for one database connection.
type HealthPatrolReport struct {
	ID             string                `json:"id"`
	Timestamp      int64                 `json:"timestamp"`
	ConnectionID   string                `json:"connectionId"`
	ConnectionName string                `json:"connectionName"`
	Dialect        string                `json:"dialect,omitempty"`
	Status         string                `json:"status"`
	ActiveSessions int                   `json:"activeSessions"`
	SlowSessions   int                   `json:"slowSessions"`
	ActiveBlockers int                   `json:"activeBlockers"`
	TableCount     int                   `json:"tableCount"`
	Findings       []HealthPatrolFinding `json:"findings"`
	Summary        string                `json:"summary"`
}

func normalizeHealthPatrolSettings(in HealthPatrolSettings) HealthPatrolSettings {
	interval := in.IntervalMinutes
	if interval < 15 {
		interval = 60
	}
	if interval > 1440 {
		interval = 1440
	}
	slowMs := in.SlowSessionThresholdMs
	if slowMs <= 0 {
		slowMs = 3000
	}
	var ids []string
	seen := make(map[string]struct{})
	for _, raw := range in.ConnectionIDs {
		if trimmed := strings.TrimSpace(raw); trimmed != "" {
			if _, ok := seen[trimmed]; !ok {
				seen[trimmed] = struct{}{}
				ids = append(ids, trimmed)
			}
		}
	}
	return HealthPatrolSettings{
		Enabled:                in.Enabled,
		IntervalMinutes:        interval,
		ConnectionIDs:          ids,
		SlowSessionThresholdMs: slowMs,
	}
}

func (s *Service) healthPatrolPath(fileName string) string {
	dir := strings.TrimSpace(s.getConfigDir())
	if dir == "" {
		dir = resolveConfigDir()
	}
	return filepath.Join(dir, fileName)
}

// AIGetHealthPatrolSettings returns persisted scheduled health patrol settings.
func (s *Service) AIGetHealthPatrolSettings() HealthPatrolSettings {
	if s == nil {
		return normalizeHealthPatrolSettings(HealthPatrolSettings{})
	}
	healthPatrolStoreMu.RLock()
	data, err := os.ReadFile(s.healthPatrolPath(healthPatrolSettingsFileName))
	healthPatrolStoreMu.RUnlock()
	if err != nil {
		return normalizeHealthPatrolSettings(HealthPatrolSettings{})
	}
	var loaded HealthPatrolSettings
	if json.Unmarshal(data, &loaded) != nil {
		return normalizeHealthPatrolSettings(HealthPatrolSettings{})
	}
	return normalizeHealthPatrolSettings(loaded)
}

// AISaveHealthPatrolSettings saves patrol schedule settings and updates the live timer loop.
func (s *Service) AISaveHealthPatrolSettings(settings HealthPatrolSettings) (HealthPatrolSettings, error) {
	if s == nil {
		return HealthPatrolSettings{}, errors.New("AI Service is nil")
	}
	norm := normalizeHealthPatrolSettings(settings)
	encoded, err := json.MarshalIndent(norm, "", "  ")
	if err != nil {
		return HealthPatrolSettings{}, err
	}
	path := s.healthPatrolPath(healthPatrolSettingsFileName)
	healthPatrolStoreMu.Lock()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		healthPatrolStoreMu.Unlock()
		return HealthPatrolSettings{}, err
	}
	tmpPath := path + ".tmp"
	if err := os.WriteFile(tmpPath, encoded, 0o600); err != nil {
		healthPatrolStoreMu.Unlock()
		return HealthPatrolSettings{}, err
	}
	if err := os.Rename(tmpPath, path); err != nil {
		_ = os.Remove(tmpPath)
		healthPatrolStoreMu.Unlock()
		return HealthPatrolSettings{}, err
	}
	healthPatrolStoreMu.Unlock()

	if lifecycleCtx, ctxErr := s.agentRunLifecycleContext(); ctxErr == nil {
		s.syncHealthPatrolWatcher(lifecycleCtx, norm)
	}
	return norm, nil
}

// AIGetHealthPatrolReports returns recent persisted patrol reports (optionally filtered by connectionID).
func (s *Service) AIGetHealthPatrolReports(connectionID string) []HealthPatrolReport {
	if s == nil {
		return []HealthPatrolReport{}
	}
	healthPatrolStoreMu.RLock()
	data, err := os.ReadFile(s.healthPatrolPath(healthPatrolReportsFileName))
	healthPatrolStoreMu.RUnlock()
	if err != nil {
		return []HealthPatrolReport{}
	}
	var items []HealthPatrolReport
	if json.Unmarshal(data, &items) != nil {
		return []HealthPatrolReport{}
	}
	filterID := strings.TrimSpace(connectionID)
	if filterID == "" {
		return items
	}
	filtered := make([]HealthPatrolReport, 0, len(items))
	for _, rep := range items {
		if rep.ConnectionID == filterID {
			filtered = append(filtered, rep)
		}
	}
	return filtered
}

// AIRunDatabaseHealthPatrol executes an immediate read-only health patrol across
// the requested connection (or configured patrol connections) and persists reports.
func (s *Service) AIRunDatabaseHealthPatrol(connectionID string) ([]HealthPatrolReport, error) {
	if s == nil {
		return nil, errors.New("AI Service is nil")
	}
	return s.runDatabaseHealthPatrolWithContext(s.agentLifecycleContext(), connectionID)
}

func (s *Service) runDatabaseHealthPatrolWithContext(parentCtx context.Context, connectionID string) ([]HealthPatrolReport, error) {
	if s == nil {
		return nil, errors.New("AI Service is nil")
	}
	if parentCtx == nil {
		parentCtx = s.agentLifecycleContext()
	}
	ctx, cancel := context.WithTimeout(withInternalToolLocalityOverride(parentCtx, true), 30*time.Second)
	defer cancel()

	cfg := s.AIGetHealthPatrolSettings()
	targets, err := s.resolvePatrolTargetConnections(ctx, strings.TrimSpace(connectionID), cfg.ConnectionIDs)
	if err != nil {
		return nil, err
	}
	reports := make([]HealthPatrolReport, 0, len(targets))
	for _, target := range targets {
		if ctx.Err() != nil {
			return reports, ctx.Err()
		}
		reports = append(reports, s.patrolOneConnection(ctx, target, cfg.SlowSessionThresholdMs))
	}
	s.appendHealthPatrolReports(reports)
	return reports, nil
}

type patrolConnMeta struct {
	ID              string `json:"id"`
	Name            string `json:"name"`
	Type            string `json:"type"`
	EnvironmentType string `json:"environmentType,omitempty"`
}

func (s *Service) resolvePatrolTargetConnections(
	ctx context.Context,
	explicitID string,
	configuredIDs []string,
) ([]patrolConnMeta, error) {
	var all struct {
		Connections []patrolConnMeta `json:"connections"`
	}
	if err := s.callCatalogReadOnlyJSON(ctx, "get_connections", map[string]any{}, &all); err != nil {
		if explicitID != "" {
			return []patrolConnMeta{{ID: explicitID, Name: explicitID}}, nil
		}
		return nil, err
	}
	allowSet := make(map[string]struct{})
	if explicitID != "" {
		allowSet[explicitID] = struct{}{}
	} else {
		for _, id := range configuredIDs {
			allowSet[id] = struct{}{}
		}
	}
	var out []patrolConnMeta
	for _, item := range all.Connections {
		if len(allowSet) > 0 {
			if _, ok := allowSet[item.ID]; !ok {
				continue
			}
		}
		out = append(out, item)
		if len(out) >= 10 {
			break
		}
	}
	if len(out) == 0 && explicitID != "" {
		out = append(out, patrolConnMeta{ID: explicitID, Name: explicitID})
	}
	return out, nil
}

func (s *Service) patrolOneConnection(ctx context.Context, meta patrolConnMeta, slowThresholdMs int64) HealthPatrolReport {
	rep := HealthPatrolReport{
		ID:             "patrol-" + uuid.NewString(),
		Timestamp:      time.Now().UnixMilli(),
		ConnectionID:   meta.ID,
		ConnectionName: meta.Name,
		Dialect:        meta.Type,
		Status:         "healthy",
		Findings:       make([]HealthPatrolFinding, 0, 3),
	}
	fence := s.AIResolveConnectionFence(meta.ID, meta.EnvironmentType)
	if fence.Mode == ai.FenceModeDisabled {
		rep.Status = "skipped"
		rep.Summary = "连接已开启 AI 隐私围栏禁用模式，已跳过巡检"
		return rep
	}

	var tablesOut struct {
		Tables []string `json:"tables"`
	}
	tablesErr := s.callCatalogReadOnlyJSON(ctx, "get_tables", map[string]any{"connectionId": meta.ID}, &tablesOut)
	if tablesErr == nil {
		rep.TableCount = len(tablesOut.Tables)
	} else {
		rep.Status = "warning"
		rep.Findings = append(rep.Findings, HealthPatrolFinding{
			Severity: "warning",
			Category: "metadata_probe_failed",
			Title:    "读取表清单失败",
			Detail:   tablesErr.Error(),
		})
	}

	if fence.Mode != ai.FenceModeSchemaOnly {
		var sessOut struct {
			ActiveSessions int      `json:"activeSessions"`
			SlowSessions   int      `json:"slowSessions"`
			RootBlockers   []string `json:"rootBlockers"`
		}
		sessErr := s.callCatalogReadOnlyJSON(ctx, "inspect_sessions", map[string]any{
			"connectionId":  meta.ID,
			"minDurationMs": slowThresholdMs,
		}, &sessOut)
		if sessErr == nil {
			rep.ActiveSessions = sessOut.ActiveSessions
			rep.SlowSessions = sessOut.SlowSessions
			rep.ActiveBlockers = len(sessOut.RootBlockers)
		} else if tablesErr != nil {
			rep.Findings = append(rep.Findings, HealthPatrolFinding{
				Severity: "warning",
				Category: "session_probe_failed",
				Title:    "读取实时会话指标失败",
				Detail:   sessErr.Error(),
			})
		}
	}

	if rep.ActiveBlockers > 0 {
		rep.Status = "critical"
		rep.Findings = append(rep.Findings, HealthPatrolFinding{
			Severity: "critical",
			Category: "lock_blocking",
			Title:    fmt.Sprintf("检出 %d 个活跃锁阻塞根源会话", rep.ActiveBlockers),
			Detail:   "存在会话持有锁并阻塞下游事务，建议立即打开会话工作台或调用 diagnose_lock_root 审阅取消预案。",
		})
	}
	if rep.SlowSessions > 0 {
		if rep.Status == "healthy" {
			rep.Status = "warning"
		}
		rep.Findings = append(rep.Findings, HealthPatrolFinding{
			Severity: "warning",
			Category: "slow_sessions",
			Title:    fmt.Sprintf("检出 %d 个慢查询活跃会话 (>= %dms)", rep.SlowSessions, slowThresholdMs),
			Detail:   "建议结合 explain_sql 检查是否发生全表扫描或缺少覆盖索引。",
		})
	}
	if len(rep.Findings) == 0 {
		rep.Findings = append(rep.Findings, HealthPatrolFinding{
			Severity: "info",
			Category: "baseline_ok",
			Title:    "未检出慢会话或锁等待异常",
			Detail:   fmt.Sprintf("表数量 %d，活跃会话 %d，运行指标平稳。", rep.TableCount, rep.ActiveSessions),
		})
	}
	rep.Summary = fmt.Sprintf("[%s] 状态=%s · 表=%d · 活跃会话=%d · 慢会话=%d · 根阻塞=%d",
		meta.Name, strings.ToUpper(rep.Status), rep.TableCount, rep.ActiveSessions, rep.SlowSessions, rep.ActiveBlockers)
	return rep
}

func (s *Service) callCatalogReadOnlyJSON(ctx context.Context, toolName string, args map[string]any, target any) error {
	s.agentMu.RLock()
	catalog := s.agentToolCatalog
	s.agentMu.RUnlock()
	if catalog == nil {
		return errors.New("agent tool catalog unavailable")
	}
	_, exec, err := catalog.Resolve(ctx, toolName)
	if err != nil {
		return err
	}
	rawArgs, _ := json.Marshal(args)
	res, err := exec.Execute(ctx, runharness.ToolExecutionRequest{
		ToolName:  toolName,
		Effect:    runharness.ToolEffectReadOnly,
		Arguments: rawArgs,
	})
	if err != nil {
		return err
	}
	if res.Status != "completed" {
		return fmt.Errorf("tool %s status=%s", toolName, res.Status)
	}
	encoded, err := json.Marshal(res.Value)
	if err != nil {
		return err
	}
	return json.Unmarshal(encoded, target)
}

func (s *Service) appendHealthPatrolReports(added []HealthPatrolReport) {
	if len(added) == 0 {
		return
	}
	path := s.healthPatrolPath(healthPatrolReportsFileName)
	healthPatrolStoreMu.Lock()
	defer healthPatrolStoreMu.Unlock()

	var existing []HealthPatrolReport
	if data, err := os.ReadFile(path); err == nil {
		_ = json.Unmarshal(data, &existing)
	}
	combined := append(append([]HealthPatrolReport(nil), added...), existing...)
	if len(combined) > maxPersistedPatrolReports {
		combined = combined[:maxPersistedPatrolReports]
	}
	encoded, err := json.MarshalIndent(combined, "", "  ")
	if err != nil {
		return
	}
	_ = os.MkdirAll(filepath.Dir(path), 0o700)
	tmpPath := path + ".tmp"
	if os.WriteFile(tmpPath, encoded, 0o600) == nil {
		if os.Rename(tmpPath, path) != nil {
			_ = os.Remove(tmpPath)
		}
	}
}

func (s *Service) resetHealthPatrolLifecycle() {
	if s == nil {
		return
	}
	s.healthPatrolMu.Lock()
	s.healthPatrolStopped = false
	s.healthPatrolMu.Unlock()
}

func (s *Service) syncHealthPatrolWatcher(rootCtx context.Context, cfg HealthPatrolSettings) {
	if s == nil {
		return
	}
	s.healthPatrolMu.Lock()
	s.healthPatrolGen++
	myGen := s.healthPatrolGen
	prevCancel := s.healthPatrolCancel
	prevDone := s.healthPatrolDone
	s.healthPatrolCancel = nil
	s.healthPatrolDone = nil
	stopped := s.healthPatrolStopped
	s.healthPatrolMu.Unlock()

	if prevCancel != nil {
		prevCancel()
	}
	if prevDone != nil {
		<-prevDone
	}
	if stopped || !cfg.Enabled || rootCtx == nil {
		return
	}

	interval := time.Duration(cfg.IntervalMinutes) * time.Minute
	s.healthPatrolMu.Lock()
	if s.healthPatrolStopped || s.healthPatrolGen != myGen {
		s.healthPatrolMu.Unlock()
		return
	}
	watchCtx, cancel := context.WithCancel(rootCtx)
	done := make(chan struct{})
	s.healthPatrolCancel = cancel
	s.healthPatrolDone = done
	s.healthPatrolMu.Unlock()

	go func() {
		defer close(done)
		timer := time.NewTimer(interval)
		defer timer.Stop()
		for {
			select {
			case <-watchCtx.Done():
				return
			case <-timer.C:
				_, _ = s.runDatabaseHealthPatrolWithContext(watchCtx, "")
				timer.Reset(interval)
			}
		}
	}()
}

func (s *Service) stopHealthPatrolWatcher() {
	s.stopHealthPatrolWatcherWithFlag(false)
}

func (s *Service) stopHealthPatrolWatcherForShutdown() {
	s.stopHealthPatrolWatcherWithFlag(true)
}

func (s *Service) stopHealthPatrolWatcherWithFlag(markStopped bool) {
	if s == nil {
		return
	}
	s.healthPatrolMu.Lock()
	if markStopped {
		s.healthPatrolStopped = true
	}
	s.healthPatrolGen++
	cancel := s.healthPatrolCancel
	done := s.healthPatrolDone
	s.healthPatrolCancel = nil
	s.healthPatrolDone = nil
	s.healthPatrolMu.Unlock()

	if cancel != nil {
		cancel()
	}
	if done != nil {
		<-done
	}
}
