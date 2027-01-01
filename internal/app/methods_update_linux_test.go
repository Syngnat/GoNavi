package app

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestExpectedAssetNameForExecutableUsesBuildVariantForSystemLinuxPath(t *testing.T) {
	previousVariant := AppBuildVariant
	t.Cleanup(func() {
		AppBuildVariant = previousVariant
	})
	AppBuildVariant = "webkit41"

	assetName, err := expectedAssetNameForExecutable("linux", "amd64", "v1.2.6", "/usr/bin/gonavi")
	if err != nil {
		t.Fatalf("expectedAssetNameForExecutable returned error: %v", err)
	}
	want := "GoNavi-1.2.6-Linux-Amd64-WebKit41.tar.gz"
	if assetName != want {
		t.Fatalf("expectedAssetNameForExecutable = %q, want %q", assetName, want)
	}
}

func TestEnsureLinuxUpdateTargetWritableRejectsSystemManagedInstall(t *testing.T) {
	for _, target := range []string{"/usr/bin/gonavi", "/usr/sbin/gonavi", "/bin/gonavi"} {
		err := ensureLinuxUpdateTargetWritable(target)
		if err == nil {
			t.Fatalf("ensureLinuxUpdateTargetWritable(%q) = nil, want error", target)
		}
		var locErr localizedUpdateError
		if !errors.As(err, &locErr) || locErr.key != "app.update.backend.error.install_target_not_writable" {
			t.Fatalf("ensureLinuxUpdateTargetWritable(%q) = %v, want install_target_not_writable", target, err)
		}
		detail, _ := locErr.params["detail"].(string)
		if !strings.Contains(detail, "pacman") {
			t.Fatalf("expected pacman guidance in detail, got %q", detail)
		}
	}
}

func TestEnsureLinuxUpdateTargetWritableAllowsUserWritableDirectory(t *testing.T) {
	dir := t.TempDir()
	target := filepath.Join(dir, "gonavi")
	if err := os.WriteFile(target, []byte("bin"), 0o755); err != nil {
		t.Fatalf("write fake binary: %v", err)
	}
	if err := ensureLinuxUpdateTargetWritable(target); err != nil {
		t.Fatalf("ensureLinuxUpdateTargetWritable(%q) unexpected error: %v", target, err)
	}
}

func TestBuildLinuxScriptFallsBackToReleaseDesktopBinaryName(t *testing.T) {
	script := buildLinuxScript(
		"/tmp/GoNavi/updates/1.2.6/GoNavi-1.2.6-Linux-Amd64-WebKit41.tar.gz",
		"/home/user/.local/bin/gonavi",
		"/tmp/GoNavi/updates",
		"/tmp/GoNavi/updates/1.2.6/.gonavi-update-linux-1.2.6",
		"/tmp/GoNavi/updates/1.2.6/update.log",
		12345,
	)
	if !strings.Contains(script, `NEWBIN=$(find "$UPDATE_TMP_DIR" -maxdepth 2 -type f -name "gonavi-build-linux-*" | head -n 1)`) {
		t.Fatalf("buildLinuxScript missing gonavi-build-linux-* fallback:\n%s", script)
	}
}
