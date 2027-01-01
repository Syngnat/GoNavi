package mcpserver

import (
	"context"
	"encoding/json"
	"math"
	"strings"
	"testing"

	"GoNavi-Wails/internal/ai"
	appcore "GoNavi-Wails/internal/app"
	"GoNavi-Wails/internal/connection"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func TestRemarshalNormalizesNonFiniteFloats(t *testing.T) {
	var decoded map[string]interface{}
	if err := remarshal(map[string]interface{}{"ratio": math.NaN(), "real_ratio": float32(math.Inf(-1))}, &decoded); err != nil {
		t.Fatalf("remarshal failed: %v", err)
	}
	if decoded["ratio"] != "NaN" || decoded["real_ratio"] != "-Infinity" {
		t.Fatalf("unexpected remarshal result: %#v", decoded)
	}
}

func TestExecuteSQLStructuredResultJSONEncodingWithNonFiniteFloats(t *testing.T) {
	backend := &fakeBackend{
		editableConnection: connection.SavedConnectionView{
			ID: "pg-repro",
			Config: connection.ConnectionConfig{
				ID:       "pg-repro",
				Type:     "postgres",
				Database: "app",
			},
		},
		inspection: appcore.SQLInspection{
			StatementCount: 1,
			ReadOnly:       true,
			Statements: []appcore.SQLStatementInspection{
				{Index: 1, Keyword: "select", ReadOnly: true},
			},
		},
		safetyLevel: ai.PermissionReadOnly,
		queryResult: connection.QueryResult{
			Success: true,
			Data: []connection.ResultSetData{{
				Columns: []string{"id", "kind", "ratio", "real_ratio"},
				Rows: []map[string]interface{}{
					{"id": int64(1), "kind": "finite", "ratio": 0.1, "real_ratio": float32(-0.25)},
					{"id": int64(2), "kind": "nan", "ratio": math.NaN(), "real_ratio": float32(math.NaN())},
					{"id": int64(3), "kind": "inf", "ratio": math.Inf(1), "real_ratio": float32(math.Inf(-1))},
				},
			}},
		},
	}

	service := NewService(backend)
	callResult, output, err := service.ExecuteSQL(context.Background(), nil, executeSQLArgs{
		ConnectionID: "pg-repro",
		SQL:          "SELECT id, kind, ratio, real_ratio FROM public.events",
	})
	if err != nil {
		t.Fatalf("ExecuteSQL returned error: %v", err)
	}
	if callResult == nil || callResult.IsError {
		t.Fatalf("ExecuteSQL returned tool error: %#v", callResult)
	}

	// MCP SDK 将结构化输出 executeSQLResult 以 encoding/json 编码，这里是真实返回路径的边界。
	encoded, err := json.Marshal(output)
	if err != nil {
		t.Fatalf("marshal executeSQLResult failed: %v", err)
	}
	text := string(encoded)
	for _, fragment := range []string{
		`"ratio":"NaN"`,
		`"real_ratio":"NaN"`,
		`"ratio":"Infinity"`,
		`"real_ratio":"-Infinity"`,
		`"ratio":0.1`,
		`"real_ratio":-0.25`,
	} {
		if !strings.Contains(text, fragment) {
			t.Fatalf("execute_sql structured output missing %s: %s", fragment, text)
		}
	}

	// 文本内容也不能因非有限浮点编码失败。
	if len(callResult.Content) == 0 {
		t.Fatalf("execute_sql text content missing")
	}
	textContent, ok := callResult.Content[0].(*mcp.TextContent)
	if !ok {
		t.Fatalf("execute_sql text content type = %T", callResult.Content[0])
	}
	for _, fragment := range []string{"NaN", "Infinity", "-Infinity"} {
		if !strings.Contains(textContent.Text, fragment) {
			t.Fatalf("execute_sql text content missing %s: %s", fragment, textContent.Text)
		}
	}

	// 经由真实 MCP 服务端/客户端（内存传输）调用 execute_sql，验证 SDK 编码结构化输出的完整路径。
	serverResult := callServerTool(t, NewServer(backend), "execute_sql", map[string]any{
		"connectionId": "pg-repro",
		"sql":          "SELECT id, kind, ratio, real_ratio FROM public.events",
	})
	if serverResult.IsError {
		t.Fatalf("MCP execute_sql returned tool error: %#v", serverResult.Content)
	}
	structuredContent, err := json.Marshal(serverResult.StructuredContent)
	if err != nil {
		t.Fatalf("marshal MCP structuredContent failed: %v", err)
	}
	for _, fragment := range []string{
		`"ratio":"NaN"`,
		`"real_ratio":"NaN"`,
		`"ratio":"Infinity"`,
		`"real_ratio":"-Infinity"`,
		`"ratio":0.1`,
		`"real_ratio":-0.25`,
	} {
		if !strings.Contains(string(structuredContent), fragment) {
			t.Fatalf("MCP structuredContent missing %s: %s", fragment, string(structuredContent))
		}
	}

	// 共享查询结果中的原始浮点值不应被 MCP 边界归一化改写。
	resultSets := backend.queryResult.Data.([]connection.ResultSetData)
	if raw, ok := resultSets[0].Rows[1]["ratio"].(float64); !ok || !math.IsNaN(raw) {
		t.Fatalf("execute_sql boundary mutated raw query result: %v(%T)", resultSets[0].Rows[1]["ratio"], resultSets[0].Rows[1]["ratio"])
	}
	if raw, ok := resultSets[0].Rows[2]["real_ratio"].(float32); !ok || !math.IsInf(float64(raw), -1) {
		t.Fatalf("execute_sql boundary mutated raw real_ratio: %v(%T)", resultSets[0].Rows[2]["real_ratio"], resultSets[0].Rows[2]["real_ratio"])
	}
}
