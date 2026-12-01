// Package fileassoc registers per-user Windows file associations for .sql files.
package fileassoc

import (
	"fmt"
	"strings"
)

const (
	// SQLExtension is the SQL file extension registered by GoNavi.
	SQLExtension = ".sql"
	// SQLProgID is GoNavi's Windows ProgID for .sql files.
	SQLProgID = "GoNavi.SQLFile"
	// SQLFileTypeName is the human-readable file type name for .sql files.
	SQLFileTypeName = "SQL File"
	// AppName is the display name shown in Windows Default Apps and Open With menus.
	AppName = "GoNavi"
	// AppDescription describes GoNavi in Windows Default Apps registration.
	AppDescription = "Database client"
	// CapabilitiesPath is the HKCU subkey holding GoNavi's Default Programs capabilities.
	CapabilitiesPath = `Software\Syngnat\GoNavi\Capabilities`
)

type registryEntry struct {
	path  string
	name  string
	value string
}

type registryStore interface {
	Get(path, name string) (string, bool)
	Set(path, name, value string) error
}

// windowsExeBaseName extracts the executable filename from either Windows or POSIX
// separators so registry entry tests behave identically on every host OS.
func windowsExeBaseName(exePath string) string {
	trimmed := strings.TrimSpace(exePath)
	if trimmed == "" {
		return ""
	}
	if idx := strings.LastIndexAny(trimmed, `\/`); idx >= 0 {
		trimmed = trimmed[idx+1:]
	}
	if !strings.HasSuffix(strings.ToLower(trimmed), ".exe") {
		return ""
	}
	return trimmed
}

// registryEntries builds the per-user Windows registry keys required for Windows 10/11
// "Open with -> Always" and "Settings -> Default apps" without overwriting HKCU\Software\Classes\.sql (Default).
func registryEntries(exePath string) []registryEntry {
	icon := fmt.Sprintf(`"%s",0`, exePath)
	openCommand := fmt.Sprintf(`"%s" "%%1"`, exePath)
	progIDRoot := `Software\Classes\` + SQLProgID

	entries := []registryEntry{
		{progIDRoot, "", SQLFileTypeName},
		{progIDRoot + `\DefaultIcon`, "", icon},
		{progIDRoot + `\shell\open`, "FriendlyAppName", AppName},
		{progIDRoot + `\shell\open\command`, "", openCommand},
		{`Software\Classes\` + SQLExtension + `\OpenWithProgids`, SQLProgID, ""},
		{CapabilitiesPath, "ApplicationName", AppName},
		{CapabilitiesPath, "ApplicationDescription", AppDescription},
		{CapabilitiesPath + `\FileAssociations`, SQLExtension, SQLProgID},
		{`Software\RegisteredApplications`, AppName, CapabilitiesPath},
	}

	if base := windowsExeBaseName(exePath); base != "" {
		appRoot := `Software\Classes\Applications\` + base
		entries = append(entries,
			registryEntry{appRoot, "FriendlyAppName", AppName},
			registryEntry{appRoot + `\DefaultIcon`, "", icon},
			registryEntry{appRoot + `\SupportedTypes`, SQLExtension, ""},
			registryEntry{appRoot + `\shell\open\command`, "", openCommand},
		)
	}

	return entries
}

func register(store registryStore, exePath string) (bool, error) {
	if strings.ContainsAny(exePath, "\"\r\n") {
		return false, fmt.Errorf("cannot register %q for %s file association", exePath, SQLExtension)
	}
	exePath = strings.TrimSpace(exePath)
	if exePath == "" {
		return false, fmt.Errorf("cannot register %q for %s file association", exePath, SQLExtension)
	}
	changed := false
	for _, entry := range registryEntries(exePath) {
		if current, ok := store.Get(entry.path, entry.name); ok && current == entry.value {
			continue
		}
		if err := store.Set(entry.path, entry.name, entry.value); err != nil {
			return changed, fmt.Errorf("register %s file association: %w", SQLExtension, err)
		}
		changed = true
	}
	return changed, nil
}
