//go:build windows

package app

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

type installedShortcutFixture struct {
	scriptPath    string
	appData       string
	startMenuPath string
	desktopPath   string
	oldExePath    string
	newExePath    string
	newInstallDir string
}

func newInstalledShortcutFixture(t *testing.T, powerShell string) installedShortcutFixture {
	t.Helper()
	scriptPath, err := filepath.Abs(filepath.Join("..", "..", "build", "windows", "apply-brand-icon.ps1"))
	if err != nil {
		t.Fatalf("resolve apply-brand-icon.ps1: %v", err)
	}
	root := windowsCanonicalFixtureDirectory(t)
	userProfile := filepath.Join(root, "users", "alice")
	appData := filepath.Join(userProfile, "AppData", "Roaming")
	gonaviDir := filepath.Join(userProfile, ".gonavi")
	oldInstallDir := filepath.Join(root, "old-install")
	newInstallDir := filepath.Join(root, "new-install")
	startMenuDir := filepath.Join(root, "common-programs")
	desktopDir := filepath.Join(root, "common-desktop")
	for _, directory := range []string{appData, gonaviDir, oldInstallDir, newInstallDir, startMenuDir, desktopDir} {
		if err := os.MkdirAll(directory, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	oldExePath := filepath.Join(oldInstallDir, "GoNavi.exe")
	newExePath := filepath.Join(newInstallDir, "GoNavi.exe")
	for _, executable := range []string{oldExePath, newExePath} {
		if err := os.WriteFile(executable, []byte("test"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return installedShortcutFixture{
		scriptPath:    scriptPath,
		appData:       appData,
		startMenuPath: filepath.Join(startMenuDir, "GoNavi.lnk"),
		desktopPath:   filepath.Join(desktopDir, "GoNavi.lnk"),
		oldExePath:    oldExePath,
		newExePath:    newExePath,
		newInstallDir: newInstallDir,
	}
}

func runInstalledShortcutFixture(t *testing.T, powerShell string, fixture installedShortcutFixture, ensureDesktop bool) {
	t.Helper()
	args := []string{
		"-NoProfile",
		"-NonInteractive",
		"-ExecutionPolicy", "Bypass",
		"-File", fixture.scriptPath,
		"-ApplicationDataFolder", fixture.appData + `\.`,
		"-StartMenuShortcut", fixture.startMenuPath,
		"-DesktopShortcut", fixture.desktopPath,
		"-ExpectedTarget", fixture.newExePath,
	}
	if ensureDesktop {
		args = append(args, "-EnsureDesktopShortcut")
	}
	cmd := exec.Command(powerShell, args...)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("apply-brand-icon.ps1 failed: %v\n%s", err, out)
	}
}

func readTestWindowsShortcutTargetAndWorkingDirectory(t *testing.T, powerShell, shortcutPath string) (string, string) {
	t.Helper()
	script := `
$ErrorActionPreference = 'Stop'
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($env:TEST_LNK_PATH)
Write-Output ([string]$shortcut.TargetPath)
Write-Output ([string]$shortcut.WorkingDirectory)
`
	cmd := exec.Command(powerShell, "-NoProfile", "-NonInteractive", "-Command", script)
	cmd.Env = append(os.Environ(), "TEST_LNK_PATH="+shortcutPath)
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("read shortcut %s: %v\n%s", shortcutPath, err, out)
	}
	lines := strings.Split(strings.ReplaceAll(strings.TrimSpace(string(out)), "\r\n", "\n"), "\n")
	if len(lines) < 2 {
		t.Fatalf("unexpected shortcut readback for %s: %q", shortcutPath, out)
	}
	return strings.TrimSpace(lines[0]), strings.TrimSpace(lines[1])
}

func TestApplyBrandIconScriptRepairsInstalledShortcuts(t *testing.T) {
	powerShell, err := exec.LookPath("powershell.exe")
	if err != nil {
		t.Skip("powershell.exe is unavailable")
	}

	t.Run("retargets_existing_shortcuts_in_place", func(t *testing.T) {
		fixture := newInstalledShortcutFixture(t, powerShell)
		createTestWindowsShortcut(t, powerShell, fixture.startMenuPath, fixture.oldExePath, fixture.oldExePath+",0")
		createTestWindowsShortcut(t, powerShell, fixture.desktopPath, fixture.oldExePath, fixture.oldExePath+",0")
		desktopBefore := windowsTestFileIdentity(t, fixture.desktopPath)
		startMenuBefore := windowsTestFileIdentity(t, fixture.startMenuPath)

		runInstalledShortcutFixture(t, powerShell, fixture, true)

		for _, shortcutPath := range []string{fixture.startMenuPath, fixture.desktopPath} {
			target, workingDirectory := readTestWindowsShortcutTargetAndWorkingDirectory(t, powerShell, shortcutPath)
			if !strings.EqualFold(target, fixture.newExePath) {
				t.Fatalf("shortcut %s target = %q, want %q", shortcutPath, target, fixture.newExePath)
			}
			if !strings.EqualFold(workingDirectory, fixture.newInstallDir) {
				t.Fatalf("shortcut %s working directory = %q, want %q", shortcutPath, workingDirectory, fixture.newInstallDir)
			}
		}
		desktopAfter := windowsTestFileIdentity(t, fixture.desktopPath)
		if !os.SameFile(desktopBefore, desktopAfter) {
			t.Fatal("desktop shortcut identity changed while retargeting the new install directory")
		}
		startMenuAfter := windowsTestFileIdentity(t, fixture.startMenuPath)
		if !os.SameFile(startMenuBefore, startMenuAfter) {
			t.Fatal("start menu shortcut identity changed while retargeting the new install directory")
		}
	})

	t.Run("recreates_missing_shortcuts_when_enabled", func(t *testing.T) {
		fixture := newInstalledShortcutFixture(t, powerShell)
		runInstalledShortcutFixture(t, powerShell, fixture, true)
		for _, shortcutPath := range []string{fixture.startMenuPath, fixture.desktopPath} {
			target, _ := readTestWindowsShortcutTargetAndWorkingDirectory(t, powerShell, shortcutPath)
			if !strings.EqualFold(target, fixture.newExePath) {
				t.Fatalf("recreated shortcut %s target = %q, want %q", shortcutPath, target, fixture.newExePath)
			}
		}
	})

	t.Run("does_not_recreate_missing_desktop_without_switch", func(t *testing.T) {
		fixture := newInstalledShortcutFixture(t, powerShell)
		runInstalledShortcutFixture(t, powerShell, fixture, false)
		if _, err := os.Stat(fixture.desktopPath); !os.IsNotExist(err) {
			t.Fatalf("desktop shortcut must remain absent without INSTALLDESKTOPSHORTCUT=1: err=%v", err)
		}
		target, _ := readTestWindowsShortcutTargetAndWorkingDirectory(t, powerShell, fixture.startMenuPath)
		if !strings.EqualFold(target, fixture.newExePath) {
			t.Fatalf("start menu shortcut target = %q, want %q", target, fixture.newExePath)
		}
	})

	t.Run("leaves_desktop_shortcut_untouched_without_switch", func(t *testing.T) {
		fixture := newInstalledShortcutFixture(t, powerShell)
		createTestWindowsShortcut(t, powerShell, fixture.desktopPath, fixture.oldExePath, fixture.oldExePath+",0")
		runInstalledShortcutFixture(t, powerShell, fixture, false)
		target, _ := readTestWindowsShortcutTargetAndWorkingDirectory(t, powerShell, fixture.desktopPath)
		if !strings.EqualFold(target, fixture.oldExePath) {
			t.Fatalf("desktop shortcut changed while INSTALLDESKTOPSHORTCUT=0: %q", target)
		}
	})
}
