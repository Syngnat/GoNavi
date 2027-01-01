package plugin

import (
	"fmt"
	"regexp"
	"strings"
)

// Workbench contribution permissions gate query editor actions, cell renderers and status bar widgets.
const (
	QueryEditorActionsPermission    = "ui.editor-actions"
	DataGridCellRenderersPermission = "ui.datagrid-renderers"
	StatusBarWidgetsPermission      = "ui.statusbar"
)

// Workbench contribution count and refresh interval limits.
const (
	MaxQueryEditorActions       = 16
	MaxDataGridCellRenderers    = 16
	MaxStatusBarWidgets         = 8
	MinStatusBarRefreshSeconds  = 5
	MaxStatusBarRefreshSeconds  = 3600
	DefaultStatusBarRefreshSecs = 30
)

var formatHintPattern = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9._:/+-]{0,63}$`)

func validateQueryEditorActions(m Manifest, permissions, commands map[string]bool) error {
	actions := m.Contributes.QueryEditorActions
	if len(actions) == 0 {
		return nil
	}
	if len(actions) > MaxQueryEditorActions {
		return fmt.Errorf("too many query editor actions")
	}
	if !permissions[QueryEditorActionsPermission] {
		return fmt.Errorf("query editor actions require the %s permission", QueryEditorActionsPermission)
	}
	seen := make(map[string]bool, len(actions))
	for _, action := range actions {
		if !localIDPattern.MatchString(action.ID) || seen[action.ID] ||
			!validText(action.Title, 256) || len(action.Description) > 4096 || strings.ContainsRune(action.Description, 0) {
			return fmt.Errorf("invalid or duplicate query editor action")
		}
		seen[action.ID] = true
		if !commands[action.Command] {
			return fmt.Errorf("query editor action references an undeclared command")
		}
		switch action.Mode {
		case "", "replace-selection", "inspect-result":
		default:
			return fmt.Errorf("unsupported query editor action mode")
		}
		if len(action.Dialects) > 32 {
			return fmt.Errorf("too many query editor action dialects")
		}
		dialects := make(map[string]bool, len(action.Dialects))
		for _, dialect := range action.Dialects {
			if !connectionTypePattern.MatchString(dialect) || dialects[dialect] {
				return fmt.Errorf("invalid or duplicate query editor action dialect")
			}
			dialects[dialect] = true
		}
	}
	return nil
}

func validateDataGridCellRenderers(m Manifest, permissions, commands map[string]bool) error {
	renderers := m.Contributes.DataGridCellRenderers
	if len(renderers) == 0 {
		return nil
	}
	if len(renderers) > MaxDataGridCellRenderers {
		return fmt.Errorf("too many datagrid cell renderers")
	}
	if !permissions[DataGridCellRenderersPermission] {
		return fmt.Errorf("datagrid cell renderers require the %s permission", DataGridCellRenderersPermission)
	}
	seen := make(map[string]bool, len(renderers))
	for _, renderer := range renderers {
		if !localIDPattern.MatchString(renderer.ID) || seen[renderer.ID] ||
			!validText(renderer.Title, 256) || len(renderer.Description) > 4096 || strings.ContainsRune(renderer.Description, 0) {
			return fmt.Errorf("invalid or duplicate datagrid cell renderer")
		}
		seen[renderer.ID] = true
		if !commands[renderer.Command] {
			return fmt.Errorf("datagrid cell renderer references an undeclared command")
		}
		if len(renderer.FormatHints) > 32 {
			return fmt.Errorf("too many datagrid cell renderer format hints")
		}
		hints := make(map[string]bool, len(renderer.FormatHints))
		for _, hint := range renderer.FormatHints {
			if !formatHintPattern.MatchString(hint) || hints[hint] {
				return fmt.Errorf("invalid or duplicate datagrid cell renderer format hint")
			}
			hints[hint] = true
		}
	}
	return nil
}

func validateStatusBarWidgets(m Manifest, permissions, commands map[string]bool) error {
	widgets := m.Contributes.StatusBarWidgets
	if len(widgets) == 0 {
		return nil
	}
	if len(widgets) > MaxStatusBarWidgets {
		return fmt.Errorf("too many status bar widgets")
	}
	if !permissions[StatusBarWidgetsPermission] {
		return fmt.Errorf("status bar widgets require the %s permission", StatusBarWidgetsPermission)
	}
	pages := make(map[string]bool, len(m.Contributes.Pages))
	for _, page := range m.Contributes.Pages {
		pages[page.ID] = true
	}
	seen := make(map[string]bool, len(widgets))
	for _, widget := range widgets {
		if !localIDPattern.MatchString(widget.ID) || seen[widget.ID] || !validText(widget.Title, 256) {
			return fmt.Errorf("invalid or duplicate status bar widget")
		}
		seen[widget.ID] = true
		if !commands[widget.Command] {
			return fmt.Errorf("status bar widget references an undeclared command")
		}
		if widget.RefreshSeconds != nil && (*widget.RefreshSeconds < MinStatusBarRefreshSeconds || *widget.RefreshSeconds > MaxStatusBarRefreshSeconds) {
			return fmt.Errorf("status bar widget refreshSeconds out of range")
		}
		if widget.Order < MinNavigationOrder || widget.Order > MaxNavigationOrder {
			return fmt.Errorf("status bar widget order exceeds limit")
		}
		if widget.Target == nil {
			continue
		}
		if widget.Target.View != "" {
			return fmt.Errorf("unsupported status bar widget target")
		}
		switch widget.Target.Type {
		case "window":
			if m.Window == nil {
				return fmt.Errorf("window status bar widget target requires a window")
			}
			if widget.Target.Page != "" {
				return fmt.Errorf("window status bar widget target cannot declare a page")
			}
		case "page":
			if !permissions[PagesPermission] {
				return fmt.Errorf("page status bar widget target requires the %s permission", PagesPermission)
			}
			if !pages[widget.Target.Page] {
				return fmt.Errorf("status bar widget references an undeclared page")
			}
		default:
			return fmt.Errorf("unsupported status bar widget target")
		}
	}
	return nil
}
