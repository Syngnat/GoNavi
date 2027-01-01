package plugin

import "encoding/json"

// APIVersion is the supported GoNavi plugin wire protocol version.
const APIVersion = 1

// Manifest describes an immutable plugin package; the host validates it.
// Icon optionally names the installed-plugin logo: a package-relative raster path
// the host reads without starting the plugin. A plugin without one falls back to
// its first AI provider icon.
type Manifest struct {
	SchemaVersion   int               `json:"schemaVersion"`
	APIVersion      int               `json:"apiVersion"`
	ID              string            `json:"id"`
	Name            string            `json:"name"`
	Version         string            `json:"version"`
	Description     string            `json:"description,omitempty"`
	Author          string            `json:"author,omitempty"`
	License         string            `json:"license,omitempty"`
	Icon            string            `json:"icon,omitempty"`
	MinHostVersion  string            `json:"minHostVersion,omitempty"`
	Permissions     []string          `json:"permissions"`
	PermissionNotes map[string]string `json:"permissionNotes,omitempty"`
	Requires        []Requirement     `json:"requires,omitempty"`
	Backend         *Backend          `json:"backend,omitempty"`
	Contributes     *Contributions    `json:"contributes,omitempty"`
	Window          *Window           `json:"window,omitempty"`
}

// Requirement declares a plugin dependency rather than an implicit install.
type Requirement struct {
	ID         string `json:"id"`
	MinVersion string `json:"minVersion,omitempty"`
	Optional   bool   `json:"optional,omitempty"`
}

// Backend selects a package-relative entry point for the host platform.
type Backend struct {
	Default   *Entry           `json:"default,omitempty"`
	Platforms map[string]Entry `json:"platforms,omitempty"`
}

// Entry names a native executable or a script with an explicit runtime.
type Entry struct {
	Executable string   `json:"executable"`
	Args       []string `json:"args,omitempty"`
	Runtime    string   `json:"runtime,omitempty"`
}

// Contributions contains only supported declarative extension points.
// Pages and Navigation are host-rendered surfaces that require the ui.pages permission.
type Contributions struct {
	Commands              []Command              `json:"commands,omitempty"`
	Panels                []Panel                `json:"panels,omitempty"`
	DataSources           []DataSource           `json:"dataSources,omitempty"`
	Skills                []Skill                `json:"skills,omitempty"`
	AIProviders           []AIProvider           `json:"aiProviders,omitempty"`
	Exporters             []Exporter             `json:"exporters,omitempty"`
	Pages                 []Page                 `json:"pages,omitempty"`
	Navigation            []Navigation           `json:"navigation,omitempty"`
	ConnectionActions     []ConnectionAction     `json:"connectionActions,omitempty"`
	Sidebar               []SidebarGroup         `json:"sidebar,omitempty"`
	Views                 []View                 `json:"views,omitempty"`
	Keybindings           []Keybinding           `json:"keybindings,omitempty"`
	SettingsSections      []SettingsSection      `json:"settingsSections,omitempty"`
	QueryEditorActions    []QueryEditorAction    `json:"queryEditorActions,omitempty"`
	DataGridCellRenderers []DataGridCellRenderer `json:"dataGridCellRenderers,omitempty"`
	StatusBarWidgets      []StatusBarWidget      `json:"statusBarWidgets,omitempty"`
}

// QueryEditorAction declares a plugin command exposed in the SQL/query editor.
// Non-empty declarations require the ui.editor-actions permission.
type QueryEditorAction struct {
	ID               string   `json:"id"`
	Title            string   `json:"title"`
	Description      string   `json:"description,omitempty"`
	Command          string   `json:"command"`
	Dialects         []string `json:"dialects,omitempty"`
	RequireSelection bool     `json:"requireSelection,omitempty"`
	Mode             string   `json:"mode,omitempty"`
}

// DataGridCellRenderer declares a plugin command that formats or previews grid cells.
// Non-empty declarations require the ui.datagrid-renderers permission.
type DataGridCellRenderer struct {
	ID          string   `json:"id"`
	Title       string   `json:"title"`
	Description string   `json:"description,omitempty"`
	Command     string   `json:"command"`
	FormatHints []string `json:"formatHints,omitempty"`
}

// StatusBarWidget declares a live status bar widget backed by a declared command.
// Non-empty declarations require the ui.statusbar permission.
type StatusBarWidget struct {
	ID             string        `json:"id"`
	Title          string        `json:"title"`
	Command        string        `json:"command"`
	RefreshSeconds *int          `json:"refreshSeconds,omitempty"`
	Target         *LaunchTarget `json:"target,omitempty"`
	Order          int           `json:"order,omitempty"`
}

// SettingsSection declares a plugin page embedded in a host-owned settings slot.
// The host keeps the slot position and fallback entry, so the setting stays in the
// same place whether or not a plugin provides it.
type SettingsSection struct {
	ID          string `json:"id"`
	Slot        string `json:"slot"`
	Page        string `json:"page"`
	Title       string `json:"title,omitempty"`
	Description string `json:"description,omitempty"`
	Order       int    `json:"order,omitempty"`
}

// Keybinding opens a declared page or window from a host-wide shortcut.
// Keys use CmdOrCtrl/Ctrl/Cmd/Alt/Shift plus one main key, e.g.
// "CmdOrCtrl+Shift+T".
type Keybinding struct {
	ID     string       `json:"id"`
	Title  string       `json:"title"`
	Keys   string       `json:"keys"`
	Target LaunchTarget `json:"target"`
}

// View docks one declared page to a host surface. Version one supports the
// right-hand workbench dock ("right"); the page keeps the page bridge.
type View struct {
	ID       string `json:"id"`
	Title    string `json:"title"`
	Page     string `json:"page"`
	Location string `json:"location"`
	Icon     string `json:"icon,omitempty"`
	Order    int    `json:"order,omitempty"`
}

// SidebarGroup declares one expandable group in the host's left connection
// tree. The group's children come from ListCommand at runtime; the manifest
// itself declares no node content. Requires the ui.sidebar permission.
type SidebarGroup struct {
	ID          string        `json:"id"`
	Title       string        `json:"title"`
	Icon        string        `json:"icon,omitempty"`
	ListCommand string        `json:"listCommand"`
	EmptyText   string        `json:"emptyText,omitempty"`
	Open        *LaunchTarget `json:"open,omitempty"`
	Order       int           `json:"order,omitempty"`
}

// ConnectionAction is a generic connection/database/collection context-menu
// contribution. The host renders the target surface and owns the launch context.
type ConnectionAction struct {
	ID              string       `json:"id"`
	Title           string       `json:"title"`
	Description     string       `json:"description,omitempty"`
	ConnectionTypes []string     `json:"connectionTypes"`
	Scopes          []string     `json:"scopes,omitempty"`
	Target          LaunchTarget `json:"target"`
}

// LaunchTarget selects the window, page or docked view opened for a contribution.
type LaunchTarget struct {
	Type string `json:"type"`
	Page string `json:"page,omitempty"`
	View string `json:"view,omitempty"`
}

// Skill declares an immutable UTF-8 SKILL.md document loaded only on explicit use.
// Skills require ai.skills permission, but do not grant tools, hooks, or system-prompt authority.
type Skill struct {
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	Description string   `json:"description"`
	Entry       string   `json:"entry"`
	Resources   []string `json:"resources,omitempty"`
}

// SkillContent is explicit-load text with its host-authenticated package provenance.
// It is a tool-result resource, not a system instruction or permission grant.
type SkillContent struct {
	PluginID    string `json:"pluginId"`
	SkillID     string `json:"skillId"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Version     string `json:"version"`
	Digest      string `json:"digest"`
	Generation  uint64 `json:"generation"`
	Content     string `json:"content"`
}

// DataSource declares a read-only SQL-family driver using a declared backend command.
// ID is lowercase ASCII, starts with a letter, and is at most 64 characters.
// Dialect is mysql, postgres, or sqlite; DefaultPort zero omits the default.
// ReadOnly must be true, and the manifest must request data.sources permission.
type DataSource struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Dialect     string `json:"dialect"`
	Command     string `json:"command"`
	DefaultPort int    `json:"defaultPort,omitempty"`
	ReadOnly    bool   `json:"readOnly"`
}

// Command describes an invokable command local to one plugin.
type Command struct {
	ID          string          `json:"id"`
	Title       string          `json:"title"`
	Description string          `json:"description,omitempty"`
	InputSchema json.RawMessage `json:"inputSchema,omitempty"`
	Effect      string          `json:"effect,omitempty"`
}

// Panel declares exactly one body: a host-rendered tree or a sandboxed custom HTML
// document that the host only shows in an opaque-origin frame.
type Panel struct {
	ID    string    `json:"id"`
	Title string    `json:"title"`
	Body  UINode    `json:"body"`
	HTML  *PageHTML `json:"html,omitempty"`
}

// UIKeyValueItem describes one row in a declarative key-value node.
type UIKeyValueItem struct {
	Label string `json:"label"`
	Value string `json:"value"`
	Mono  bool   `json:"mono,omitempty"`
}

// UIFormOption describes one selectable choice in a declarative form select field.
type UIFormOption struct {
	Label string `json:"label"`
	Value string `json:"value"`
}

// UIFormField describes one bounded input control in a declarative form node.
type UIFormField struct {
	Name         string          `json:"name"`
	Label        string          `json:"label"`
	Kind         string          `json:"kind"`
	Placeholder  string          `json:"placeholder,omitempty"`
	DefaultValue json.RawMessage `json:"defaultValue,omitempty"`
	Options      []UIFormOption  `json:"options,omitempty"`
}

// UINode describes one bounded declarative UI element.
type UINode struct {
	Type        string                       `json:"type"`
	Text        string                       `json:"text,omitempty"`
	Title       string                       `json:"title,omitempty"`
	Children    []UINode                     `json:"children,omitempty"`
	Command     string                       `json:"command,omitempty"`
	Arguments   json.RawMessage              `json:"arguments,omitempty"`
	Columns     []Column                     `json:"columns,omitempty"`
	Rows        []map[string]json.RawMessage `json:"rows,omitempty"`
	Badge       string                       `json:"badge,omitempty"`
	Tone        string                       `json:"tone,omitempty"`
	Confirm     string                       `json:"confirm,omitempty"`
	DefaultOpen *bool                        `json:"defaultOpen,omitempty"`
	Value       string                       `json:"value,omitempty"`
	Items       []UIKeyValueItem             `json:"items,omitempty"`
	Language    string                       `json:"language,omitempty"`
	Before      string                       `json:"before,omitempty"`
	After       string                       `json:"after,omitempty"`
	Lines       []string                     `json:"lines,omitempty"`
	Percent     *float64                     `json:"percent,omitempty"`
	Fields      []UIFormField                `json:"fields,omitempty"`
}

// Column describes one declarative table column.
type Column struct {
	Key   string `json:"key"`
	Title string `json:"title"`
}

// Window requests a separate plugin UI process, not a host-page script.
type Window struct {
	Entry  string `json:"entry"`
	Title  string `json:"title,omitempty"`
	Width  int    `json:"width,omitempty"`
	Height int    `json:"height,omitempty"`
}

// InitializeParams identifies the host-approved instance and generation.
type InitializeParams struct {
	APIVersion  int             `json:"apiVersion"`
	PluginID    string          `json:"pluginId"`
	Version     string          `json:"version"`
	Generation  uint64          `json:"generation"`
	Config      json.RawMessage `json:"config"`
	HostVersion string          `json:"hostVersion"`
	Locale      string          `json:"locale"`
	Permissions []string        `json:"permissions"`
}

// InvokeParams carries one command and its untrusted JSON arguments.
type InvokeParams struct {
	CommandID string          `json:"commandId"`
	Arguments json.RawMessage `json:"arguments"`
}
