package plugin

import (
	"errors"
	"fmt"
	"regexp"
	"strings"
)

// Settings slots beyond appearance.background stay host-owned positions in the settings center.
const (
	SettingsSlotAIProvidersExtra = "ai.providers.extra"
	SettingsSlotEditorFormatting = "editor.formatting"
	SettingsSlotSecurityAudit    = "security.audit"
	SettingsSlotDiagnosticsTools = "diagnostics.tools"
)

// Workbench contribution permissions gate query editor actions, cell renderers and status bar widgets.
const (
	QueryEditorActionsPermission    = "ui.editor-actions"
	DataGridCellRenderersPermission = "ui.datagrid-renderers"
	StatusBarWidgetsPermission      = "ui.statusbar"
)

const (
	maxManifestQueryEditorActions    = 16
	maxManifestDataGridCellRenderers = 16
	maxManifestStatusBarWidgets      = 8
	minStatusBarRefreshSeconds       = 5
	maxStatusBarRefreshSeconds       = 3600
)

var manifestFormatHintPattern = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9._:/+-]{0,63}$`)

func validSettingsSlot(slot string) bool {
	switch slot {
	case SettingsSlotAppearanceBackground,
		SettingsSlotAIProvidersExtra,
		SettingsSlotEditorFormatting,
		SettingsSlotSecurityAudit,
		SettingsSlotDiagnosticsTools:
		return true
	default:
		return false
	}
}

func validateManifestQueryEditorActions(m Manifest, permissions, commands map[string]bool) error {
	actions := manifestContributions(m).QueryEditorActions
	if len(actions) == 0 {
		return nil
	}
	if len(actions) > maxManifestQueryEditorActions {
		return errors.New("too many query editor actions")
	}
	if !permissions[QueryEditorActionsPermission] {
		return fmt.Errorf("query editor actions require the %s permission", QueryEditorActionsPermission)
	}
	seen := make(map[string]bool, len(actions))
	for _, action := range actions {
		if !manifestLocalIDPattern.MatchString(action.ID) || seen[action.ID] ||
			!validManifestText(action.Title, 256) || len(action.Description) > 4096 || strings.ContainsRune(action.Description, 0) {
			return errors.New("invalid or duplicate query editor action")
		}
		seen[action.ID] = true
		if !commands[action.Command] {
			return errors.New("query editor action references an undeclared command")
		}
		switch action.Mode {
		case "", "replace-selection", "inspect-result":
		default:
			return errors.New("unsupported query editor action mode")
		}
		if len(action.Dialects) > 32 {
			return errors.New("too many query editor action dialects")
		}
		dialects := make(map[string]bool, len(action.Dialects))
		for _, dialect := range action.Dialects {
			if !manifestConnectionTypePattern.MatchString(dialect) || dialects[dialect] {
				return errors.New("invalid or duplicate query editor action dialect")
			}
			dialects[dialect] = true
		}
	}
	return nil
}

func validateManifestDataGridCellRenderers(m Manifest, permissions, commands map[string]bool) error {
	renderers := manifestContributions(m).DataGridCellRenderers
	if len(renderers) == 0 {
		return nil
	}
	if len(renderers) > maxManifestDataGridCellRenderers {
		return errors.New("too many datagrid cell renderers")
	}
	if !permissions[DataGridCellRenderersPermission] {
		return fmt.Errorf("datagrid cell renderers require the %s permission", DataGridCellRenderersPermission)
	}
	seen := make(map[string]bool, len(renderers))
	for _, renderer := range renderers {
		if !manifestLocalIDPattern.MatchString(renderer.ID) || seen[renderer.ID] ||
			!validManifestText(renderer.Title, 256) || len(renderer.Description) > 4096 || strings.ContainsRune(renderer.Description, 0) {
			return errors.New("invalid or duplicate datagrid cell renderer")
		}
		seen[renderer.ID] = true
		if !commands[renderer.Command] {
			return errors.New("datagrid cell renderer references an undeclared command")
		}
		if len(renderer.FormatHints) > 32 {
			return errors.New("too many datagrid cell renderer format hints")
		}
		hints := make(map[string]bool, len(renderer.FormatHints))
		for _, hint := range renderer.FormatHints {
			if !manifestFormatHintPattern.MatchString(hint) || hints[hint] {
				return errors.New("invalid or duplicate datagrid cell renderer format hint")
			}
			hints[hint] = true
		}
	}
	return nil
}

func validateManifestStatusBarWidgets(m Manifest, permissions, commands map[string]bool) error {
	contributes := manifestContributions(m)
	widgets := contributes.StatusBarWidgets
	if len(widgets) == 0 {
		return nil
	}
	if len(widgets) > maxManifestStatusBarWidgets {
		return errors.New("too many status bar widgets")
	}
	if !permissions[StatusBarWidgetsPermission] {
		return fmt.Errorf("status bar widgets require the %s permission", StatusBarWidgetsPermission)
	}
	pages := make(map[string]bool, len(contributes.Pages))
	for _, page := range contributes.Pages {
		pages[page.ID] = true
	}
	seen := make(map[string]bool, len(widgets))
	for _, widget := range widgets {
		if !manifestLocalIDPattern.MatchString(widget.ID) || seen[widget.ID] || !validManifestText(widget.Title, 256) {
			return errors.New("invalid or duplicate status bar widget")
		}
		seen[widget.ID] = true
		if !commands[widget.Command] {
			return errors.New("status bar widget references an undeclared command")
		}
		if widget.RefreshSeconds != nil && (*widget.RefreshSeconds < minStatusBarRefreshSeconds || *widget.RefreshSeconds > maxStatusBarRefreshSeconds) {
			return errors.New("status bar widget refreshSeconds out of range")
		}
		if widget.Order < minNavigationOrder || widget.Order > maxNavigationOrder {
			return errors.New("status bar widget order exceeds limit")
		}
		if widget.Target == nil {
			continue
		}
		if widget.Target.View != "" {
			return errors.New("unsupported status bar widget target")
		}
		switch widget.Target.Type {
		case "window":
			if m.Window == nil {
				return errors.New("window status bar widget target requires a window")
			}
			if widget.Target.Page != "" {
				return errors.New("window status bar widget target cannot declare a page")
			}
		case "page":
			if !permissions[PagesPermission] {
				return fmt.Errorf("page status bar widget target requires the %s permission", PagesPermission)
			}
			if !pages[widget.Target.Page] {
				return errors.New("status bar widget references an undeclared page")
			}
		default:
			return errors.New("unsupported status bar widget target")
		}
	}
	return nil
}
