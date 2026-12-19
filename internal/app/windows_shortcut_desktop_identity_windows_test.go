//go:build windows

package app

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestWindowsShortcutBrandIconPreservesDesktopShortcutIdentity(t *testing.T) {
	powerShell, err := exec.LookPath("powershell.exe")
	if err != nil {
		t.Skip("powershell.exe is unavailable")
	}

	tempDir := windowsCanonicalFixtureDirectory(t)
	targetPath := filepath.Join(tempDir, "install", "GoNavi.exe")
	desktopDirectory := filepath.Join(tempDir, "common-desktop")
	programsDirectory := filepath.Join(tempDir, "common-programs")
	taskbarDirectory := filepath.Join(tempDir, "taskbar")
	for _, directory := range []string{
		filepath.Dir(targetPath),
		desktopDirectory,
		programsDirectory,
		taskbarDirectory,
	} {
		if err := os.MkdirAll(directory, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(targetPath, []byte("test"), 0o644); err != nil {
		t.Fatal(err)
	}
	brandIcon := filepath.Join(tempDir, "gonavi-brand-desktop-identity.ico")
	if err := os.WriteFile(brandIcon, minimalValidWindowsICO(), 0o644); err != nil {
		t.Fatal(err)
	}

	desktopShortcut := filepath.Join(desktopDirectory, "GoNavi.lnk")
	programsShortcut := filepath.Join(programsDirectory, "GoNavi.lnk")
	defaultIcon := targetPath + ",0"
	createTestWindowsShortcut(t, powerShell, desktopShortcut, targetPath, defaultIcon)
	createTestWindowsShortcut(t, powerShell, programsShortcut, targetPath, defaultIcon)
	programsBefore := windowsTestFileIdentity(t, programsShortcut)
	desktopBefore := windowsTestFileIdentity(t, desktopShortcut)

	harness := windowsShortcutRepairPowerShellScript + `
$ErrorActionPreference = 'Stop'
$updated = Set-GoNaviShortcutBrandIcon -TargetPath $env:GONAVI_TEST_TARGET -IconPath $env:GONAVI_TEST_ICON -ShortcutDirectories @($env:GONAVI_TEST_DESKTOP, $env:GONAVI_TEST_PROGRAMS) -TaskbarDirectory $env:GONAVI_TEST_TASKBAR -DesktopDirectories @($env:GONAVI_TEST_DESKTOP)
if ($updated -ne 2) {
    throw ('unexpected updated shortcut count: ' + $updated)
}
`
	scriptPath := filepath.Join(tempDir, "desktop-shortcut-identity-test.ps1")
	if err := os.WriteFile(scriptPath, []byte(strings.ReplaceAll(harness, "\n", "\r\n")), 0o644); err != nil {
		t.Fatal(err)
	}
	command := exec.Command(powerShell, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "RemoteSigned", "-File", scriptPath)
	command.Env = append(os.Environ(),
		"GONAVI_TEST_TARGET="+targetPath,
		"GONAVI_TEST_ICON="+brandIcon,
		"GONAVI_TEST_DESKTOP="+desktopDirectory,
		"GONAVI_TEST_PROGRAMS="+programsDirectory,
		"GONAVI_TEST_TASKBAR="+taskbarDirectory,
		"GONAVI_TEST_ROOT="+tempDir,
	)
	if output, err := command.CombinedOutput(); err != nil {
		t.Fatalf("desktop shortcut identity test failed: %v\n%s", err, output)
	}

	desktopAfter := windowsTestFileIdentity(t, desktopShortcut)
	if !os.SameFile(desktopBefore, desktopAfter) {
		t.Fatal("desktop shortcut file identity changed; brand icon refresh must save in place")
	}
	programsAfter := windowsTestFileIdentity(t, programsShortcut)
	if os.SameFile(programsBefore, programsAfter) {
		t.Fatal("start menu shortcut must still use whole-file replacement to refresh its icon cache")
	}
	wantedIcon := brandIcon + ",0"
	for _, shortcutPath := range []string{desktopShortcut, programsShortcut} {
		gotIcon := readTestWindowsShortcutIconLocation(t, powerShell, shortcutPath)
		if !strings.EqualFold(gotIcon, wantedIcon) {
			t.Fatalf("shortcut %s icon = %q, want %q", shortcutPath, gotIcon, wantedIcon)
		}
	}
}

func TestRestoreGoNaviDesktopShortcutStateKeepsExistingFileIdentity(t *testing.T) {
	powerShell, err := exec.LookPath("powershell.exe")
	if err != nil {
		t.Skip("powershell.exe is unavailable")
	}

	tempDir := windowsCanonicalFixtureDirectory(t)
	targetPath := filepath.Join(tempDir, "install", "GoNavi.exe")
	foreignTargetPath := filepath.Join(tempDir, "foreign", "GoNavi.exe")
	desktopDirectory := filepath.Join(tempDir, "desktop")
	for _, directory := range []string{filepath.Dir(targetPath), filepath.Dir(foreignTargetPath), desktopDirectory} {
		if err := os.MkdirAll(directory, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	for _, executable := range []string{targetPath, foreignTargetPath} {
		if err := os.WriteFile(executable, []byte("test"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	desktopShortcut := filepath.Join(desktopDirectory, "GoNavi.lnk")
	createTestWindowsShortcut(t, powerShell, desktopShortcut, targetPath, targetPath+",0")
	before := windowsTestFileIdentity(t, desktopShortcut)

	runStateScript := func(name string, action string) string {
		t.Helper()
		harness := windowsShortcutRepairPowerShellScript + `
$ErrorActionPreference = 'Stop'
$script:CapturedLogs = @()
function Write-UpdateLog {
    param([string]$Message)
    $script:CapturedLogs += [string]$Message
}
` + action
		scriptPath := filepath.Join(tempDir, name+".ps1")
		if err := os.WriteFile(scriptPath, []byte(strings.ReplaceAll(harness, "\n", "\r\n")), 0o644); err != nil {
			t.Fatal(err)
		}
		cmd := exec.Command(powerShell, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "RemoteSigned", "-File", scriptPath)
		cmd.Env = append(os.Environ(),
			"GONAVI_TEST_TARGET="+targetPath,
			"GONAVI_TEST_FOREIGN="+foreignTargetPath,
			"GONAVI_TEST_DESKTOP="+desktopShortcut,
			"GONAVI_TEST_BACKUP="+filepath.Join(tempDir, "backup-"+name),
		)
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("%s failed: %v\n%s", name, err, out)
		}
		return string(out)
	}

	output := runStateScript("unchanged", `
$state = Save-GoNaviDesktopShortcutState -TargetPath $env:GONAVI_TEST_TARGET -BackupDirectory $env:GONAVI_TEST_BACKUP -DesktopDirectories @((Split-Path -Parent $env:GONAVI_TEST_DESKTOP))
if (-not $state.Succeeded) { throw 'desktop state save failed' }
if (-not (Restore-GoNaviDesktopShortcutState -State $state)) { throw 'desktop state restore failed' }
Write-Output ([string]::Join('|', $script:CapturedLogs))
`)
	if !strings.Contains(output, "already matches backup") {
		t.Fatalf("unchanged desktop shortcut was overwritten instead of being skipped:\n%s", output)
	}
	afterUnchanged := windowsTestFileIdentity(t, desktopShortcut)
	if !os.SameFile(before, afterUnchanged) {
		t.Fatal("unchanged desktop shortcut file identity changed during restore")
	}

	runStateScript("changed", `
$state = Save-GoNaviDesktopShortcutState -TargetPath $env:GONAVI_TEST_TARGET -BackupDirectory $env:GONAVI_TEST_BACKUP -DesktopDirectories @((Split-Path -Parent $env:GONAVI_TEST_DESKTOP))
if (-not $state.Succeeded) { throw 'desktop state save failed' }
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($env:GONAVI_TEST_DESKTOP)
$shortcut.TargetPath = $env:GONAVI_TEST_FOREIGN
$shortcut.WorkingDirectory = (Split-Path -Parent $env:GONAVI_TEST_FOREIGN)
$shortcut.Save()
if (-not (Restore-GoNaviDesktopShortcutState -State $state)) { throw 'desktop state restore failed' }
`)
	afterChanged := windowsTestFileIdentity(t, desktopShortcut)
	if !os.SameFile(before, afterChanged) {
		t.Fatal("desktop shortcut file identity changed when restoring changed content in place")
	}
	if got := readTestWindowsShortcutIconLocation(t, powerShell, desktopShortcut); !strings.EqualFold(got, targetPath+",0") {
		t.Fatalf("desktop shortcut icon after restore = %q, want %q", got, targetPath+",0")
	}
}
