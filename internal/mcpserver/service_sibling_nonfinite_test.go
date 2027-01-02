package mcpserver

import (
	"context"
	"encoding/json"
	"math"
	"os"
	"strings"
	"testing"

	"GoNavi-Wails/internal/ai"
	appcore "GoNavi-Wails/internal/app"
	"GoNavi-Wails/internal/connection"

	"github.com/xuri/excelize/v2"
)

type nonFiniteSiblingBackend struct {
	*phase2TestBackend
	tableInfoResult     connection.QueryResult
	inspectSourceResult connection.QueryResult
}

func (b *nonFiniteSiblingBackend) DBGetTableInfo(context.Context, connection.ConnectionConfig, string, string, string) connection.QueryResult {
	return b.tableInfoResult
}

func (b *nonFiniteSiblingBackend) InspectSource(context.Context, connection.ConnectionConfig, appcore.SourceInspectQuery) connection.QueryResult {
	return b.inspectSourceResult
}

func newNonFiniteSiblingTestBackend(t *testing.T, rows []map[string]any) *nonFiniteSiblingBackend {
	t.Helper()
	pgView := connection.SavedConnectionView{
		ID:   "pg-nonfinite",
		Name: "Postgres Analytics",
		Config: connection.ConnectionConfig{
			ID:       "pg-nonfinite",
			Type:     "postgres",
			Database: "app",
		},
	}
	qdrantView := connection.SavedConnectionView{
		ID:   "qdrant-nonfinite",
		Name: "Qdrant Vectors",
		Config: connection.ConnectionConfig{
			ID:   "qdrant-nonfinite",
			Type: "qdrant",
		},
	}
	inner := &fakeBackend{
		savedConnections:   []connection.SavedConnectionView{pgView, qdrantView},
		editableConnection: pgView,
		inspection: appcore.SQLInspection{
			StatementCount: 1,
			ReadOnly:       true,
			Statements: []appcore.SQLStatementInspection{
				{Index: 1, Keyword: "select", ReadOnly: true},
			},
		},
		safetyLevel: ai.PermissionReadOnly,
		columnsResult: connection.QueryResult{
			Success: true,
			Data: []connection.ColumnDefinition{
				{Name: "id", Type: "BIGINT", Nullable: "NO", Key: "PRI"},
				{Name: "kind", Type: "TEXT", Nullable: "NO"},
				{Name: "ratio", Type: "FLOAT8", Nullable: "YES"},
				{Name: "real_ratio", Type: "FLOAT4", Nullable: "YES"},
			},
		},
	}
	p2 := &phase2TestBackend{
		fakeBackend: inner,
		connectionsByID: map[string]connection.SavedConnectionView{
			pgView.ID:     pgView,
			qdrantView.ID: qdrantView,
		},
		exportDir: t.TempDir(),
	}
	p2.queryHook = func(sqlText string) (connection.QueryResult, bool) {
		upper := strings.ToUpper(strings.TrimSpace(sqlText))
		switch {
		case strings.HasPrefix(upper, "SELECT COUNT(*)"):
			return connection.QueryResult{
				Success: true,
				Data: []connection.ResultSetData{{
					Columns: []string{"__total_rows", "affected_estimate"},
					Rows:    []map[string]any{{"__total_rows": int64(len(rows)), "affected_estimate": int64(len(rows))}},
				}},
			}, true
		case strings.HasPrefix(upper, "EXPLAIN"):
			return connection.QueryResult{
				Success: true,
				Data: []connection.ResultSetData{{
					Columns: []string{"QUERY PLAN", "estimated_cost", "selectivity"},
					Rows: []map[string]any{
						{"QUERY PLAN": "Seq Scan on events", "estimated_cost": math.Inf(1), "selectivity": float32(math.NaN())},
					},
				}},
			}, true
		default:
			return connection.QueryResult{
				Success: true,
				Data: []connection.ResultSetData{{
					Columns: []string{"id", "kind", "ratio", "real_ratio"},
					Rows:    rows,
				}},
			}, true
		}
	}
	return &nonFiniteSiblingBackend{phase2TestBackend: p2}
}

func sampleNonFiniteFloatRows() []map[string]any {
	return []map[string]any{
		{"id": int64(1), "kind": "finite", "ratio": 0.1, "real_ratio": float32(-0.25)},
		{"id": int64(2), "kind": "nan", "ratio": math.NaN(), "real_ratio": float32(math.NaN())},
		{"id": int64(3), "kind": "inf", "ratio": math.Inf(1), "real_ratio": float32(math.Inf(-1))},
	}
}

func TestSiblingMCPToolsNonFiniteFloats_ExportQueryToFile(t *testing.T) {
	rows := sampleNonFiniteFloatRows()
	backend := newNonFiniteSiblingTestBackend(t, rows)
	server := NewServer(backend)

	jsonlRes := callServerTool(t, server, "export_query_to_file", map[string]any{
		"connectionId": "pg-nonfinite",
		"sql":          "SELECT id, kind, ratio, real_ratio FROM public.events",
		"format":       "jsonl",
		"fileName":     "events-nonfinite",
	})
	if jsonlRes.IsError {
		t.Fatalf("export_query_to_file(jsonl) returned tool error: %#v", jsonlRes.Content)
	}
	rawMeta, err := json.Marshal(jsonlRes.StructuredContent)
	if err != nil {
		t.Fatalf("marshal export_query_to_file structuredContent: %v", err)
	}
	var exported exportQueryToFileResult
	if err := json.Unmarshal(rawMeta, &exported); err != nil {
		t.Fatalf("unmarshal export_query_to_file result: %v", err)
	}
	contentBytes, err := os.ReadFile(exported.FilePath)
	if err != nil {
		t.Fatalf("read exported jsonl file: %v", err)
	}
	lines := strings.Split(strings.TrimSpace(string(contentBytes)), "\n")
	if len(lines) != 3 {
		t.Fatalf("jsonl line count = %d, want 3; content=%s", len(lines), string(contentBytes))
	}
	var parsedLines []map[string]any
	for idx, line := range lines {
		var row map[string]any
		if err := json.Unmarshal([]byte(line), &row); err != nil {
			t.Fatalf("jsonl line %d invalid JSON: %v; line=%s", idx, err, line)
		}
		parsedLines = append(parsedLines, row)
	}
	if parsedLines[0]["ratio"] != 0.1 || parsedLines[0]["real_ratio"] != -0.25 {
		t.Fatalf("finite jsonl row changed: %#v", parsedLines[0])
	}
	if parsedLines[1]["ratio"] != "NaN" || parsedLines[1]["real_ratio"] != "NaN" {
		t.Fatalf("NaN jsonl row mismatch: %#v", parsedLines[1])
	}
	if parsedLines[2]["ratio"] != "Infinity" || parsedLines[2]["real_ratio"] != "-Infinity" {
		t.Fatalf("Infinity jsonl row mismatch: %#v", parsedLines[2])
	}

	xlsxRes := callServerTool(t, server, "export_query_to_file", map[string]any{
		"connectionId": "pg-nonfinite",
		"sql":          "SELECT id, kind, ratio, real_ratio FROM public.events",
		"format":       "xlsx",
		"fileName":     "events-nonfinite",
	})
	if xlsxRes.IsError {
		t.Fatalf("export_query_to_file(xlsx) returned tool error: %#v", xlsxRes.Content)
	}
	rawXLSXMeta, _ := json.Marshal(xlsxRes.StructuredContent)
	var xlsxExported exportQueryToFileResult
	_ = json.Unmarshal(rawXLSXMeta, &xlsxExported)
	wb, err := excelize.OpenFile(xlsxExported.FilePath)
	if err != nil {
		t.Fatalf("open exported xlsx: %v", err)
	}
	defer wb.Close()
	sheetRows, err := wb.GetRows("Sheet1")
	if err != nil || len(sheetRows) != 4 {
		t.Fatalf("xlsx rows = %#v, err=%v", sheetRows, err)
	}
	if sheetRows[2][2] != "NaN" || sheetRows[3][2] != "Infinity" {
		t.Fatalf("xlsx non-finite cells mismatch: %#v", sheetRows)
	}

	if raw, ok := rows[1]["ratio"].(float64); !ok || !math.IsNaN(raw) {
		t.Fatalf("export_query_to_file mutated raw backend rows: %v(%T)", rows[1]["ratio"], rows[1]["ratio"])
	}
}

func TestSiblingMCPToolsNonFiniteFloats_ProfileTableAndExplainSQL(t *testing.T) {
	rows := sampleNonFiniteFloatRows()
	backend := newNonFiniteSiblingTestBackend(t, rows)
	backend.tableInfoResult = connection.QueryResult{
		Success: true,
		Data:    map[string]any{"bloat_ratio": math.NaN(), "live_tuples": int64(3)},
	}
	server := NewServer(backend)

	profileRes := callServerTool(t, server, "profile_table", map[string]any{
		"connectionId": "pg-nonfinite",
		"tableName":    "events",
	})
	if profileRes.IsError {
		t.Fatalf("profile_table returned tool error: %#v", profileRes.Content)
	}
	profileJSON, err := json.Marshal(profileRes.StructuredContent)
	if err != nil {
		t.Fatalf("marshal profile_table structuredContent: %v", err)
	}
	for _, fragment := range []string{`"ratio":"NaN"`, `"real_ratio":"NaN"`, `"ratio":"Infinity"`, `"real_ratio":"-Infinity"`, `"bloat_ratio":"NaN"`} {
		if !strings.Contains(string(profileJSON), fragment) {
			t.Fatalf("profile_table output missing %s: %s", fragment, string(profileJSON))
		}
	}

	explainRes := callServerTool(t, server, "explain_sql", map[string]any{
		"connectionId": "pg-nonfinite",
		"sql":          "SELECT id, ratio FROM events",
	})
	if explainRes.IsError {
		t.Fatalf("explain_sql returned tool error: %#v", explainRes.Content)
	}
	explainJSON, err := json.Marshal(explainRes.StructuredContent)
	if err != nil {
		t.Fatalf("marshal explain_sql structuredContent: %v", err)
	}
	for _, fragment := range []string{`"estimated_cost":"Infinity"`, `"selectivity":"NaN"`} {
		if !strings.Contains(string(explainJSON), fragment) {
			t.Fatalf("explain_sql output missing %s: %s", fragment, string(explainJSON))
		}
	}

	if raw, ok := rows[1]["ratio"].(float64); !ok || !math.IsNaN(raw) {
		t.Fatalf("profile_table/explain_sql mutated raw backend rows: %v(%T)", rows[1]["ratio"], rows[1]["ratio"])
	}
}

func TestSiblingMCPToolsNonFiniteFloats_PreviewMutationScriptAndInspectSource(t *testing.T) {
	previewRows := []map[string]any{
		{
			"id":           int64(2),
			"kind":         "nan",
			"ratio":        math.NaN(),
			"real_ratio":   float32(math.Inf(-1)),
			"__gn_after_0": 0.5,
			"__gn_after_1": float32(math.Inf(-1)),
		},
	}
	backend := newNonFiniteSiblingTestBackend(t, previewRows)
	backend.scriptOutputResult = connection.QueryResult{
		Success: true,
		Data: appcore.ScriptWorkbenchOutputPage{
			OutputIndex: 0,
			Name:        "result",
			Columns:     []string{"id", "ratio", "real_ratio"},
			Rows: []map[string]any{
				{"id": int64(1), "ratio": math.NaN(), "real_ratio": float32(math.Inf(1))},
			},
			Total:    1,
			Page:     1,
			PageSize: 50,
		},
	}
	runSnapshot := appcore.ScriptWorkbenchRunSnapshot{
		RunID:    "run-nonfinite",
		Status:   "succeeded",
		Progress: map[string]any{"score": math.Inf(1)},
	}
	backend.scriptRunResult = connection.QueryResult{
		Success: true,
		Data:    runSnapshot,
	}
	backend.scriptGetRunResult = connection.QueryResult{
		Success: true,
		Data:    runSnapshot,
	}
	backend.inspectSourceResult = connection.QueryResult{
		Success: true,
		Data:    map[string]any{"id": "vec-1", "vector": []float64{0.25, math.NaN(), math.Inf(-1)}},
	}
	server := NewServer(backend)

	updatePreview := callServerTool(t, server, "preview_mutation", map[string]any{
		"connectionId": "pg-nonfinite",
		"sql":          "UPDATE events SET ratio = 0.5, real_ratio = real_ratio WHERE id = 2",
	})
	if updatePreview.IsError {
		t.Fatalf("preview_mutation(UPDATE) returned tool error: %#v", updatePreview.Content)
	}
	updateJSON, err := json.Marshal(updatePreview.StructuredContent)
	if err != nil {
		t.Fatalf("marshal preview_mutation(UPDATE) structuredContent: %v", err)
	}
	if !strings.Contains(string(updateJSON), `"before":"NaN"`) || !strings.Contains(string(updateJSON), `"after":0.5`) {
		t.Fatalf("preview_mutation(UPDATE) diff missing normalized NaN->0.5: %s", string(updateJSON))
	}
	if strings.Contains(string(updateJSON), `"column":"real_ratio"`) {
		t.Fatalf("unchanged -Inf -> -Inf column should not appear as changed diff: %s", string(updateJSON))
	}
	if !strings.Contains(string(updateJSON), `'NaN'`) {
		t.Fatalf("preview_mutation(UPDATE) UndoSQL should quote non-finite 'NaN' literal: %s", string(updateJSON))
	}

	deletePreview := callServerTool(t, server, "preview_mutation", map[string]any{
		"connectionId": "pg-nonfinite",
		"sql":          "DELETE FROM events WHERE id = 2",
	})
	if deletePreview.IsError {
		t.Fatalf("preview_mutation(DELETE) returned tool error: %#v", deletePreview.Content)
	}
	deleteJSON, err := json.Marshal(deletePreview.StructuredContent)
	if err != nil {
		t.Fatalf("marshal preview_mutation(DELETE) structuredContent: %v", err)
	}
	for _, fragment := range []string{`"ratio":"NaN"`, `"real_ratio":"-Infinity"`} {
		if !strings.Contains(string(deleteJSON), fragment) {
			t.Fatalf("preview_mutation(DELETE) missing %s: %s", fragment, string(deleteJSON))
		}
	}

	runRes := callServerTool(t, server, "run_script", map[string]any{
		"script": "gonavi.output('result', [{id: 1}]);",
	})
	if runRes.IsError {
		t.Fatalf("run_script returned tool error: %#v", runRes.Content)
	}

	scriptOutRes := callServerTool(t, server, "get_script_output", map[string]any{
		"runId":       "run-nonfinite",
		"outputIndex": 0,
	})
	if scriptOutRes.IsError {
		t.Fatalf("get_script_output returned tool error: %s", extractToolResultText(scriptOutRes))
	}
	scriptOutJSON, err := json.Marshal(scriptOutRes.StructuredContent)
	if err != nil {
		t.Fatalf("marshal get_script_output structuredContent: %v", err)
	}
	for _, fragment := range []string{`"ratio":"NaN"`, `"real_ratio":"Infinity"`} {
		if !strings.Contains(string(scriptOutJSON), fragment) {
			t.Fatalf("get_script_output missing %s: %s", fragment, string(scriptOutJSON))
		}
	}
	if _, err := json.Marshal(backend.scriptOutputResult); err != nil {
		t.Fatalf("QueryResult wrapping ScriptWorkbenchOutputPage failed json.Marshal: %v", err)
	}

	scriptRunRes := callServerTool(t, server, "get_script_run", map[string]any{
		"runId": "run-nonfinite",
	})
	if scriptRunRes.IsError {
		t.Fatalf("get_script_run returned tool error: %#v", scriptRunRes.Content)
	}
	scriptRunJSON, err := json.Marshal(scriptRunRes.StructuredContent)
	if err != nil || !strings.Contains(string(scriptRunJSON), `"score":"Infinity"`) {
		t.Fatalf("get_script_run missing normalized Infinity: err=%v json=%s", err, string(scriptRunJSON))
	}

	inspectRes := callServerTool(t, server, "inspect_source", map[string]any{
		"connectionId": "qdrant-nonfinite",
		"kind":         "get_entry",
		"name":         "vec-1",
	})
	if inspectRes.IsError {
		t.Fatalf("inspect_source returned tool error: %#v", inspectRes.Content)
	}
	inspectJSON, err := json.Marshal(inspectRes.StructuredContent)
	if err != nil || !strings.Contains(string(inspectJSON), `"NaN"`) || !strings.Contains(string(inspectJSON), `"-Infinity"`) {
		t.Fatalf("inspect_source missing normalized floats: err=%v json=%s", err, string(inspectJSON))
	}

	if raw, ok := previewRows[0]["ratio"].(float64); !ok || !math.IsNaN(raw) {
		t.Fatalf("preview_mutation mutated raw backend rows: %v(%T)", previewRows[0]["ratio"], previewRows[0]["ratio"])
	}
}
