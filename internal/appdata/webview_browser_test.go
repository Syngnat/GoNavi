package appdata

import (
	"os"
	"path/filepath"
	"testing"
)

func TestResolveWindowsWebviewBrowserPathPriorityAndNestedFixedDir(t *testing.T) {
	tmp := t.TempDir()
	exeDir := filepath.Join(tmp, "app")
	exePath := filepath.Join(exeDir, "GoNavi.exe")
	dataRoot := filepath.Join(tmp, "data")

	// Empty when nothing exists.
	if got := resolveWindowsWebviewBrowserPath("", exePath, dataRoot); got != "" {
		t.Fatalf("expected empty path when no runtime exists, got %q", got)
	}

	// Data-root WebView2Fixed nested archive layout works as fallback.
	dataNested := filepath.Join(dataRoot, "WebView2Fixed", "Microsoft.WebView2.FixedVersionRuntime.109.0.1518.78.x64")
	if err := os.MkdirAll(dataNested, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dataNested, "msedgewebview2.exe"), []byte("stub"), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := resolveWindowsWebviewBrowserPath("", exePath, dataRoot); got != dataNested {
		t.Fatalf("expected data-root nested runtime %q, got %q", dataNested, got)
	}

	// Sibling WebView2Fixed next to GoNavi.exe takes precedence over data root.
	exeFixed := filepath.Join(exeDir, "WebView2Fixed")
	if err := os.MkdirAll(exeFixed, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(exeFixed, "msedgewebview2.exe"), []byte("stub"), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := resolveWindowsWebviewBrowserPath("", exePath, dataRoot); got != exeFixed {
		t.Fatalf("expected exe sibling runtime %q, got %q", exeFixed, got)
	}

	// Explicit env var takes highest precedence.
	envDir := filepath.Join(tmp, "custom-wv2")
	if err := os.MkdirAll(envDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(envDir, "msedgewebview2.exe"), []byte("stub"), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := resolveWindowsWebviewBrowserPath(envDir, exePath, dataRoot); got != envDir {
		t.Fatalf("expected env runtime %q, got %q", envDir, got)
	}
}
