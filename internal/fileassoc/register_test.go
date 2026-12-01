package fileassoc

import (
	"fmt"
	"strings"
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

func (m *memoryRegistry) DeleteValue(path, name string) (bool, error) {
	k := m.key(path, name)
	if _, ok := m.values[k]; !ok {
		return false, nil
	}
	delete(m.values, k)
	m.writes++
	return true, nil
}

func (m *memoryRegistry) DeleteTree(path string) (bool, error) {
	exactPrefix := path + "\x00"
	subPrefix := path + `\`
	deleted := false
	for k := range m.values {
		if strings.HasPrefix(k, exactPrefix) || strings.HasPrefix(k, subPrefix) {
			delete(m.values, k)
			deleted = true
		}
	}
	if deleted {
		m.writes++
	}
	return deleted, nil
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

func TestRegisterCleansUpStalePortableAppKeyWhenRenamed(t *testing.T) {
	store := newMemoryRegistry()
	oldPath := `D:\Tools\GoNavi-1.2.4-Portable.exe`
	newPath := `D:\Tools\GoNavi-1.2.5-Portable.exe`

	if changed, err := register(store, oldPath); err != nil || !changed {
		t.Fatalf("initial register = (%v, %v), want (true, nil)", changed, err)
	}
	if _, ok := store.Get(`Software\Classes\Applications\GoNavi-1.2.4-Portable.exe`, "FriendlyAppName"); !ok {
		t.Fatal("expected old portable Applications key before upgrade")
	}

	changed, err := register(store, newPath)
	if err != nil {
		t.Fatalf("upgrade register failed: %v", err)
	}
	if !changed {
		t.Fatal("expected renamed portable upgrade to report changed=true")
	}
	if _, ok := store.Get(`Software\Classes\Applications\GoNavi-1.2.4-Portable.exe`, "FriendlyAppName"); ok {
		t.Fatal("expected stale portable Applications key to be removed")
	}
	if got, ok := store.Get(`Software\Classes\Applications\GoNavi-1.2.5-Portable.exe\shell\open\command`, ""); !ok || got != fmt.Sprintf(`"%s" "%%1"`, newPath) {
		t.Fatalf("new portable Applications command = (%q, %v)", got, ok)
	}
}

func TestUnregisterRemovesGoNaviEntriesAndPreservesSharedKeys(t *testing.T) {
	store := newMemoryRegistry()
	// Shared keys that belong to other applications must survive unregister.
	_ = store.Set(`Software\Classes\.sql\OpenWithProgids`, "VSCode.sql", "")
	_ = store.Set(`Software\RegisteredApplications`, "OtherSQLTool", `Software\Other\Capabilities`)

	if changed, err := register(store, `D:\Tools\GoNavi-Portable.exe`); err != nil || !changed {
		t.Fatalf("initial register = (%v, %v), want (true, nil)", changed, err)
	}

	changed, err := unregister(store)
	if err != nil {
		t.Fatalf("unregister failed: %v", err)
	}
	if !changed {
		t.Fatal("expected unregister to report changed=true")
	}

	if _, ok := store.Get(`Software\Classes\.sql\OpenWithProgids`, "VSCode.sql"); !ok {
		t.Fatal("unregister removed unrelated OpenWithProgids entry")
	}
	if got, ok := store.Get(`Software\RegisteredApplications`, "OtherSQLTool"); !ok || got != `Software\Other\Capabilities` {
		t.Fatalf("unregister modified unrelated RegisteredApplications entry: (%q, %v)", got, ok)
	}
	if len(store.values) != 2 {
		t.Fatalf("expected only 2 unrelated entries to remain, got %#v", store.values)
	}

	writesBefore := store.writes
	changed, err = unregister(store)
	if err != nil {
		t.Fatalf("second unregister failed: %v", err)
	}
	if changed {
		t.Fatal("expected idempotent second unregister to return changed=false")
	}
	if store.writes != writesBefore {
		t.Fatalf("second unregister modified store %d times, want 0", store.writes-writesBefore)
	}
}
