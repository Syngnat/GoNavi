package app

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestParseWindowsInstallerBrandIconOptionsInstall(t *testing.T) {
	options, err := parseWindowsInstallerBrandIconOptions([]string{
		windowsInstallerBrandIconModeArg,
		"--powershell", `C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe`,
		"--script", `C:\Program Files\GoNavi\apply-brand-icon.ps1`,
		"--app-data", `C:\Users\alice\AppData\Roaming\.`,
		"--start-menu", `C:\ProgramData\Microsoft\Windows\Start Menu\Programs\GoNavi.lnk`,
		"--desktop", `C:\Users\Public\Desktop\GoNavi.lnk`,
		"--staged-icons", `C:\Program Files\GoNavi\.`,
		"--ensure-desktop-shortcut=1",
		"--expected-target", `C:\Program Files\GoNavi\GoNavi.exe`,
	})
	if err != nil {
		t.Fatalf("parse installer brand icon options: %v", err)
	}
	if options.UninstallCleanup {
		t.Fatalf("install mode must not set uninstall cleanup: %#v", options)
	}
	if options.ScriptPath != `C:\Program Files\GoNavi\apply-brand-icon.ps1` {
		t.Fatalf("unexpected script path: %q", options.ScriptPath)
	}
	if options.ApplicationDataFolder != `C:\Users\alice\AppData\Roaming\.` {
		t.Fatalf("unexpected app data folder: %q", options.ApplicationDataFolder)
	}
	if options.StartMenuShortcut == "" || options.DesktopShortcut == "" || options.StagedIconDirectory == "" {
		t.Fatalf("install shortcut arguments were not parsed: %#v", options)
	}
	if !options.EnsureDesktopShortcut {
		t.Fatalf("install desktop shortcut flag was not parsed: %#v", options)
	}
	if options.ExpectedTarget != `C:\Program Files\GoNavi\GoNavi.exe` {
		t.Fatalf("unexpected install expected target: %q", options.ExpectedTarget)
	}
}

func TestParseWindowsInstallerBrandIconOptionsUninstall(t *testing.T) {
	options, err := parseWindowsInstallerBrandIconOptions([]string{
		windowsInstallerBrandIconModeArg,
		"--script", `C:\Program Files\GoNavi\apply-brand-icon.ps1`,
		"--uninstall-cleanup",
		"--app-data", `C:\Users\alice\AppData\Roaming\.`,
		"--expected-target", `C:\Program Files\GoNavi\GoNavi.exe`,
	})
	if err != nil {
		t.Fatalf("parse uninstall brand icon options: %v", err)
	}
	if !options.UninstallCleanup {
		t.Fatalf("uninstall mode must set uninstall cleanup: %#v", options)
	}
	if options.ExpectedTarget != `C:\Program Files\GoNavi\GoNavi.exe` {
		t.Fatalf("unexpected expected target: %q", options.ExpectedTarget)
	}
}

func TestParseWindowsInstallerBrandIconOptionsDefaultsPowerShell(t *testing.T) {
	options, err := parseWindowsInstallerBrandIconOptions([]string{
		windowsInstallerBrandIconModeArg,
		"--script", `C:\Program Files\GoNavi\apply-brand-icon.ps1`,
	})
	if err != nil {
		t.Fatalf("parse installer brand icon options: %v", err)
	}
	if options.PowerShellPath != "powershell.exe" {
		t.Fatalf("expected PATH fallback for powershell, got %q", options.PowerShellPath)
	}
}

func TestParseWindowsInstallerBrandIconOptionsRejectsMissingScript(t *testing.T) {
	if _, err := parseWindowsInstallerBrandIconOptions([]string{windowsInstallerBrandIconModeArg}); err == nil {
		t.Fatal("expected an error when the script path is missing")
	}
}

func TestParseWindowsInstallerBrandIconOptionsRejectsOtherModes(t *testing.T) {
	if _, err := parseWindowsInstallerBrandIconOptions([]string{"mcp-server"}); err == nil {
		t.Fatal("expected an error for a non-helper mode")
	}
}

func TestBuildWindowsInstallerBrandIconPowerShellArgsInstall(t *testing.T) {
	args := buildWindowsInstallerBrandIconPowerShellArgs(windowsInstallerBrandIconOptions{
		ScriptPath:            `C:\Program Files\GoNavi\apply-brand-icon.ps1`,
		ApplicationDataFolder: `C:\Users\alice\AppData\Roaming\.`,
		StartMenuShortcut:     `C:\ProgramData\Microsoft\Windows\Start Menu\Programs\GoNavi.lnk`,
		DesktopShortcut:       `C:\Users\Public\Desktop\GoNavi.lnk`,
		StagedIconDirectory:   `C:\Program Files\GoNavi\.`,
		EnsureDesktopShortcut: true,
		ExpectedTarget:        `C:\Program Files\GoNavi\GoNavi.exe`,
	})
	want := []string{
		"-NoProfile",
		"-NonInteractive",
		"-ExecutionPolicy",
		windowsUpdatePowerShellExecutionPolicy,
		"-File",
		`C:\Program Files\GoNavi\apply-brand-icon.ps1`,
		"-ApplicationDataFolder", `C:\Users\alice\AppData\Roaming\.`,
		"-StartMenuShortcut", `C:\ProgramData\Microsoft\Windows\Start Menu\Programs\GoNavi.lnk`,
		"-DesktopShortcut", `C:\Users\Public\Desktop\GoNavi.lnk`,
		"-StagedIconDirectory", `C:\Program Files\GoNavi\.`,
		"-ExpectedTarget", `C:\Program Files\GoNavi\GoNavi.exe`,
		"-EnsureDesktopShortcut",
	}
	if strings.Join(args, "\x00") != strings.Join(want, "\x00") {
		t.Fatalf("unexpected install PowerShell arguments:\n got: %#v\nwant: %#v", args, want)
	}
}

func TestBuildWindowsInstallerBrandIconPowerShellArgsUninstall(t *testing.T) {
	args := buildWindowsInstallerBrandIconPowerShellArgs(windowsInstallerBrandIconOptions{
		ScriptPath:            `C:\Program Files\GoNavi\apply-brand-icon.ps1`,
		ApplicationDataFolder: `C:\Users\alice\AppData\Roaming\.`,
		UninstallCleanup:      true,
		ExpectedTarget:        `C:\Program Files\GoNavi\GoNavi.exe`,
		StartMenuShortcut:     `ignored.lnk`,
	})
	want := []string{
		"-NoProfile",
		"-NonInteractive",
		"-ExecutionPolicy",
		windowsUpdatePowerShellExecutionPolicy,
		"-File",
		`C:\Program Files\GoNavi\apply-brand-icon.ps1`,
		"-UninstallCleanup",
		"-ApplicationDataFolder", `C:\Users\alice\AppData\Roaming\.`,
		"-ExpectedTarget", `C:\Program Files\GoNavi\GoNavi.exe`,
	}
	if strings.Join(args, "\x00") != strings.Join(want, "\x00") {
		t.Fatalf("unexpected uninstall PowerShell arguments:\n got: %#v\nwant: %#v", args, want)
	}
}

// The MSI custom actions used to launch powershell.exe directly; msiexec runs
// the deferred action as SYSTEM, so every install and online update opened an
// elevated console window. The actions must route through the GUI-subsystem
// executable instead, which keeps the script silent with CREATE_NO_WINDOW.
func TestWindowsInstallerBrandIconCustomActionsUseGuiHelper(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("..", "..", "build", "windows", "installer.wxs"))
	if err != nil {
		t.Fatalf("read installer.wxs: %v", err)
	}
	wxs := string(data)

	if strings.Contains(wxs, `Value="&quot;[System64Folder]WindowsPowerShell`) {
		t.Fatal("brand icon custom actions must not launch powershell.exe directly; msiexec would show an elevated console window")
	}
	for _, id := range []string{"SetApplyPersistedBrandIconCmd", "SetUninstallBrandCleanupCmd"} {
		line := findWindowsInstallerCustomActionLine(wxs, id)
		if line == "" {
			t.Fatalf("installer.wxs is missing custom action %s", id)
		}
		for _, required := range []string{
			`&quot;[INSTALLFOLDER]GoNavi.exe&quot;`,
			windowsInstallerBrandIconModeArg,
			`--script`,
			`&quot;[INSTALLFOLDER]apply-brand-icon.ps1&quot;`,
		} {
			if !strings.Contains(line, required) {
				t.Fatalf("custom action %s must run the GUI helper (%q missing):\n%s", id, required, line)
			}
		}
	}
	applyLine := findWindowsInstallerCustomActionLine(wxs, "SetApplyPersistedBrandIconCmd")
	for _, required := range []string{
		`--expected-target &quot;[INSTALLFOLDER]GoNavi.exe&quot;`,
		`--ensure-desktop-shortcut=[INSTALLDESKTOPSHORTCUT]`,
	} {
		if !strings.Contains(applyLine, required) {
			t.Fatalf("install brand icon action must pass %q:\n%s", required, applyLine)
		}
	}
	if !strings.Contains(wxs, `ExeCommand="[ApplyPersistedBrandIcon]"`) ||
		!strings.Contains(wxs, `ExeCommand="[UninstallBrandCleanup]"`) {
		t.Fatal("deferred custom action wiring must stay unchanged")
	}
}

func findWindowsInstallerCustomActionLine(wxs string, id string) string {
	marker := `Id="` + id + `"`
	index := strings.Index(wxs, marker)
	if index < 0 {
		return ""
	}
	start := strings.LastIndex(wxs[:index], "<CustomAction")
	if start < 0 {
		return ""
	}
	end := strings.Index(wxs[index:], "/>")
	if end < 0 {
		return ""
	}
	return wxs[start : index+end]
}

func TestHelperProcessInstallerBrandIconSleep(t *testing.T) {
	if os.Getenv("GONAVI_TEST_INSTALLER_BRAND_ICON_SLEEP") != "1" {
		return
	}
	time.Sleep(30 * time.Second)
	os.Exit(0)
}

func TestRunWindowsInstallerBrandIconCommandEnforcesTimeout(t *testing.T) {
	exePath, err := os.Executable()
	if err != nil {
		t.Fatalf("resolve test executable: %v", err)
	}
	start := time.Now()
	_, runErr := runWindowsInstallerBrandIconCommand(
		context.Background(),
		150*time.Millisecond,
		150*time.Millisecond,
		exePath,
		[]string{"-test.run=^TestHelperProcessInstallerBrandIconSleep$"},
		func(cmd *exec.Cmd) {
			cmd.Env = append(os.Environ(), "GONAVI_TEST_INSTALLER_BRAND_ICON_SLEEP=1")
		},
	)
	elapsed := time.Since(start)
	if !errors.Is(runErr, context.DeadlineExceeded) {
		t.Fatalf("expected context.DeadlineExceeded, got %v (elapsed %s)", runErr, elapsed)
	}
	if elapsed > 5*time.Second {
		t.Fatalf("command timeout took too long: %s", elapsed)
	}
}

func TestWindowsInstallerBrandIconWindowsEntryUsesBoundedTimeout(t *testing.T) {
	data, err := os.ReadFile("windows_installer_brand_icon_mode_windows.go")
	if err != nil {
		t.Fatalf("read windows_installer_brand_icon_mode_windows.go: %v", err)
	}
	source := string(data)
	for _, token := range []string{
		"runWindowsInstallerBrandIconCommand",
		"windowsInstallerBrandIconTimeout",
		"windowsInstallerBrandIconWaitDelay",
	} {
		if !strings.Contains(source, token) {
			t.Fatalf("windows installer brand icon runner missing %q", token)
		}
	}
}
