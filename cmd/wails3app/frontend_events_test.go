//go:build wails3

package main

import (
	"reflect"
	"testing"
)

func resetPendingState(t *testing.T) {
	t.Helper()
	pendingMu.Lock()
	frontendReady = false
	pendingOpenFiles = nil
	startupOpenFiles = nil
	pendingDeepLinks = nil
	pendingMu.Unlock()
	t.Cleanup(func() {
		pendingMu.Lock()
		frontendReady = false
		pendingOpenFiles = nil
		startupOpenFiles = nil
		pendingDeepLinks = nil
		pendingMu.Unlock()
	})
}

func TestSQLFileArgsAcceptsFileURLsAndUppercaseExtension(t *testing.T) {
	got := sqlFileArgs([]string{
		"file:///tmp/orders.sql",
		"/tmp/orders.sql",
		"  inventory.SQL  ",
		"notes.txt",
		"file:///tmp/orders.sql",
	})
	want := []string{"/tmp/orders.sql", "inventory.SQL"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("sqlFileArgs = %#v, want %#v", got, want)
	}
}

func TestOpenedFilePathsIncludesSingleFilename(t *testing.T) {
	got := openedFilePaths("/tmp/orders.sql", nil)
	want := []string{"/tmp/orders.sql"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("openedFilePaths = %#v, want %#v", got, want)
	}
}

func TestOpenedFilePathsMergesFilenameWithOpenedFiles(t *testing.T) {
	got := openedFilePaths(" /tmp/orders.sql ", []string{"/tmp/orders.sql", "/tmp/inventory.sql"})
	want := []string{"/tmp/orders.sql", "/tmp/inventory.sql"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("openedFilePaths = %#v, want %#v", got, want)
	}
}

func TestQueueOrOpenFilesDeduplicatesBeforeReady(t *testing.T) {
	resetPendingState(t)

	queueOrOpenFiles(nil, []string{"a.sql", "a.sql"})
	queueOrOpenFiles(nil, []string{"a.sql", "b.sql"})

	pendingMu.Lock()
	got := append([]string(nil), pendingOpenFiles...)
	pendingMu.Unlock()
	want := []string{"a.sql", "b.sql"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("pendingOpenFiles = %#v, want %#v", got, want)
	}
}

func TestQueueOrDispatchDeepLinkQueuesBeforeReady(t *testing.T) {
	resetPendingState(t)

	queueOrDispatchDeepLink(nil, "gonavi://plugin/install?id=demo")
	queueOrDispatchDeepLink(nil, " gonavi://plugin/install?id=demo ")

	pendingMu.Lock()
	got := append([]string(nil), pendingDeepLinks...)
	pendingMu.Unlock()
	if len(got) != 1 || got[0] != "gonavi://plugin/install?id=demo" {
		t.Fatalf("pendingDeepLinks = %#v", got)
	}
}

func TestQueueOrOpenNativeFilesSkipsColdStartDuplicateThenAllowsReopen(t *testing.T) {
	resetPendingState(t)

	queueStartupOpenFiles([]string{`/tmp/Query.sql`}, "windows")

	// Cold-start ApplicationOpenedWithFile before frontendReady must skip the
	// duplicate startup file, even with different casing on Windows.
	if ready := queueOrOpenNativeFiles(nil, []string{`/tmp/query.SQL`}, true); ready {
		t.Fatal("expected ready=false before frontendReady")
	}
	pendingMu.Lock()
	gotBeforeReady := append([]string(nil), pendingOpenFiles...)
	pendingMu.Unlock()
	if !reflect.DeepEqual(gotBeforeReady, []string{`/tmp/Query.sql`}) {
		t.Fatalf("pendingOpenFiles = %#v, want single startup file", gotBeforeReady)
	}

	markFrontendReadyAndReplay(nil)

	// Subsequent reopen of the same path after cold-start consumption is allowed.
	if ready := queueOrOpenNativeFiles(nil, []string{`/tmp/Query.sql`}, true); !ready {
		t.Fatal("expected ready=true after frontendReady")
	}
}

func TestColdStartWithoutDuplicateEventStillAllowsSubsequentNativeOpen(t *testing.T) {
	tests := []struct {
		name            string
		goos            string
		rawArgs         []string
		reopenPath      string
		caseInsensitive bool
	}{
		{
			name:            "macOS CLI cold start never gets synthetic ApplicationOpenedWithFile",
			goos:            "darwin",
			rawArgs:         []string{"/tmp/query.sql"},
			reopenPath:      "/tmp/query.sql",
			caseInsensitive: false,
		},
		{
			name:            "Windows multi-file cold start skips Wails synthetic event",
			goos:            "windows",
			rawArgs:         []string{`C:\sql\a.sql`, `C:\sql\b.sql`},
			reopenPath:      `C:\sql\a.sql`,
			caseInsensitive: true,
		},
		{
			name:            "Windows mixed-case .Sql skips Wails exact extension match",
			goos:            "windows",
			rawArgs:         []string{`C:\sql\mixed.Sql`},
			reopenPath:      `C:\sql\mixed.Sql`,
			caseInsensitive: true,
		},
		{
			name:            "Windows single .sql whose startup event never arrived clears at frontendReady",
			goos:            "windows",
			rawArgs:         []string{`C:\sql\missed.sql`},
			reopenPath:      `C:\sql\missed.sql`,
			caseInsensitive: true,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			resetPendingState(t)

			queueStartupOpenFiles(tc.rawArgs, tc.goos)
			markFrontendReadyAndReplay(nil)

			if dispatched := queueOrOpenNativeFiles(nil, []string{tc.reopenPath}, tc.caseInsensitive); !dispatched {
				t.Fatalf("expected subsequent native open for %q to dispatch", tc.reopenPath)
			}
		})
	}
}

func TestQueueOrOpenNativeFilesReturnsFalseWhenNothingDispatched(t *testing.T) {
	resetPendingState(t)
	markFrontendReadyAndReplay(nil)

	if dispatched := queueOrOpenNativeFiles(nil, []string{"/tmp/notes.txt"}, false); dispatched {
		t.Fatal("expected non-SQL path to return false even after frontendReady")
	}
}

func TestSyncWindowsSQLFileAssociationSeparatesMSIAndPortable(t *testing.T) {
	t.Run("MSI unregisters HKCU and never writes HKCU", func(t *testing.T) {
		var registeredWith string
		unregistered := false
		syncWindowsSQLFileAssociation(
			true,
			`C:\Program Files\GoNavi\GoNavi.exe`,
			func(exePath string) (bool, error) {
				registeredWith = exePath
				return true, nil
			},
			func() (bool, error) {
				unregistered = true
				return true, nil
			},
		)
		if !unregistered {
			t.Fatal("expected MSI mode to invoke unregisterFn")
		}
		if registeredWith != "" {
			t.Fatalf("expected MSI mode not to register HKCU, got %q", registeredWith)
		}
	})

	t.Run("portable registers HKCU with executable path and never unregisters", func(t *testing.T) {
		const portableExe = `D:\Tools\GoNavi-Portable.exe`
		var registeredWith string
		unregistered := false
		syncWindowsSQLFileAssociation(
			false,
			portableExe,
			func(exePath string) (bool, error) {
				registeredWith = exePath
				return true, nil
			},
			func() (bool, error) {
				unregistered = true
				return true, nil
			},
		)
		if registeredWith != portableExe {
			t.Fatalf("registeredWith = %q, want %q", registeredWith, portableExe)
		}
		if unregistered {
			t.Fatal("expected portable mode not to invoke unregisterFn")
		}
	})
}
