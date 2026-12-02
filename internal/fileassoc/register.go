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
	DeleteValue(path, name string) (bool, error)
	DeleteTree(path string) (bool, error)
}

// parseOpenCommandExePath extracts the executable path from a stored shell open
// command (either quoted `"C:\path\GoNavi.exe" "%1"` or unquoted).
func parseOpenCommandExePath(command string) string {
	trimmed := strings.TrimSpace(command)
	if trimmed == "" {
		return ""
	}
	if strings.HasPrefix(trimmed, `"`) {
		rest := trimmed[1:]
		if end := strings.IndexByte(rest, '"'); end >= 0 {
			return strings.TrimSpace(rest[:end])
		}
		return ""
	}
	if idx := strings.IndexAny(trimmed, " \t"); idx >= 0 {
		return strings.TrimSpace(trimmed[:idx])
	}
	return trimmed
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
	prevCmd, _ := store.Get(`Software\Classes\`+SQLProgID+`\shell\open\command`, "")
	prevBase := windowsExeBaseName(parseOpenCommandExePath(prevCmd))
	nextBase := windowsExeBaseName(exePath)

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
	if prevBase != "" && !strings.EqualFold(prevBase, nextBase) {
		deleted, err := store.DeleteTree(`Software\Classes\Applications\` + prevBase)
		if err != nil {
			return changed, fmt.Errorf("cleanup stale %s application registration: %w", SQLExtension, err)
		}
		if deleted {
			changed = true
		}
	}
	return changed, nil
}

func collectAppRegistrationBases(store registryStore) []string {
	bases := make([]string, 0, 2)
	seen := make(map[string]struct{}, 2)
	addBase := func(base string) {
		if base == "" {
			return
		}
		key := strings.ToLower(base)
		if _, exists := seen[key]; exists {
			return
		}
		seen[key] = struct{}{}
		bases = append(bases, base)
	}

	if prevCmd, ok := store.Get(`Software\Classes\`+SQLProgID+`\shell\open\command`, ""); ok {
		addBase(windowsExeBaseName(parseOpenCommandExePath(prevCmd)))
	}
	addBase("GoNavi.exe")
	return bases
}

func unregister(store registryStore) (bool, error) {
	changed := false
	bases := collectAppRegistrationBases(store)

	valueTargets := [][2]string{
		{`Software\Classes\` + SQLExtension + `\OpenWithProgids`, SQLProgID},
		{`Software\RegisteredApplications`, AppName},
	}
	for _, target := range valueTargets {
		deleted, err := store.DeleteValue(target[0], target[1])
		if err != nil {
			return changed, fmt.Errorf("unregister %s file association: %w", SQLExtension, err)
		}
		if deleted {
			changed = true
		}
	}

	treeTargets := []string{
		`Software\Classes\` + SQLProgID,
		CapabilitiesPath,
	}
	for _, base := range bases {
		treeTargets = append(treeTargets, `Software\Classes\Applications\`+base)
	}
	for _, path := range treeTargets {
		deleted, err := store.DeleteTree(path)
		if err != nil {
			return changed, fmt.Errorf("unregister %s file association: %w", SQLExtension, err)
		}
		if deleted {
			changed = true
		}
	}
	return changed, nil
}
