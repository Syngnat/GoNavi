package fileassoc

import (
	"fmt"
	"testing"
)

type memoryRegistry struct {
	values map[string]string
	writes int
}

func newMemoryRegistry() *memoryRegistry {
	return &memoryRegistry{values: make(map[string]string)}
}

func (m *memoryRegistry) key(path, name string) string {
	return path + "\x00" + name
}

func (m *memoryRegistry) Get(path, name string) (string, bool) {
	value, ok := m.values[m.key(path, name)]
	return value, ok
}

func (m *memoryRegistry) Set(path, name, value string) error {
	m.values[m.key(path, name)] = value
	m.writes++
	return nil
}

func TestRegisterSQLFileAssociation(t *testing.T) {
	tests := []struct {
		name     string
		exePath  string
		wantBase string
	}{
		{
			name:     "installed executable",
			exePath:  `C:\Program Files\GoNavi\GoNavi.exe`,
			wantBase: "GoNavi.exe",
		},
		{
			name:     "renamed portable executable",
			exePath:  `D:\Tools\GoNavi-Portable.exe`,
			wantBase: "GoNavi-Portable.exe",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			store := newMemoryRegistry()
			changed, err := register(store, tc.exePath)
			if err != nil {
				t.Fatalf("register failed: %v", err)
			}
			if !changed {
				t.Fatal("expected first register call to report changed=true")
			}

			expected := map[[2]string]string{
				{`Software\Classes\GoNavi.SQLFile`, ""}:                                      SQLFileTypeName,
				{`Software\Classes\GoNavi.SQLFile\DefaultIcon`, ""}:                          fmt.Sprintf(`"%s",0`, tc.exePath),
				{`Software\Classes\GoNavi.SQLFile\shell\open`, "FriendlyAppName"}:            AppName,
				{`Software\Classes\GoNavi.SQLFile\shell\open\command`, ""}:                   fmt.Sprintf(`"%s" "%%1"`, tc.exePath),
				{`Software\Classes\.sql\OpenWithProgids`, SQLProgID}:                         "",
				{CapabilitiesPath, "ApplicationName"}:                                        AppName,
				{CapabilitiesPath, "ApplicationDescription"}:                                 AppDescription,
				{CapabilitiesPath + `\FileAssociations`, SQLExtension}:                       SQLProgID,
				{`Software\RegisteredApplications`, AppName}:                                 CapabilitiesPath,
				{`Software\Classes\Applications\` + tc.wantBase, "FriendlyAppName"}:          AppName,
				{`Software\Classes\Applications\` + tc.wantBase + `\DefaultIcon`, ""}:        fmt.Sprintf(`"%s",0`, tc.exePath),
				{`Software\Classes\Applications\` + tc.wantBase + `\SupportedTypes`, ".sql"}: "",
				{`Software\Classes\Applications\` + tc.wantBase + `\shell\open\command`, ""}: fmt.Sprintf(`"%s" "%%1"`, tc.exePath),
			}
			if len(store.values) != len(expected) {
				t.Fatalf("registered %d entries, want %d: %#v", len(store.values), len(expected), store.values)
			}
			for key, want := range expected {
				got, ok := store.Get(key[0], key[1])
				if !ok || got != want {
					t.Fatalf("entry %v = (%q, %v), want (%q, true)", key, got, ok, want)
				}
			}
			if _, ok := store.Get(`Software\Classes\.sql`, ""); ok {
				t.Fatal("register must not overwrite Software\\Classes\\.sql default value")
			}

			writesBefore := store.writes
			changed, err = register(store, tc.exePath)
			if err != nil {
				t.Fatalf("second register failed: %v", err)
			}
			if changed {
				t.Fatal("expected idempotent second register call to return changed=false")
			}
			if store.writes != writesBefore {
				t.Fatalf("second register wrote %d times, want 0", store.writes-writesBefore)
			}
		})
	}
}

func TestRegisterUpdatesPathsWhenExecutableMoves(t *testing.T) {
	store := newMemoryRegistry()
	oldPath := `C:\Downloads\GoNavi.exe`
	newPath := `C:\Program Files\GoNavi\GoNavi.exe`

	if changed, err := register(store, oldPath); err != nil || !changed {
		t.Fatalf("initial register = (%v, %v), want (true, nil)", changed, err)
	}
	changed, err := register(store, newPath)
	if err != nil {
		t.Fatalf("re-register failed: %v", err)
	}
	if !changed {
		t.Fatal("expected path change to report changed=true")
	}

	for _, key := range [][2]string{
		{`Software\Classes\GoNavi.SQLFile\shell\open\command`, ""},
		{`Software\Classes\Applications\GoNavi.exe\shell\open\command`, ""},
	} {
		got, _ := store.Get(key[0], key[1])
		want := fmt.Sprintf(`"%s" "%%1"`, newPath)
		if got != want {
			t.Fatalf("%v = %q, want %q", key, got, want)
		}
	}
}

func TestRegisterRejectsInvalidPaths(t *testing.T) {
	invalid := []string{
		"",
		"   ",
		`C:\Program Files\"GoNavi"\GoNavi.exe`,
		"C:\\GoNavi\\GoNavi.exe\n",
		"C:\\GoNavi\\GoNavi.exe\r",
	}
	for _, path := range invalid {
		t.Run(fmt.Sprintf("%q", path), func(t *testing.T) {
			store := newMemoryRegistry()
			changed, err := register(store, path)
			if err == nil {
				t.Fatalf("expected error for %q, got changed=%v", path, changed)
			}
			if store.writes != 0 {
				t.Fatalf("invalid path should not write registry, wrote %d", store.writes)
			}
		})
	}
}
