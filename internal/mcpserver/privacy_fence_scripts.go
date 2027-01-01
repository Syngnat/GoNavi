package mcpserver

import (
	"context"
	"fmt"
	"strings"

	"GoNavi-Wails/internal/ai"
	appcore "GoNavi-Wails/internal/app"
	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/scriptlib"
)

func (b *privacyFenceBackend) recordPermittedScriptRun(runID string, forceValueMasking bool) {
	trimmed := strings.TrimSpace(runID)
	if trimmed == "" {
		return
	}
	b.scriptRunMu.Lock()
	if b.allowedScriptRuns == nil {
		b.allowedScriptRuns = make(map[string]bool)
	}
	b.allowedScriptRuns[trimmed] = forceValueMasking
	b.scriptRunMu.Unlock()
}

func (b *privacyFenceBackend) lookupPermittedScriptRun(runID string) (forceValueMasking bool, allowed bool) {
	trimmed := strings.TrimSpace(runID)
	if trimmed == "" {
		return false, false
	}
	b.scriptRunMu.RLock()
	forceMask, ok := b.allowedScriptRuns[trimmed]
	b.scriptRunMu.RUnlock()
	return forceMask, ok
}

func scriptBindingConnectionIDs(bindings []scriptlib.ConnectionBinding) []string {
	ids := make([]string, 0, len(bindings))
	for _, item := range bindings {
		if cid := strings.TrimSpace(item.ConnectionID); cid != "" {
			ids = append(ids, cid)
		}
	}
	return ids
}

func scriptWorkbenchConnectionIDs(conns []appcore.ScriptWorkbenchConnection) []string {
	ids := make([]string, 0, len(conns))
	for _, item := range conns {
		if cid := strings.TrimSpace(item.ConnectionID); cid != "" {
			ids = append(ids, cid)
		}
	}
	return ids
}

func (b *privacyFenceBackend) evaluateScriptConnectionsFence(
	ctx context.Context,
	connectionIDs []string,
	forExecution bool,
) (forceReadOnly bool, forceValueMasking bool, err error) {
	for _, rawID := range connectionIDs {
		connID := strings.TrimSpace(rawID)
		if connID == "" {
			continue
		}
		view, getErr := b.inner.GetEditableSavedConnection(connID)
		if getErr != nil {
			return false, false, getErr
		}
		fence, fenceErr := b.checkViewAccessContext(ctx, view)
		if fenceErr != nil {
			return false, false, fenceErr
		}
		if forExecution && fence.Mode == ai.FenceModeSchemaOnly {
			return false, false, fmt.Errorf("连接 %q 已启用 AI 隐私围栏「仅结构模式」，禁止在脚本工作台中访问表数据", view.Name)
		}
		if fence.ForceReadOnly {
			forceReadOnly = true
		}
		if fence.ForceValueMasking {
			forceValueMasking = true
		}
	}
	return forceReadOnly, forceValueMasking, nil
}

func (b *privacyFenceBackend) GetScriptLibrarySnapshot(ctx context.Context) connection.QueryResult {
	res := b.inner.GetScriptLibrarySnapshot(ctx)
	if !res.Success {
		return res
	}
	snapshot, ok := scriptLibrarySnapshotFromResult(res.Data)
	if !ok {
		return res
	}
	filtered := make([]scriptlib.Script, 0, len(snapshot.Scripts))
	for _, script := range snapshot.Scripts {
		if _, _, err := b.evaluateScriptConnectionsFence(ctx, scriptBindingConnectionIDs(script.Connections), false); err == nil {
			filtered = append(filtered, script)
		}
	}
	snapshot.Scripts = filtered
	res.Data = snapshot
	return res
}

func isEffectiveFenceRestricted(f ai.EffectiveConnectionFence) bool {
	return f.Mode != ai.FenceModeInherit ||
		f.BlockExternalMCP ||
		f.ForceValueMasking ||
		f.ForceReadOnly
}

func (b *privacyFenceBackend) workspaceHasActiveFenceOrMask(ctx context.Context) (bool, error) {
	settings, err := b.GetAIFenceSettings()
	if err != nil {
		return true, err
	}
	for _, rule := range settings.Rules {
		connID := strings.TrimSpace(rule.ConnectionID)
		if connID == "" {
			continue
		}
		eff := ai.ResolveEffectiveConnectionFence(settings, connID, "")
		if isEffectiveFenceRestricted(eff) {
			return true, nil
		}
	}
	var views []connection.SavedConnectionView
	if ca, ok := b.inner.(contextAwareConnectionBackend); ok {
		views, err = ca.GetSavedConnectionsContext(ctx)
	} else {
		views, err = b.inner.GetSavedConnections()
	}
	if err != nil {
		return true, err
	}
	for _, view := range views {
		eff := ai.ResolveEffectiveConnectionFence(settings, view.ID, view.EnvironmentType)
		if isEffectiveFenceRestricted(eff) {
			return true, nil
		}
	}
	return false, nil
}

func (b *privacyFenceBackend) checkScriptRunAccess(ctx context.Context, id string) (forceValueMasking bool, allowed bool) {
	if forceMask, ok := b.lookupPermittedScriptRun(id); ok {
		return forceMask, true
	}
	hasFences, err := b.workspaceHasActiveFenceOrMask(ctx)
	if err != nil {
		return false, false
	}
	if !hasFences {
		return false, true
	}
	runRes := b.inner.GetScriptWorkbenchRun(ctx, strings.TrimSpace(id))
	if !runRes.Success {
		return false, false
	}
	snapshot, ok := scriptRunSnapshotFromResult(runRes.Data)
	if !ok || strings.TrimSpace(snapshot.ScriptID) == "" {
		return false, false
	}
	_, forceMask, fenceErr := b.resolveSavedScriptFence(ctx, strings.TrimSpace(snapshot.ScriptID), true)
	if fenceErr != nil {
		return false, false
	}
	return forceMask, true
}

func (b *privacyFenceBackend) SaveScriptLibraryScript(ctx context.Context, input scriptlib.SaveScriptInput) connection.QueryResult {
	forceRO, _, err := b.evaluateScriptConnectionsFence(ctx, scriptBindingConnectionIDs(input.Connections), true)
	if err != nil {
		return connection.QueryResult{Success: false, Message: err.Error()}
	}
	if forceRO && input.AllowWrite {
		return connection.QueryResult{
			Success: false,
			Message: "脚本绑定的连接受生产环境/隐私围栏只读保护，禁止保存带写入权限的脚本",
		}
	}
	if existingID := strings.TrimSpace(input.ID); existingID != "" {
		hasFences, fenceStateErr := b.workspaceHasActiveFenceOrMask(ctx)
		if fenceStateErr != nil {
			return connection.QueryResult{Success: false, Message: fenceStateErr.Error()}
		}
		if hasFences {
			if _, _, existingErr := b.resolveSavedScriptFence(ctx, existingID, false); existingErr != nil {
				return connection.QueryResult{Success: false, Message: existingErr.Error()}
			}
		}
	}
	return b.inner.SaveScriptLibraryScript(ctx, input)
}

func (b *privacyFenceBackend) resolveSavedScriptFence(
	ctx context.Context,
	scriptID string,
	requireExists bool,
) (forceReadOnly bool, forceValueMasking bool, err error) {
	snapRes := b.inner.GetScriptLibrarySnapshot(ctx)
	if !snapRes.Success {
		return false, false, fmt.Errorf("无法读取脚本库校验隐私围栏")
	}
	snapshot, ok := scriptLibrarySnapshotFromResult(snapRes.Data)
	if !ok {
		return false, false, fmt.Errorf("脚本库快照格式无效")
	}
	for _, script := range snapshot.Scripts {
		if script.ID == scriptID {
			return b.evaluateScriptConnectionsFence(ctx, scriptBindingConnectionIDs(script.Connections), true)
		}
	}
	if requireExists {
		return false, false, fmt.Errorf("脚本 %s 不存在或受隐私围栏限制无法访问", scriptID)
	}
	return false, false, nil
}

func (b *privacyFenceBackend) validateAndCapScriptRequest(
	ctx context.Context,
	req appcore.ScriptWorkbenchRunRequest,
) (appcore.ScriptWorkbenchRunRequest, bool, connection.QueryResult, bool) {
	forceRO, forceMask, err := b.evaluateScriptConnectionsFence(ctx, scriptWorkbenchConnectionIDs(req.Connections), true)
	if err != nil {
		return req, false, connection.QueryResult{Success: false, Message: err.Error()}, true
	}
	if scriptID := strings.TrimSpace(req.ScriptID); scriptID != "" {
		hasFences, fenceStateErr := b.workspaceHasActiveFenceOrMask(ctx)
		if fenceStateErr != nil {
			return req, false, connection.QueryResult{Success: false, Message: fenceStateErr.Error()}, true
		}
		if hasFences {
			savedRO, savedMask, savedErr := b.resolveSavedScriptFence(ctx, scriptID, true)
			if savedErr != nil {
				return req, false, connection.QueryResult{Success: false, Message: savedErr.Error()}, true
			}
			forceRO = forceRO || savedRO
			forceMask = forceMask || savedMask
		}
	}
	if forceRO {
		if req.AllowWrite {
			return req, false, connection.QueryResult{
				Success: false,
				Message: "脚本关联的连接已受生产环境/隐私围栏只读保护，禁止以写入模式运行脚本",
			}, true
		}
		policy := appcore.ScriptWorkbenchExecutionPolicy{AllowWrites: false, AllowDDL: false}
		req.ExecutionPolicy = &policy
	}
	return req, forceMask, connection.QueryResult{}, false
}

func (b *privacyFenceBackend) PrepareScriptWorkbenchWrite(ctx context.Context, req appcore.ScriptWorkbenchRunRequest) connection.QueryResult {
	capped, _, denied, blocked := b.validateAndCapScriptRequest(ctx, req)
	if blocked {
		return denied
	}
	return b.inner.PrepareScriptWorkbenchWrite(ctx, capped)
}

func (b *privacyFenceBackend) RunScriptWorkbench(ctx context.Context, req appcore.ScriptWorkbenchRunRequest) connection.QueryResult {
	capped, forceMask, denied, blocked := b.validateAndCapScriptRequest(ctx, req)
	if blocked {
		return denied
	}
	res := b.inner.RunScriptWorkbench(ctx, capped)
	if res.Success {
		if snapshot, ok := scriptRunSnapshotFromResult(res.Data); ok {
			b.recordPermittedScriptRun(snapshot.RunID, forceMask)
		}
	}
	return res
}

func (b *privacyFenceBackend) GetScriptWorkbenchRun(ctx context.Context, id string) connection.QueryResult {
	if _, ok := b.checkScriptRunAccess(ctx, id); !ok {
		return connection.QueryResult{Success: false, Message: "脚本运行记录不存在或受 AI 隐私围栏保护"}
	}
	return b.inner.GetScriptWorkbenchRun(ctx, id)
}

func (b *privacyFenceBackend) GetScriptWorkbenchOutput(ctx context.Context, id string, outputIndex, page, pageSize int) connection.QueryResult {
	forceMask, ok := b.checkScriptRunAccess(ctx, id)
	if !ok {
		return connection.QueryResult{Success: false, Message: "脚本运行输出不存在或受 AI 隐私围栏保护"}
	}
	res := b.inner.GetScriptWorkbenchOutput(ctx, id, outputIndex, page, pageSize)
	if !res.Success {
		return res
	}
	outPage, decoded := scriptOutputPageFromResult(res.Data)
	if !decoded || len(outPage.Rows) == 0 {
		return res
	}
	maskSettings, err := b.GetResultMaskingSettings()
	if err != nil {
		return connection.QueryResult{Success: false, Message: fmt.Sprintf("加载脱敏配置失败: %v", err)}
	}
	if forceMask {
		maskSettings.Enabled = true
		maskSettings.ValuePIIDetection = true
		maskSettings.ConsistentPseudonyms = true
	}
	maskSettings = ai.NormalizeResultMaskingSettings(maskSettings)
	if maskSettings.Enabled {
		sets := []connection.ResultSetData{{
			StatementIndex: 1,
			Columns:        outPage.Columns,
			Rows:           outPage.Rows,
		}}
		masked := maskResultSets(maskSettings, "mysql", "SELECT * FROM script_output", sets)
		if len(masked) > 0 {
			outPage.Rows = masked[0].Rows
			res.Data = outPage
		}
	}
	return res
}

func (b *privacyFenceBackend) CancelScriptWorkbenchRun(ctx context.Context, id string) connection.QueryResult {
	if _, ok := b.checkScriptRunAccess(ctx, id); !ok {
		return connection.QueryResult{Success: false, Message: "脚本运行记录不存在或受 AI 隐私围栏保护"}
	}
	return b.inner.CancelScriptWorkbenchRun(ctx, id)
}

func (b *privacyFenceBackend) ListScriptInputSheets(ctx context.Context, input appcore.ScriptWorkbenchInput) connection.QueryResult {
	return b.inner.ListScriptInputSheets(ctx, input)
}
