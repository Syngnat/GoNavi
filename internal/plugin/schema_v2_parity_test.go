package plugin

import (
	"encoding/json"
	"testing"
)

func TestSchemaV2ParityBetweenDelegateAndLegacy(t *testing.T) {
	percent := 80.0
	open := false
	refresh := 30
	badRefresh := 4

	cases := []struct {
		name      string
		wantValid bool
		modify    func(*Manifest)
	}{
		{"all v2 ui nodes", true, func(m *Manifest) {
			m.Backend = &Backend{Default: &Entry{Executable: "bin/x"}}
			m.Contributes.Commands = []Command{{ID: "act", Title: "Act"}}
			m.Contributes.Panels = []Panel{{
				ID: "v2", Title: "V2",
				Body: UINode{
					Type: "section", Title: "Sec",
					Children: []UINode{
						{Type: "card", Title: "Card", Badge: "B", Tone: "info", Children: []UINode{
							{Type: "stat", Title: "Latency", Value: "4ms", Tone: "success"},
							{Type: "progress", Title: "Load", Percent: &percent, Tone: "warning"},
							{Type: "badge", Title: "Live", Tone: "default"},
							{Type: "empty", Title: "Empty", Text: "None"},
						}},
						{Type: "split", Children: []UINode{
							{Type: "key-value", Items: []UIKeyValueItem{{Label: "Host", Value: "127.0.0.1", Mono: true}}},
							{Type: "tabs", Children: []UINode{
								{Type: "code", Title: "SQL", Text: "SELECT 1", Language: "sql"},
								{Type: "diff", Title: "Diff", Before: "a", After: "b", Language: "text"},
								{Type: "log", Title: "Log", Lines: []string{"line 1", "line 2"}},
							}},
						}},
						{Type: "collapsible", Title: "More", DefaultOpen: &open, Children: []UINode{
							{Type: "form", Title: "Form", Command: "act", Confirm: "Sure?", Arguments: json.RawMessage(`{"env":"dev"}`), Fields: []UIFormField{
								{Name: "limit", Label: "Limit", Kind: "number", DefaultValue: json.RawMessage(`100`)},
							}},
						}},
					},
				},
			}}
		}},
		{"new settings slots", true, func(m *Manifest) {
			m.Permissions = []string{PagesPermission}
			m.Contributes.Pages = []Page{{ID: "p", Title: "P", Body: &UINode{Type: "text", Text: "ok"}}}
			m.Contributes.SettingsSections = []SettingsSection{
				{ID: "s1", Slot: SettingsSlotAIProvidersExtra, Page: "p"},
				{ID: "s2", Slot: SettingsSlotEditorFormatting, Page: "p"},
				{ID: "s3", Slot: SettingsSlotSecurityAudit, Page: "p"},
				{ID: "s4", Slot: SettingsSlotDiagnosticsTools, Page: "p"},
			}
		}},
		{"workbench contributions valid", true, func(m *Manifest) {
			m.Permissions = []string{
				PagesPermission,
				QueryEditorActionsPermission,
				DataGridCellRenderersPermission,
				StatusBarWidgetsPermission,
			}
			m.Backend = &Backend{Default: &Entry{Executable: "bin/x"}}
			m.Contributes.Commands = []Command{{ID: "run", Title: "Run"}}
			m.Contributes.Pages = []Page{{ID: "p", Title: "P", Body: &UINode{Type: "text", Text: "ok"}}}
			m.Contributes.QueryEditorActions = []QueryEditorAction{{
				ID: "fmt", Title: "Format", Command: "run", Dialects: []string{"postgres"}, Mode: "inspect-result",
			}}
			m.Contributes.DataGridCellRenderers = []DataGridCellRenderer{{
				ID: "json", Title: "JSON", Command: "run", FormatHints: []string{"json"},
			}}
			m.Contributes.StatusBarWidgets = []StatusBarWidget{{
				ID: "status", Title: "Status", Command: "run", RefreshSeconds: &refresh,
				Target: &LaunchTarget{Type: "page", Page: "p"},
			}}
		}},
		{"query editor action missing permission", false, func(m *Manifest) {
			m.Backend = &Backend{Default: &Entry{Executable: "bin/x"}}
			m.Contributes.Commands = []Command{{ID: "run", Title: "Run"}}
			m.Contributes.QueryEditorActions = []QueryEditorAction{{ID: "fmt", Title: "Format", Command: "run"}}
		}},
		{"datagrid renderer reserved command", false, func(m *Manifest) {
			m.Permissions = []string{"data.sources", DataGridCellRenderersPermission}
			m.Backend = &Backend{Default: &Entry{Executable: "bin/x"}}
			m.Contributes.Commands = []Command{{ID: "q", Title: "Q", Effect: "read"}}
			m.Contributes.DataSources = []DataSource{{ID: "src", Name: "S", Dialect: "mysql", Command: "q", ReadOnly: true}}
			m.Contributes.DataGridCellRenderers = []DataGridCellRenderer{{ID: "r", Title: "R", Command: "q"}}
		}},
		{"status bar widget bad refresh", false, func(m *Manifest) {
			m.Permissions = []string{StatusBarWidgetsPermission}
			m.Backend = &Backend{Default: &Entry{Executable: "bin/x"}}
			m.Contributes.Commands = []Command{{ID: "run", Title: "Run"}}
			m.Contributes.StatusBarWidgets = []StatusBarWidget{{ID: "w", Title: "W", Command: "run", RefreshSeconds: &badRefresh}}
		}},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			m := basicManifest("com.example.v2")
			tc.modify(&m)
			legacyErr := validateManifestLegacy(m)
			sharedErr := ValidateManifest(m)
			if (legacyErr == nil) != tc.wantValid || (sharedErr == nil) != tc.wantValid {
				t.Fatalf("unexpected validation result (wantValid=%v): legacy=%v shared=%v", tc.wantValid, legacyErr, sharedErr)
			}
			cloned := cloneManifest(m)
			if (ValidateManifest(cloned) == nil) != tc.wantValid {
				t.Fatalf("cloned manifest changed validation outcome")
			}
		})
	}
}
