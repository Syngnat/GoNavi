package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestGeneratePatchedWorkspacePatchesAndCompilesWailsV3W32ForWindows(t *testing.T) {
	repoRoot, err := filepath.Abs(filepath.Join("..", ".."))
	if err != nil {
		t.Fatalf("resolve repo root: %v", err)
	}
	wailsDir, err := resolveWailsModuleDir("go", repoRoot)
	if err != nil {
		t.Fatalf("resolveWailsModuleDir: %v", err)
	}

	// Verify the upstream v3.1.0 bug is genuinely present before patching so this
	// test catches future upstream fixes instead of silently carrying dead patches.
	rawScreen, err := os.ReadFile(filepath.Join(wailsDir, "pkg", "w32", "screen.go"))
	if err != nil {
		t.Fatalf("read upstream screen.go: %v", err)
	}
	if strings.Contains(string(rawScreen), "HasGetDPIForMonitorFunc()") {
		t.Fatalf("upstream pkg/w32/screen.go already guards GetDPIForMonitor; update or retire the Win7 patcher")
	}

	outDir := t.TempDir()
	goWorkPath, err := generatePatchedWorkspace(repoRoot, wailsDir, outDir)
	if err != nil {
		t.Fatalf("generatePatchedWorkspace: %v", err)
	}

	workBytes, err := os.ReadFile(goWorkPath)
	if err != nil {
		t.Fatalf("read go.work: %v", err)
	}
	if !strings.Contains(string(workBytes), "replace github.com/wailsapp/wails/v3 =>") {
		t.Fatalf("unexpected go.work content:\n%s", string(workBytes))
	}

	patchedRoot := filepath.Join(outDir, "wails-v3")
	patchedScreen, err := os.ReadFile(filepath.Join(patchedRoot, "pkg", "w32", "screen.go"))
	if err != nil {
		t.Fatalf("read patched screen.go: %v", err)
	}
	if !strings.Contains(string(patchedScreen), "if HasGetDPIForMonitorFunc()") {
		t.Fatalf("patched screen.go missing HasGetDPIForMonitorFunc guard")
	}

	patchedUser32, err := os.ReadFile(filepath.Join(patchedRoot, "pkg", "w32", "user32.go"))
	if err != nil {
		t.Fatalf("read patched user32.go: %v", err)
	}
	if !strings.Contains(string(patchedUser32), "if procSetWindowCompositionAttribute.Find() == nil") {
		t.Fatalf("patched user32.go missing Find() guard for SetWindowCompositionAttribute")
	}
	if !strings.Contains(string(patchedUser32), "if !HasGetDpiForWindowFunc()") {
		t.Fatalf("patched user32.go missing HasGetDpiForWindowFunc guard")
	}

	patchedDwm, err := os.ReadFile(filepath.Join(patchedRoot, "pkg", "w32", "dwmapi.go"))
	if err != nil {
		t.Fatalf("read patched dwmapi.go: %v", err)
	}
	if !strings.Contains(string(patchedDwm), "0x80263001") {
		t.Fatalf("patched dwmapi.go missing DWM_E_COMPOSITIONDISABLED guard")
	}

	// Verify both main-module packages and the patched wails/v3 module resolve and
	// compile cleanly for Windows amd64 via GOWORK.
	listCmd := exec.Command("go", "list", "./shared/i18n")
	listCmd.Dir = repoRoot
	listCmd.Env = append(os.Environ(), "GOWORK="+goWorkPath)
	if out, err := listCmd.CombinedOutput(); err != nil {
		t.Fatalf("go list ./shared/i18n with GOWORK=%s failed: %v\n%s", goWorkPath, err, string(out))
	}

	buildCmd := exec.Command("go", "build", "github.com/wailsapp/wails/v3/pkg/w32", "github.com/wailsapp/wails/v3/pkg/application")
	buildCmd.Dir = repoRoot
	buildCmd.Env = append(os.Environ(),
		"GOWORK="+goWorkPath,
		"GOOS=windows",
		"GOARCH=amd64",
		"CGO_ENABLED=0",
	)
	if out, err := buildCmd.CombinedOutput(); err != nil {
		t.Fatalf("go build with GOWORK=%s failed: %v\n%s", goWorkPath, err, string(out))
	}
}

func TestApplyPatchSpecFailsWhenUpstreamChanges(t *testing.T) {
	_, err := applyPatchSpec("pkg/w32/screen.go", []byte("package w32\n"), []patchReplacement{
		{old: "not-present", new: "replacement"},
	})
	if err == nil {
		t.Fatal("expected error when upstream snippet is missing, got nil")
	}
}
