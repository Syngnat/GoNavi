package mcpserver

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"GoNavi-Wails/internal/ai/runharness"
)

const workbenchActionToolName = "open_workbench_action"

// WorkbenchActionProposal is the structured UI payload returned by
// open_workbench_action so the desktop chat UI can render a one-click action
// card without ever silently executing mutating SQL or scripts.
type WorkbenchActionProposal struct {
	ProposalKind  string   `json:"proposalKind"`
	Action        string   `json:"action"`
	Title         string   `json:"title"`
	Reason        string   `json:"reason,omitempty"`
	ConnectionID  string   `json:"connectionId,omitempty"`
	DBName        string   `json:"dbName,omitempty"`
	TableName     string   `json:"tableName,omitempty"`
	Tables        []string `json:"tables,omitempty"`
	SQL           string   `json:"sql,omitempty"`
	Script        string   `json:"script,omitempty"`
	SyncMode      string   `json:"syncMode,omitempty"`
	SessionView   string   `json:"sessionView,omitempty"`
	SessionFilter string   `json:"sessionFilter,omitempty"`
}

// WorkbenchActionToolCatalog exposes controlled, non-executing desktop UI
// navigation proposals (Query draft tab, ER Diagram, Session Workbench,
// DataSync, Script Workbench draft, Table Export) to the built-in AI Agent.
type WorkbenchActionToolCatalog struct {
	descriptor runharness.ToolDescriptor
}

// NewWorkbenchActionToolCatalog returns the desktop UI Action Copilot catalog.
func NewWorkbenchActionToolCatalog() *WorkbenchActionToolCatalog {
	return &WorkbenchActionToolCatalog{
		descriptor: workbenchActionToolDescriptor(),
	}
}

var _ runharness.ToolCatalog = (*WorkbenchActionToolCatalog)(nil)
var _ runharness.ToolEffectResolver = (*WorkbenchActionToolCatalog)(nil)

// List returns the open_workbench_action descriptor.
func (c *WorkbenchActionToolCatalog) List(ctx context.Context) ([]runharness.ToolDescriptor, error) {
	if c == nil {
		return nil, ErrAgentToolNotFound
	}
	if ctx == nil {
		return nil, runharness.ErrRootContextRequired
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return cloneAgentToolDescriptors([]runharness.ToolDescriptor{c.descriptor}), nil
}

// Resolve returns the open_workbench_action descriptor and executor.
func (c *WorkbenchActionToolCatalog) Resolve(ctx context.Context, name string) (runharness.ToolDescriptor, runharness.ToolExecutor, error) {
	if c == nil {
		return runharness.ToolDescriptor{}, nil, ErrAgentToolNotFound
	}
	if ctx == nil {
		return runharness.ToolDescriptor{}, nil, runharness.ErrRootContextRequired
	}
	if err := ctx.Err(); err != nil {
		return runharness.ToolDescriptor{}, nil, err
	}
	if strings.TrimSpace(name) != workbenchActionToolName {
		return runharness.ToolDescriptor{}, nil, fmt.Errorf("%w: %s", ErrAgentToolNotFound, name)
	}
	copied := cloneAgentToolDescriptors([]runharness.ToolDescriptor{c.descriptor})[0]
	return copied, &workbenchActionToolExecutor{descriptor: copied}, nil
}

// ResolveEffect classifies open_workbench_action as read-only because it only
// emits an interactive workbench launch card without mutating any data.
func (c *WorkbenchActionToolCatalog) ResolveEffect(ctx context.Context, name string, _ json.RawMessage) (runharness.ToolEffect, error) {
	desc, _, err := c.Resolve(ctx, name)
	if err != nil {
		return "", err
	}
	return desc.Effect, nil
}

type workbenchActionToolExecutor struct {
	descriptor runharness.ToolDescriptor
}

func (e *workbenchActionToolExecutor) Execute(ctx context.Context, request runharness.ToolExecutionRequest) (runharness.ToolExecutionResult, error) {
	if ctx == nil {
		return failedAgentToolResult("context_required"), runharness.ErrRootContextRequired
	}
	if err := ctx.Err(); err != nil {
		return failedAgentToolResult("canceled"), err
	}
	var raw WorkbenchActionProposal
	if err := decodeAgentToolArguments(request.Arguments, &raw); err != nil {
		return failedAgentToolResult("malformed_tool_call"), err
	}
	action := strings.ToLower(strings.TrimSpace(raw.Action))
	switch action {
	case "open_query_tab", "open_er_diagram", "open_session_workbench", "open_data_sync", "open_script_workbench", "open_table_export":
	default:
		return failedAgentToolResult("invalid_action"), fmt.Errorf("%w: unsupported workbench action %q", ErrAgentToolArguments, raw.Action)
	}
	raw.ProposalKind = "gonavi_workbench_action"
	raw.Action = action
	raw.Title = strings.TrimSpace(raw.Title)
	if raw.Title == "" {
		raw.Title = defaultWorkbenchActionTitle(action)
	}
	return runharness.ToolExecutionResult{
		Status: "completed",
		Value:  raw,
	}, nil
}

func defaultWorkbenchActionTitle(action string) string {
	switch action {
	case "open_query_tab":
		return "在查询页打开 SQL 草稿"
	case "open_er_diagram":
		return "打开多表 ER 关系图"
	case "open_session_workbench":
		return "打开会话与锁监控工作台"
	case "open_data_sync":
		return "打开数据同步与结构比对工作台"
	case "open_script_workbench":
		return "在脚本工作台打开批处理草稿"
	case "open_table_export":
		return "打开表数据导出工作台"
	default:
		return "打开工作台视图"
	}
}

func workbenchActionToolDescriptor() runharness.ToolDescriptor {
	return runharness.ToolDescriptor{
		Name:        workbenchActionToolName,
		Description: "Propose a controlled, non-executing GoNavi desktop UI navigation card in the chat reply so the user can open a prefilled Query tab, ER Diagram, Session Workbench, DataSync Workbench, Script Workbench draft, or Table Export tab in one click.",
		InputSchema: schemaObject([]string{"action"}, map[string]any{
			"action": map[string]any{
				"type":        "string",
				"enum":        []string{"open_query_tab", "open_er_diagram", "open_session_workbench", "open_data_sync", "open_script_workbench", "open_table_export"},
				"description": "Target GoNavi workbench view to prepare for the user",
			},
			"title":         schemaString("Concise action card title"),
			"reason":        schemaString("One-line explanation of what is prefilled"),
			"connectionId":  schemaString("Optional saved connection ID"),
			"dbName":        schemaString("Optional database or schema name"),
			"tableName":     schemaString("Optional primary table name"),
			"tables":        map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "Optional table list for open_er_diagram or open_table_export"},
			"sql":           schemaString("Optional SQL draft for open_query_tab (never auto-executed)"),
			"script":        schemaString("Optional JavaScript draft for open_script_workbench (never auto-executed)"),
			"syncMode":      map[string]any{"type": "string", "enum": []string{"sync", "compare", "schemaCompare", "dataCompare"}},
			"sessionView":   map[string]any{"type": "string", "enum": []string{"sessions", "lockWaits"}},
			"sessionFilter": schemaString("Optional session ID or keyword filter for open_session_workbench"),
		}),
		Effect:         runharness.ToolEffectReadOnly,
		Capabilities:   []string{"workspace", "ui_navigation", "read_only"},
		MaxResultBytes: 64 << 10,
	}
}
