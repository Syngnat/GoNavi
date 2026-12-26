package mcpserver

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"GoNavi-Wails/internal/ai"
	appcore "GoNavi-Wails/internal/app"
	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/scriptlib"
)

func TestNewServerRegistersInspectSourceInDefaultAndSchemaOnlyModes(t *testing.T) {
	defaultTools := listServerToolNames(t, NewServer(&fakeBackend{}))
	assertToolPresent(t, defaultTools, inspectSourceToolName)

	schemaOnlyTools := listServerToolNames(t, NewServerWithOptions(&fakeBackend{}, ServerOptions{SchemaOnly: true}))
	assertToolPresent(t, schemaOnlyTools, inspectSourceToolName)

	accessModeSchemaOnly := listServerToolNames(t, NewServerWithOptions(&fakeBackend{}, ServerOptions{AccessMode: AccessModeSchemaOnly}))
	assertToolPresent(t, accessModeSchemaOnly, inspectSourceToolName)
	assertToolAbsent(t, accessModeSchemaOnly, "execute_sql")
	assertToolAbsent(t, accessModeSchemaOnly, "run_script")
}

func TestWrapScopedBackendEnforcesSchemaOnlyWithoutAccessMode(t *testing.T) {
	inner := &fakeBackend{safetyLevel: ai.PermissionFull}
	wrapped := wrapScopedBackend(inner, ServerOptions{SchemaOnly: true})
	if got := wrapped.GetSQLSafetyLevel(); got != ai.PermissionReadOnly {
		t.Fatalf("expected SchemaOnly=true to cap safety level to PermissionReadOnly, got %q", got)
	}
}

func TestScopedServerFiltersConnectionsAndBlocksUnlistedConnection(t *testing.T) {
	backend := &inspectBackend{
		fakeBackend: &fakeBackend{
			savedConnections: []connection.SavedConnectionView{
				{ID: "dev-mysql", Name: "Dev MySQL", Config: connection.ConnectionConfig{ID: "dev-mysql", Type: "mysql", Database: "dev"}},
				{ID: "prod-mysql", Name: "Prod MySQL", Config: connection.ConnectionConfig{ID: "prod-mysql", Type: "mysql", Database: "prod"}},
			},
			editableConnection: connection.SavedConnectionView{
				ID:     "dev-mysql",
				Name:   "Dev MySQL",
				Config: connection.ConnectionConfig{ID: "dev-mysql", Type: "mysql", Database: "dev"},
			},
			databasesResult: connection.QueryResult{
				Success: true,
				Data:    []map[string]any{{"Database": "dev"}},
			},
		},
	}

	server := NewServerWithOptions(backend, ServerOptions{
		AllowedConnectionIDs: []string{"dev-mysql"},
	})

	connResult := callServerTool(t, server, "get_connections", map[string]any{})
	if connResult.IsError {
		t.Fatalf("expected get_connections success, got error: %#v", connResult.Content)
	}
	payload, err := json.Marshal(connResult.StructuredContent)
	if err != nil {
		t.Fatalf("marshal structuredContent: %v", err)
	}
	if !strings.Contains(string(payload), "dev-mysql") || strings.Contains(string(payload), "prod-mysql") {
		t.Fatalf("expected only dev-mysql in scoped connections, got %s", string(payload))
	}

	allowedRes := callServerTool(t, server, "get_databases", map[string]any{"connectionId": "dev-mysql"})
	if allowedRes.IsError {
		t.Fatalf("expected allowed connection get_databases success, got %#v", allowedRes.Content)
	}

	deniedRes := callServerTool(t, server, "get_databases", map[string]any{"connectionId": "prod-mysql"})
	if !deniedRes.IsError {
		t.Fatalf("expected unlisted connection to be rejected")
	}
	if !strings.Contains(firstTextContent(deniedRes), "允许的连接范围") {
		t.Fatalf("expected allowlist denial reason, got %s", firstTextContent(deniedRes))
	}

	deniedInspect := callServerTool(t, server, inspectSourceToolName, map[string]any{
		"connectionId": "prod-mysql",
		"kind":         "list_entries",
	})
	if !deniedInspect.IsError {
		t.Fatalf("expected unlisted connection to be rejected by inspect_source")
	}

	// Defense-in-depth direct DBGet call on scopedBackend must also reject unlisted config.ID.
	wrapped := wrapScopedBackend(backend, ServerOptions{AllowedConnectionIDs: []string{"dev-mysql"}})
	directDBRes := wrapped.DBGetDatabases(context.Background(), connection.ConnectionConfig{ID: "prod-mysql"})
	if directDBRes.Success {
		t.Fatalf("expected direct DBGetDatabases on unlisted connection to fail")
	}
}

func TestScopedServerAccessModeTightensNeverLoosensSafety(t *testing.T) {
	t.Run("readonly access mode caps full global safety", func(t *testing.T) {
		backend := &fakeBackend{
			editableConnection: connection.SavedConnectionView{
				ID:     "dev-mysql",
				Config: connection.ConnectionConfig{ID: "dev-mysql", Type: "mysql", Database: "dev"},
			},
			inspection: appcore.SQLInspection{
				StatementCount: 1,
				ReadOnly:       false,
				Statements: []appcore.SQLStatementInspection{
					{Index: 1, Keyword: "update", ReadOnly: false},
				},
			},
			safetyLevel: ai.PermissionFull,
		}
		server := NewServerWithOptions(backend, ServerOptions{AccessMode: AccessModeReadOnly})
		res := callServerTool(t, server, "execute_sql", map[string]any{
			"connectionId": "dev-mysql",
			"sql":          "UPDATE users SET active = 1 WHERE id = 1",
		})
		if !res.IsError {
			t.Fatalf("expected readonly access mode to block UPDATE even when global safety is full")
		}
	})

	t.Run("readwrite access mode caps full global safety to block DDL while permitting DML", func(t *testing.T) {
		backend := &fakeBackend{
			editableConnection: connection.SavedConnectionView{
				ID:     "dev-mysql",
				Config: connection.ConnectionConfig{ID: "dev-mysql", Type: "mysql", Database: "dev"},
			},
			inspection: appcore.SQLInspection{
				StatementCount: 1,
				ReadOnly:       false,
				Statements: []appcore.SQLStatementInspection{
					{Index: 1, Keyword: "drop", ReadOnly: false},
				},
			},
			safetyLevel: ai.PermissionFull,
		}
		server := NewServerWithOptions(backend, ServerOptions{AccessMode: AccessModeReadWrite})
		ddlRes := callServerTool(t, server, "execute_sql", map[string]any{
			"connectionId": "dev-mysql",
			"sql":          "DROP TABLE users",
		})
		if !ddlRes.IsError {
			t.Fatalf("expected readwrite access mode to block DDL even when global safety is full")
		}

		backend.inspection = appcore.SQLInspection{
			StatementCount: 1,
			ReadOnly:       false,
			Statements: []appcore.SQLStatementInspection{
				{Index: 1, Keyword: "update", ReadOnly: false},
			},
		}
		backend.queryResult = connection.QueryResult{Success: true, Data: []map[string]any{}}
		dmlRes := callServerTool(t, server, "execute_sql", map[string]any{
			"connectionId": "dev-mysql",
			"sql":          "UPDATE users SET active = 1 WHERE id = 1",
		})
		if dmlRes.IsError {
			t.Fatalf("expected readwrite access mode to permit DML, got error: %#v", dmlRes.Content)
		}
	})

	t.Run("readwrite access mode does not loosen readonly global safety", func(t *testing.T) {
		backend := &fakeBackend{
			editableConnection: connection.SavedConnectionView{
				ID:     "dev-mysql",
				Config: connection.ConnectionConfig{ID: "dev-mysql", Type: "mysql", Database: "dev"},
			},
			inspection: appcore.SQLInspection{
				StatementCount: 1,
				ReadOnly:       false,
				Statements: []appcore.SQLStatementInspection{
					{Index: 1, Keyword: "update", ReadOnly: false},
				},
			},
			safetyLevel: ai.PermissionReadOnly,
		}
		server := NewServerWithOptions(backend, ServerOptions{AccessMode: AccessModeReadWrite})
		res := callServerTool(t, server, "execute_sql", map[string]any{
			"connectionId": "dev-mysql",
			"sql":          "UPDATE users SET active = 1 WHERE id = 1",
		})
		if !res.IsError {
			t.Fatalf("expected readonly global safety to remain enforced under readwrite access mode")
		}
	})

	t.Run("readonly access mode blocks allowWrite script run and save_script", func(t *testing.T) {
		backend := &fakeBackend{
			safetyLevel: ai.PermissionFull,
		}
		server := NewServerWithOptions(backend, ServerOptions{AccessMode: AccessModeReadOnly})
		res := callServerTool(t, server, "run_script", map[string]any{
			"script":     "gonavi.output.write([{ok: 1}])",
			"allowWrite": true,
		})
		if !res.IsError {
			t.Fatalf("expected readonly access mode to block allowWrite script run")
		}
		saveRes := callServerTool(t, server, "save_script", map[string]any{
			"name": "Blocked script",
			"code": "gonavi.output('rows', [])",
		})
		if !saveRes.IsError {
			t.Fatalf("expected readonly access mode to block save_script")
		}
	})
}

func TestScopedServerEnforcesScriptLibraryAndRunIsolation(t *testing.T) {
	backend := &fakeBackend{
		safetyLevel: ai.PermissionFull,
		scriptLibraryResult: connection.QueryResult{
			Success: true,
			Data: appcore.ScriptWorkbenchLibrarySnapshot{
				Snapshot: scriptlib.Snapshot{
					CanWrite: true,
					Scripts: []scriptlib.Script{
						{
							ID:          "script-allowed",
							Name:        "Dev Script",
							Connections: []scriptlib.ConnectionBinding{{Alias: "db", ConnectionID: "dev-mysql"}},
						},
						{
							ID:          "script-forbidden",
							Name:        "Prod Script",
							Connections: []scriptlib.ConnectionBinding{{Alias: "db", ConnectionID: "prod-mysql"}},
						},
					},
				},
			},
		},
		scriptRunResult: connection.QueryResult{
			Success: true,
			Data: appcore.ScriptWorkbenchRunSnapshot{
				RunID:  "run-owned-1",
				Status: "succeeded",
			},
		},
		scriptGetRunResult: connection.QueryResult{
			Success: true,
			Data: appcore.ScriptWorkbenchRunSnapshot{
				RunID:  "run-owned-1",
				Status: "succeeded",
			},
		},
		scriptOutputResult: connection.QueryResult{
			Success: true,
			Data:    appcore.ScriptWorkbenchOutputPage{},
		},
		scriptCancelResult: connection.QueryResult{
			Success: true,
			Data: appcore.ScriptWorkbenchRunSnapshot{
				RunID:  "run-owned-1",
				Status: "cancelled",
			},
		},
	}

	server := NewServerWithOptions(backend, ServerOptions{
		AllowedConnectionIDs: []string{"dev-mysql"},
	})

	// get_script_library filters out scripts bound to prod-mysql.
	libRes := callServerTool(t, server, "get_script_library", map[string]any{})
	if libRes.IsError {
		t.Fatalf("get_script_library failed: %#v", libRes.Content)
	}
	libPayload := marshalStructuredContent(t, libRes.StructuredContent)
	if !strings.Contains(libPayload, "script-allowed") || strings.Contains(libPayload, "script-forbidden") {
		t.Fatalf("expected only script-allowed in scoped library, got %s", libPayload)
	}

	// save_script rejects unlisted connection bindings.
	saveDenied := callServerTool(t, server, "save_script", map[string]any{
		"name": "Prod Mutator",
		"code": "gonavi.output('rows', [])",
		"connections": []any{
			map[string]any{"alias": "prod", "connectionId": "prod-mysql"},
		},
	})
	if !saveDenied.IsError {
		t.Fatalf("expected save_script with unlisted connection to fail")
	}

	// run_script rejects saved script bound to unlisted connection.
	runDenied := callServerTool(t, server, "run_script", map[string]any{"scriptId": "script-forbidden"})
	if !runDenied.IsError {
		t.Fatalf("expected run_script for prod-bound script to fail")
	}

	// prepare_script_write rejects unlisted inline connection.
	prepDenied := callServerTool(t, server, "prepare_script_write", map[string]any{
		"script":     "gonavi.output('rows', [])",
		"allowWrite": true,
		"connections": []any{
			map[string]any{"alias": "prod", "connectionId": "prod-mysql"},
		},
	})
	if !prepDenied.IsError {
		t.Fatalf("expected prepare_script_write with unlisted connection to fail")
	}

	// Session-owned run is readable, while foreign runID is denied.
	runAllowed := callServerTool(t, server, "run_script", map[string]any{"scriptId": "script-allowed"})
	if runAllowed.IsError {
		t.Fatalf("expected allowed run_script to succeed, got %#v", runAllowed.Content)
	}
	if ownedRun := callServerTool(t, server, "get_script_run", map[string]any{"runId": "run-owned-1"}); ownedRun.IsError {
		t.Fatalf("expected session-owned runId to be readable, got %#v", ownedRun.Content)
	}
	if foreignRun := callServerTool(t, server, "get_script_run", map[string]any{"runId": "run-other-session"}); !foreignRun.IsError {
		t.Fatalf("expected foreign runId get_script_run to fail")
	}
	if foreignOut := callServerTool(t, server, "get_script_output", map[string]any{"runId": "run-other-session"}); !foreignOut.IsError {
		t.Fatalf("expected foreign runId get_script_output to fail")
	}
	if foreignCancel := callServerTool(t, server, "cancel_script_run", map[string]any{"runId": "run-other-session"}); !foreignCancel.IsError {
		t.Fatalf("expected foreign runId cancel_script_run to fail")
	}

	// validateScriptScope fails closed when script library lookup fails.
	backend.scriptLibraryResult = connection.QueryResult{Success: false, Message: "storage unavailable"}
	failClosedRes := callServerTool(t, server, "run_script", map[string]any{"scriptId": "script-allowed"})
	if !failClosedRes.IsError {
		t.Fatalf("expected run_script to fail closed when script library snapshot lookup fails")
	}
}

func TestParseStdioAndHTTPScopingOptions(t *testing.T) {
	t.Setenv("GONAVI_MCP_ACCESS_MODE", "")
	t.Setenv("GONAVI_MCP_ALLOW_CONNECTIONS", "")
	t.Setenv("GONAVI_MCP_SCHEMA_ONLY", "")

	stdioOpts, err := ParseStdioServerOptions([]string{
		"--access-mode", "readonly",
		"--allow-connections", "dev-1, dev-2, dev-1",
	})
	if err != nil {
		t.Fatalf("ParseStdioServerOptions returned error: %v", err)
	}
	if stdioOpts.AccessMode != AccessModeReadOnly || stdioOpts.SchemaOnly {
		t.Fatalf("unexpected stdio options: %#v", stdioOpts)
	}
	if len(stdioOpts.AllowedConnectionIDs) != 2 || stdioOpts.AllowedConnectionIDs[0] != "dev-1" || stdioOpts.AllowedConnectionIDs[1] != "dev-2" {
		t.Fatalf("unexpected allow connections: %#v", stdioOpts.AllowedConnectionIDs)
	}

	httpOpts, err := ParseHTTPServerOptions([]string{
		"--token", "secret",
		"--access-mode", "schema-only",
		"--allow-connections", "staging-pg",
	})
	if err != nil {
		t.Fatalf("ParseHTTPServerOptions returned error: %v", err)
	}
	if !httpOpts.SchemaOnly || httpOpts.AccessMode != AccessModeSchemaOnly {
		t.Fatalf("expected schema-only access mode to set SchemaOnly=true, got %#v", httpOpts)
	}
	if len(httpOpts.AllowedConnectionIDs) != 1 || httpOpts.AllowedConnectionIDs[0] != "staging-pg" {
		t.Fatalf("unexpected http allow connections: %#v", httpOpts.AllowedConnectionIDs)
	}

	if _, err := ParseStdioServerOptions([]string{"--access-mode", "invalid"}); err == nil {
		t.Fatalf("expected invalid access-mode to fail")
	}
}
