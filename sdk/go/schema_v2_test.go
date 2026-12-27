package plugin

import (
	"encoding/json"
	"strings"
	"testing"
)

func floatPtr(v float64) *float64 { return &v }
func boolPtr(v bool) *bool        { return &v }
func intPtr(v int) *int           { return &v }

func v2Manifest(permissions ...string) Manifest {
	return Manifest{
		SchemaVersion: 1,
		APIVersion:    1,
		ID:            "com.gonavi.v2test",
		Name:          "V2 Test",
		Version:       "1.0.0",
		Permissions:   permissions,
		Backend:       &Backend{Default: &Entry{Executable: "bin/plugin"}},
		Contributes: &Contributions{
			Commands: []Command{
				{ID: "run", Title: "Run", Effect: "read"},
				{ID: "submitForm", Title: "Submit", Effect: "write"},
			},
		},
	}
}

func TestValidateManifestAcceptsAllDeclarativeUIV2Nodes(t *testing.T) {
	m := v2Manifest(PagesPermission)
	richTree := UINode{
		Type:  "section",
		Title: "Diagnostics",
		Text:  "Live cluster health",
		Children: []UINode{
			{
				Type:  "split",
				Title: "Master Detail",
				Children: []UINode{
					{
						Type:  "card",
						Title: "Primary",
						Text:  "Healthy",
						Badge: "Online",
						Tone:  "success",
						Children: []UINode{
							{Type: "stat", Title: "QPS", Value: "12,480", Text: "+4.2%", Tone: "info"},
							{Type: "badge", Title: "Primary", Text: "RW", Tone: "success"},
							{Type: "progress", Title: "Disk", Text: "64% used", Percent: floatPtr(64.5), Tone: "warning"},
							{Type: "alert", Title: "Notice", Text: "Maintenance window", Tone: "warning", Confirm: "Acknowledge"},
							{Type: "button", Title: "Flush", Command: "run", Tone: "danger", Confirm: "Flush cache now?"},
						},
					},
					{
						Type: "tabs",
						Children: []UINode{
							{
								Type:        "collapsible",
								Title:       "Metadata",
								Badge:       "3 items",
								DefaultOpen: boolPtr(true),
								Children: []UINode{
									{
										Type:  "key-value",
										Title: "Properties",
										Items: []UIKeyValueItem{
											{Label: "Engine", Value: "InnoDB"},
											{Label: "Charset", Value: "utf8mb4", Mono: true},
										},
									},
									{Type: "code", Title: "Query", Text: "SELECT * FROM users;", Language: "sql"},
									{Type: "diff", Title: "DDL Diff", Before: "INT", After: "BIGINT", Language: "sql"},
									{Type: "log", Title: "Tail", Lines: []string{"[INFO] connected", "[OK] ready"}},
									{Type: "empty", Title: "No warnings", Text: "Everything looks good"},
								},
							},
							{
								Type:      "form",
								Title:     "Tune Pool",
								Text:      "Update connection pool parameters",
								Badge:     "Apply",
								Command:   "submitForm",
								Confirm:   "Apply new pool size?",
								Arguments: json.RawMessage(`{"cluster":"prod"}`),
								Fields: []UIFormField{
									{Name: "host", Label: "Host", Kind: "text", Placeholder: "127.0.0.1", DefaultValue: json.RawMessage(`"localhost"`)},
									{Name: "maxConns", Label: "Max Conns", Kind: "number", DefaultValue: json.RawMessage(`32`)},
									{Name: "mode", Label: "Mode", Kind: "select", DefaultValue: json.RawMessage(`"rw"`), Options: []UIFormOption{{Label: "Read/Write", Value: "rw"}, {Label: "Read Only", Value: "ro"}}},
									{Name: "tls", Label: "Enable TLS", Kind: "switch", DefaultValue: json.RawMessage(`true`)},
								},
							},
						},
					},
				},
			},
		},
	}
	m.Contributes.Panels = []Panel{{ID: "main", Title: "Main", Body: richTree}}
	m.Contributes.Pages = []Page{{ID: "overview", Title: "Overview", Body: &richTree}}
	if err := ValidateManifest(m); err != nil {
		t.Fatalf("expected rich v2 manifest to validate, got: %v", err)
	}
	raw, err := json.Marshal(m)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	parsed, err := ParseManifest(raw)
	if err != nil {
		t.Fatalf("ParseManifest: %v", err)
	}
	if err := ValidateManifest(parsed); err != nil {
		t.Fatalf("round-trip ValidateManifest: %v", err)
	}
}

func TestValidateManifestRejectsInvalidUIV2Nodes(t *testing.T) {
	cases := []struct {
		name string
		node UINode
	}{
		{"text with badge", UINode{Type: "text", Text: "hi", Badge: "bad"}},
		{"text with tone", UINode{Type: "text", Text: "hi", Tone: "info"}},
		{"button with children", UINode{Type: "button", Command: "run", Children: []UINode{{Type: "text"}}}},
		{"button confirm too long", UINode{Type: "button", Command: "run", Confirm: strings.Repeat("a", 513)}},
		{"alert invalid tone", UINode{Type: "alert", Text: "hi", Tone: "critical"}},
		{"split empty children", UINode{Type: "split"}},
		{"split three children", UINode{Type: "split", Children: []UINode{{Type: "text"}, {Type: "text"}, {Type: "text"}}}},
		{"tabs empty children", UINode{Type: "tabs"}},
		{"progress missing percent", UINode{Type: "progress", Title: "P"}},
		{"progress out of range", UINode{Type: "progress", Percent: floatPtr(101)}},
		{"progress negative", UINode{Type: "progress", Percent: floatPtr(-0.1)}},
		{"code invalid language", UINode{Type: "code", Text: "x", Language: "rust"}},
		{"diff oversized before", UINode{Type: "diff", Before: strings.Repeat("x", 16385), After: "y"}},
		{"log over 200 lines", UINode{Type: "log", Lines: make([]string, 201)}},
		{"key-value empty label", UINode{Type: "key-value", Items: []UIKeyValueItem{{Label: " ", Value: "1"}}}},
		{"form undeclared command", UINode{Type: "form", Command: "missing", Fields: []UIFormField{{Name: "a", Label: "A", Kind: "text"}}}},
		{"form non-object base arguments", UINode{Type: "form", Command: "submitForm", Arguments: json.RawMessage(`[1,2]`)}},
		{"form duplicate field", UINode{Type: "form", Command: "submitForm", Fields: []UIFormField{
			{Name: "dup", Label: "One", Kind: "text"},
			{Name: "dup", Label: "Two", Kind: "text"},
		}}},
		{"form select without options", UINode{Type: "form", Command: "submitForm", Fields: []UIFormField{
			{Name: "mode", Label: "Mode", Kind: "select"},
		}}},
		{"form text with options", UINode{Type: "form", Command: "submitForm", Fields: []UIFormField{
			{Name: "host", Label: "Host", Kind: "text", Options: []UIFormOption{{Label: "A", Value: "a"}}},
		}}},
		{"form object default value", UINode{Type: "form", Command: "submitForm", Fields: []UIFormField{
			{Name: "host", Label: "Host", Kind: "text", DefaultValue: json.RawMessage(`{"nested":true}`)},
		}}},
		{"card with command", UINode{Type: "card", Title: "C", Command: "run"}},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			m := v2Manifest()
			m.Contributes.Panels = []Panel{{ID: "main", Title: "Main", Body: tc.node}}
			if err := ValidateManifest(m); err == nil {
				t.Fatalf("expected error for %s, got nil", tc.name)
			}
		})
	}
}

func TestValidateManifestExpandedSettingsSlotsAndWorkbenchContributions(t *testing.T) {
	m := v2Manifest(
		PagesPermission,
		PageCustomHTMLPermission,
		QueryEditorActionsPermission,
		DataGridCellRenderersPermission,
		StatusBarWidgetsPermission,
	)
	m.Window = &Window{Entry: "index.html"}
	slots := []string{
		SettingsSlotAppearanceBackground,
		SettingsSlotAIProvidersExtra,
		SettingsSlotEditorFormatting,
		SettingsSlotSecurityAudit,
		SettingsSlotDiagnosticsTools,
	}
	for i, slot := range slots {
		pageID := "page" + string(rune('a'+i))
		m.Contributes.Pages = append(m.Contributes.Pages, Page{
			ID:    pageID,
			Title: "Page",
			Body:  &UINode{Type: "text", Text: "ok"},
		})
		m.Contributes.SettingsSections = append(m.Contributes.SettingsSections, SettingsSection{
			ID:   "sec" + string(rune('a'+i)),
			Slot: slot,
			Page: pageID,
		})
	}
	m.Contributes.QueryEditorActions = []QueryEditorAction{{
		ID:               "fmt",
		Title:            "Format SQL",
		Description:      "Pretty-print query",
		Command:          "run",
		Dialects:         []string{"mysql", "postgres"},
		RequireSelection: true,
		Mode:             "replace-selection",
	}}
	m.Contributes.DataGridCellRenderers = []DataGridCellRenderer{{
		ID:          "jwt",
		Title:       "Decode JWT",
		Description: "Inspect JWT claims",
		Command:     "run",
		FormatHints: []string{"jwt", "application/json"},
	}}
	m.Contributes.StatusBarWidgets = []StatusBarWidget{
		{
			ID:             "lag",
			Title:          "Replica Lag",
			Command:        "run",
			RefreshSeconds: intPtr(15),
			Target:         &LaunchTarget{Type: "page", Page: "pagea"},
			Order:          10,
		},
		{
			ID:      "win",
			Title:   "Open Monitor",
			Command: "run",
			Target:  &LaunchTarget{Type: "window"},
		},
	}

	if err := ValidateManifest(m); err != nil {
		t.Fatalf("expected valid workbench contributions: %v", err)
	}

	// Reject unknown settings slot.
	badSlot := m
	clonedContributes := *m.Contributes
	clonedContributes.SettingsSections = []SettingsSection{{ID: "x", Slot: "appearance.unknown", Page: "pagea"}}
	badSlot.Contributes = &clonedContributes
	if err := ValidateManifest(badSlot); err == nil {
		t.Fatal("expected unknown settings slot to fail")
	}

	// Reject statusBarWidget refreshSeconds out of 5..3600 range.
	badRefresh := m
	badRefreshContributes := *m.Contributes
	badRefreshContributes.StatusBarWidgets = []StatusBarWidget{{ID: "lag", Title: "Lag", Command: "run", RefreshSeconds: intPtr(0)}}
	badRefresh.Contributes = &badRefreshContributes
	if err := ValidateManifest(badRefresh); err == nil {
		t.Fatal("expected refreshSeconds=0 to fail")
	}
}
