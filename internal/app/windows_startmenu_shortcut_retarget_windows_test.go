//go:build windows

package app

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestEnsureGoNaviAumidShortcutRetargetsExistingUserShortcutInPlace(t *testing.T) {
	powerShell, err := exec.LookPath("powershell.exe")
	if err != nil {
		t.Skip("powershell.exe is unavailable")
	}

	root := windowsCanonicalFixtureDirectory(t)
	programsDir := filepath.Join(root, "aumid-shortcut-programs")
	commonProgramsDir := filepath.Join(root, "aumid-shortcut-common-programs")
	oldInstallDir := filepath.Join(root, "old-install")
	newInstallDir := filepath.Join(root, "new-install")
	otherInstallDir := filepath.Join(root, "other-install")
	for _, directory := range []string{programsDir, commonProgramsDir, oldInstallDir, newInstallDir, otherInstallDir} {
		if err := os.MkdirAll(directory, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	oldExe := filepath.Join(oldInstallDir, "GoNavi.exe")
	newExe := filepath.Join(newInstallDir, "GoNavi.exe")
	otherExe := filepath.Join(otherInstallDir, "GoNavi.exe")
	for _, executable := range []string{oldExe, newExe, otherExe} {
		if err := os.WriteFile(executable, []byte("test"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	oldIcon := filepath.Join(root, "old.ico")
	newIcon := filepath.Join(root, "new.ico")
	for _, icon := range []string{oldIcon, newIcon} {
		if err := os.WriteFile(icon, minimalValidWindowsICO(), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	userShortcut := filepath.Join(programsDir, "GoNavi.lnk")
	createTestWindowsShortcut(t, powerShell, userShortcut, oldExe, oldIcon+",0")

	setPropertiesHarness := windowsShortcutRepairPowerShellScript + `
$ErrorActionPreference = 'Stop'
if (-not (Set-GoNaviShortcutRelaunchProperties -ShortcutPath $env:GONAVI_TEST_SHORTCUT -TargetPath $env:GONAVI_TEST_OLD_EXE -IconPath $env:GONAVI_TEST_OLD_ICON -ApplicationUserModelID 'Syngnat.GoNavi')) {
    throw 'failed to seed AUMID shortcut properties'
}
`
	runHarness := func(name, harness string, extraEnv []string) string {
		t.Helper()
		scriptPath := filepath.Join(root, name+".ps1")
		if err := os.WriteFile(scriptPath, []byte(strings.ReplaceAll(harness, "\n", "\r\n")), 0o644); err != nil {
			t.Fatal(err)
		}
		cmd := exec.Command(powerShell, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "RemoteSigned", "-File", scriptPath)
		cmd.Env = append(os.Environ(), extraEnv...)
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("%s failed: %v\n%s", name, err, out)
		}
		return string(out)
	}
	runHarness("seed-aumid", setPropertiesHarness, []string{
		"GONAVI_TEST_SHORTCUT=" + userShortcut,
		"GONAVI_TEST_OLD_EXE=" + oldExe,
		"GONAVI_TEST_OLD_ICON=" + oldIcon,
	})
	before := windowsTestFileIdentity(t, userShortcut)

	retargetHarness := windowsShortcutRepairPowerShellScript + `
$ErrorActionPreference = 'Stop'
$env:GONAVI_BRAND_MATCH_TARGET_ONLY = '0'
$retargeted = Ensure-GoNaviAumidShortcut -TargetPath $env:GONAVI_TEST_NEW_EXE -IconPath $env:GONAVI_TEST_NEW_ICON
if (-not $retargeted) {
    throw 'expected MSI mode to retarget the existing user Start Menu shortcut'
}
$env:GONAVI_BRAND_MATCH_TARGET_ONLY = '1'
$portableChanged = Ensure-GoNaviAumidShortcut -TargetPath $env:GONAVI_TEST_OTHER_EXE -IconPath $env:GONAVI_TEST_NEW_ICON
if ($portableChanged) {
    throw 'portable mode must not retarget an unrelated installed shortcut'
}
$app = New-Object -ComObject Shell.Application
$item = $app.Namespace((Split-Path -Parent $env:GONAVI_TEST_SHORTCUT)).ParseName('GoNavi.lnk')
Write-Output ("STARTMENU_CHANGED=" + [string]$script:GoNaviStartMenuChanged)
Write-Output ("AUMID=" + [string]$item.ExtendedProperty('System.AppUserModel.ID'))
`
	output := runHarness("retarget-aumid", retargetHarness, []string{
		"GONAVI_TEST_ROOT=" + root,
		"GONAVI_TEST_SHORTCUT=" + userShortcut,
		"GONAVI_TEST_NEW_EXE=" + newExe,
		"GONAVI_TEST_NEW_ICON=" + newIcon,
		"GONAVI_TEST_OTHER_EXE=" + otherExe,
	})
	if !strings.Contains(output, "STARTMENU_CHANGED=True") {
		t.Fatalf("retargeting did not mark the Start Menu changed:\n%s", output)
	}
	if !strings.Contains(output, "AUMID=Syngnat.GoNavi") {
		t.Fatalf("retargeting lost the AUMID property:\n%s", output)
	}
	after := windowsTestFileIdentity(t, userShortcut)
	if !os.SameFile(before, after) {
		t.Fatal("user Start Menu shortcut identity changed while retargeting")
	}
	target, workingDirectory := readTestWindowsShortcutTargetAndWorkingDirectory(t, powerShell, userShortcut)
	if !strings.EqualFold(target, newExe) {
		t.Fatalf("retargeted Start Menu shortcut target = %q, want %q", target, newExe)
	}
	if !strings.EqualFold(workingDirectory, newInstallDir) {
		t.Fatalf("retargeted Start Menu working directory = %q, want %q", workingDirectory, newInstallDir)
	}
	if icon := readTestWindowsShortcutIconLocation(t, powerShell, userShortcut); !strings.EqualFold(icon, newIcon+",0") {
		t.Fatalf("retargeted Start Menu icon = %q, want %q", icon, newIcon+",0")
	}
}
