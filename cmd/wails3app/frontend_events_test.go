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

	queueStartupOpenFiles([]string{`/tmp/Query.sql`}, true)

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

	// Simulate frontendReady having drained pendingOpenFiles.
	pendingMu.Lock()
	frontendReady = true
	pendingOpenFiles = nil
	pendingMu.Unlock()

	// Subsequent reopen of the same path after cold-start consumption is allowed.
	if ready := queueOrOpenNativeFiles(nil, []string{`/tmp/Query.sql`}, true); !ready {
		t.Fatal("expected ready=true after frontendReady")
	}
}
