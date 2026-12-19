//go:build windows

package app

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// minimalValidWindowsICO returns a structurally valid 1x1 32-bit Windows ICO
// payload (ICONDIR + ICONDIRENTRY + BITMAPINFOHEADER + 1px XOR + 1px AND).
func minimalValidWindowsICO() []byte {
	return []byte{
		// ICONDIR: reserved=0, type=1 (ICO), count=1
		0x00, 0x00, 0x01, 0x00, 0x01, 0x00,
		// ICONDIRENTRY: 1x1, 0 colors, 1 plane, 32 bpp, 48 bytes at offset 22
		0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x20, 0x00,
		0x30, 0x00, 0x00, 0x00, 0x16, 0x00, 0x00, 0x00,
		// BITMAPINFOHEADER (40 bytes): 1x2 (XOR+AND), 1 plane, 32 bpp
		0x28, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00,
		0x02, 0x00, 0x00, 0x00, 0x01, 0x00, 0x20, 0x00,
		0x00, 0x00, 0x00, 0x00, 0x04, 0x00, 0x00, 0x00,
		0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
		0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
		// 1px BGRA XOR + 4-byte padded AND mask
		0xaa, 0x66, 0x22, 0xff,
		0x00, 0x00, 0x00, 0x00,
	}
}

func createTestWindowsShortcut(t *testing.T, powerShell, shortcutPath, targetPath, iconLocation string) {
	t.Helper()
	script := `
$ErrorActionPreference = 'Stop'
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($env:TEST_LNK_PATH)
$shortcut.TargetPath = $env:TEST_LNK_TARGET
$shortcut.WorkingDirectory = [IO.Path]::GetDirectoryName($env:TEST_LNK_TARGET)
$shortcut.IconLocation = $env:TEST_LNK_ICON
$shortcut.Save()
`
	cmd := exec.Command(powerShell, "-NoProfile", "-NonInteractive", "-Command", script)
	cmd.Env = append(os.Environ(),
		"TEST_LNK_PATH="+shortcutPath,
		"TEST_LNK_TARGET="+targetPath,
		"TEST_LNK_ICON="+iconLocation,
	)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("create shortcut %s: %v\n%s", shortcutPath, err, out)
	}
}

func readTestWindowsShortcutIconLocation(t *testing.T, powerShell, shortcutPath string) string {
	t.Helper()
	script := `
$ErrorActionPreference = 'Stop'
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($env:TEST_LNK_PATH)
Write-Output ([string]$shortcut.IconLocation)
`
	cmd := exec.Command(powerShell, "-NoProfile", "-NonInteractive", "-Command", script)
	cmd.Env = append(os.Environ(), "TEST_LNK_PATH="+shortcutPath)
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("read shortcut %s: %v\n%s", shortcutPath, err, out)
	}
	return strings.TrimSpace(string(out))
}

func setTestWindowsExplicitUsersModifyAce(t *testing.T, powerShell, shortcutPath string) {
	t.Helper()
	script := `
$ErrorActionPreference = 'Stop'
$acl = [IO.File]::GetAccessControl($env:TEST_LNK_PATH)
$rule = New-Object System.Security.AccessControl.FileSystemAccessRule(
    (New-Object System.Security.Principal.SecurityIdentifier('S-1-5-32-545')),
    'Modify',
    'Allow')
$acl.AddAccessRule($rule)
[IO.File]::SetAccessControl($env:TEST_LNK_PATH, $acl)
`
	cmd := exec.Command(powerShell, "-NoProfile", "-NonInteractive", "-Command", script)
	cmd.Env = append(os.Environ(), "TEST_LNK_PATH="+shortcutPath)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("grant test Users ACE on %s: %v\n%s", shortcutPath, err, out)
	}
}

func TestApplyBrandIconScriptRejectsDataRootOutsideUserProfile(t *testing.T) {
	powerShell, err := exec.LookPath("powershell.exe")
	if err != nil {
		t.Skip("powershell.exe is unavailable")
	}

	scriptPath, err := filepath.Abs(filepath.Join("..", "..", "build", "windows", "apply-brand-icon.ps1"))
	if err != nil {
		t.Fatalf("resolve apply-brand-icon.ps1: %v", err)
	}

	cases := []struct {
		name           string
		externalSubdir string
		rawDataRoot    string
	}{
		{name: "unrelated_directory", externalSubdir: filepath.Join("external-poc")},
		{name: "sibling_profile_prefix_bypass", externalSubdir: filepath.Join("users", "alice-other")},
		{name: "unc_network_path", externalSubdir: filepath.Join("external-unc"), rawDataRoot: `\\127.0.0.1\gonavi-nonexistent-share`},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			root := windowsCanonicalFixtureDirectory(t)
			userProfile := filepath.Join(root, "users", "alice")
			appData := filepath.Join(userProfile, "AppData", "Roaming")
			gonaviDir := filepath.Join(userProfile, ".gonavi")
			externalRoot := filepath.Join(root, tc.externalSubdir)
			externalIconDir := filepath.Join(externalRoot, "application-icons")
			installDir := filepath.Join(root, "install")
			startMenuDir := filepath.Join(root, "common-programs")
			desktopDir := filepath.Join(root, "common-desktop")

			for _, dir := range []string{appData, gonaviDir, externalIconDir, installDir, startMenuDir, desktopDir} {
				if err := os.MkdirAll(dir, 0o755); err != nil {
					t.Fatal(err)
				}
			}

			exePath := filepath.Join(installDir, "GoNavi.exe")
			if err := os.WriteFile(exePath, []byte("exe"), 0o644); err != nil {
				t.Fatal(err)
			}
			evilIconPath := filepath.Join(externalIconDir, "evil.ico")
			if err := os.WriteFile(evilIconPath, minimalValidWindowsICO(), 0o644); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(externalIconDir, "active-icon.txt"), []byte("evil.ico\n"), 0o644); err != nil {
				t.Fatal(err)
			}
			configuredDataRoot := externalRoot
			if tc.rawDataRoot != "" {
				configuredDataRoot = tc.rawDataRoot
			}
			bootstrapJSON := `{"dataRoot": "` + strings.ReplaceAll(configuredDataRoot, `\`, `\\`) + `"}`
			if err := os.WriteFile(filepath.Join(gonaviDir, "storage_root.json"), []byte(bootstrapJSON), 0o644); err != nil {
				t.Fatal(err)
			}

			defaultIcon := exePath + ",0"
			startMenuShortcut := filepath.Join(startMenuDir, "GoNavi.lnk")
			desktopShortcut := filepath.Join(desktopDir, "GoNavi.lnk")
			createTestWindowsShortcut(t, powerShell, startMenuShortcut, exePath, defaultIcon)
			createTestWindowsShortcut(t, powerShell, desktopShortcut, exePath, defaultIcon)

			cmd := exec.Command(
				powerShell,
				"-NoProfile",
				"-NonInteractive",
				"-ExecutionPolicy", "Bypass",
				"-File", scriptPath,
				"-ApplicationDataFolder", appData+`\.`,
				"-StartMenuShortcut", startMenuShortcut,
				"-DesktopShortcut", desktopShortcut,
			)
			if out, err := cmd.CombinedOutput(); err != nil {
				t.Fatalf("apply-brand-icon.ps1 exited with error: %v\n%s", err, out)
			}

			externalLog := filepath.Join(externalIconDir, "installer-brand-icon.log")
			if _, statErr := os.Stat(externalLog); statErr == nil {
				t.Fatalf("script wrote installer-brand-icon.log into external dataRoot %s", externalLog)
			}
			for _, shortcut := range []string{startMenuShortcut, desktopShortcut} {
				gotIcon := readTestWindowsShortcutIconLocation(t, powerShell, shortcut)
				if !strings.EqualFold(gotIcon, defaultIcon) {
					t.Fatalf("shortcut %s icon was hijacked to %q, want default %q", shortcut, gotIcon, defaultIcon)
				}
			}
		})
	}
}

func TestApplyBrandIconScriptRejectsReparsePointInUserProfile(t *testing.T) {
	powerShell, err := exec.LookPath("powershell.exe")
	if err != nil {
		t.Skip("powershell.exe is unavailable")
	}

	scriptPath, err := filepath.Abs(filepath.Join("..", "..", "build", "windows", "apply-brand-icon.ps1"))
	if err != nil {
		t.Fatalf("resolve apply-brand-icon.ps1: %v", err)
	}

	root := windowsCanonicalFixtureDirectory(t)
	userProfile := filepath.Join(root, "users", "alice")
	appData := filepath.Join(userProfile, "AppData", "Roaming")
	gonaviDir := filepath.Join(userProfile, ".gonavi")
	outsideTarget := filepath.Join(root, "outside-target")
	installDir := filepath.Join(root, "install")
	startMenuDir := filepath.Join(root, "common-programs")
	desktopDir := filepath.Join(root, "common-desktop")

	for _, dir := range []string{appData, gonaviDir, outsideTarget, installDir, startMenuDir, desktopDir} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}

	// Create an NTFS directory junction inside the user's profile pointing outside.
	junctionPath := filepath.Join(gonaviDir, "application-icons")
	mklink := exec.Command("cmd.exe", "/c", "mklink", "/J", junctionPath, outsideTarget)
	if out, err := mklink.CombinedOutput(); err != nil {
		t.Fatalf("create test junction: %v\n%s", err, out)
	}
	t.Cleanup(func() {
		_ = os.Remove(junctionPath)
	})

	exePath := filepath.Join(installDir, "GoNavi.exe")
	if err := os.WriteFile(exePath, []byte("exe"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(outsideTarget, "evil.ico"), minimalValidWindowsICO(), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(outsideTarget, "active-icon.txt"), []byte("evil.ico\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	defaultIcon := exePath + ",0"
	startMenuShortcut := filepath.Join(startMenuDir, "GoNavi.lnk")
	desktopShortcut := filepath.Join(desktopDir, "GoNavi.lnk")
	createTestWindowsShortcut(t, powerShell, startMenuShortcut, exePath, defaultIcon)
	createTestWindowsShortcut(t, powerShell, desktopShortcut, exePath, defaultIcon)

	cmd := exec.Command(
		powerShell,
		"-NoProfile",
		"-NonInteractive",
		"-ExecutionPolicy", "Bypass",
		"-File", scriptPath,
		"-ApplicationDataFolder", appData+`\.`,
		"-StartMenuShortcut", startMenuShortcut,
		"-DesktopShortcut", desktopShortcut,
	)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("apply-brand-icon.ps1 exited with error: %v\n%s", err, out)
	}

	outsideLog := filepath.Join(outsideTarget, "installer-brand-icon.log")
	if _, statErr := os.Stat(outsideLog); statErr == nil {
		t.Fatalf("script followed NTFS junction and wrote log %s", outsideLog)
	}
	for _, shortcut := range []string{startMenuShortcut, desktopShortcut} {
		gotIcon := readTestWindowsShortcutIconLocation(t, powerShell, shortcut)
		if !strings.EqualFold(gotIcon, defaultIcon) {
			t.Fatalf("shortcut %s icon followed NTFS junction to %q, want default %q", shortcut, gotIcon, defaultIcon)
		}
	}

	// Uninstall cleanup must also refuse to traverse a junctioned Start Menu
	// directory and delete shortcuts outside the user's profile.
	victimDir := filepath.Join(root, "victim-outside")
	if err := os.MkdirAll(victimDir, 0o755); err != nil {
		t.Fatal(err)
	}
	victimShortcut := filepath.Join(victimDir, "GoNavi.lnk")
	createTestWindowsShortcut(t, powerShell, victimShortcut, exePath, defaultIcon)
	startMenuParent := filepath.Join(appData, "Microsoft", "Windows", "Start Menu")
	if err := os.MkdirAll(startMenuParent, 0o755); err != nil {
		t.Fatal(err)
	}
	programsJunction := filepath.Join(startMenuParent, "Programs")
	mklinkPrograms := exec.Command("cmd.exe", "/c", "mklink", "/J", programsJunction, victimDir)
	if out, err := mklinkPrograms.CombinedOutput(); err != nil {
		t.Fatalf("create uninstall test junction: %v\n%s", err, out)
	}
	t.Cleanup(func() {
		_ = os.Remove(programsJunction)
	})

	uninstallCmd := exec.Command(
		powerShell,
		"-NoProfile",
		"-NonInteractive",
		"-ExecutionPolicy", "Bypass",
		"-File", scriptPath,
		"-UninstallCleanup",
		"-ApplicationDataFolder", appData+`\.`,
		"-ExpectedTarget", exePath,
	)
	if out, err := uninstallCmd.CombinedOutput(); err != nil {
		t.Fatalf("apply-brand-icon.ps1 -UninstallCleanup exited with error: %v\n%s", err, out)
	}
	if _, statErr := os.Stat(victimShortcut); statErr != nil {
		t.Fatalf("uninstall cleanup followed NTFS junction and removed external shortcut %s: %v", victimShortcut, statErr)
	}
}

func TestApplyBrandIconScriptStagesValidIconWithoutUserLogOrInvalidICO(t *testing.T) {
	powerShell, err := exec.LookPath("powershell.exe")
	if err != nil {
		t.Skip("powershell.exe is unavailable")
	}

	scriptPath, err := filepath.Abs(filepath.Join("..", "..", "build", "windows", "apply-brand-icon.ps1"))
	if err != nil {
		t.Fatalf("resolve apply-brand-icon.ps1: %v", err)
	}

	t.Run("in_profile_data_root_stages_valid_ico", func(t *testing.T) {
		root := windowsCanonicalFixtureDirectory(t)
		userProfile := filepath.Join(root, "users", "alice")
		appData := filepath.Join(userProfile, "AppData", "Roaming")
		gonaviDir := filepath.Join(userProfile, ".gonavi")
		customRoot := filepath.Join(userProfile, "custom-gonavi-data")
		iconDir := filepath.Join(customRoot, "application-icons")
		installDir := filepath.Join(root, "install")
		startMenuDir := filepath.Join(root, "common-programs")
		desktopDir := filepath.Join(root, "common-desktop")

		for _, dir := range []string{appData, gonaviDir, iconDir, installDir, startMenuDir, desktopDir} {
			if err := os.MkdirAll(dir, 0o755); err != nil {
				t.Fatal(err)
			}
		}

		exePath := filepath.Join(installDir, "GoNavi.exe")
		if err := os.WriteFile(exePath, []byte("exe"), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(iconDir, "custom.ico"), minimalValidWindowsICO(), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(iconDir, "active-icon.txt"), []byte("custom.ico\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		bootstrapJSON := `{"dataRoot": "` + strings.ReplaceAll(customRoot, `\`, `\\`) + `"}`
		if err := os.WriteFile(filepath.Join(gonaviDir, "storage_root.json"), []byte(bootstrapJSON), 0o644); err != nil {
			t.Fatal(err)
		}

		defaultIcon := exePath + ",0"
		startMenuShortcut := filepath.Join(startMenuDir, "GoNavi.lnk")
		desktopShortcut := filepath.Join(desktopDir, "GoNavi.lnk")
		createTestWindowsShortcut(t, powerShell, startMenuShortcut, exePath, defaultIcon)
		createTestWindowsShortcut(t, powerShell, desktopShortcut, exePath, defaultIcon)
		setTestWindowsExplicitUsersModifyAce(t, powerShell, startMenuShortcut)
		setTestWindowsExplicitUsersModifyAce(t, powerShell, desktopShortcut)
		startMenuBefore := windowsTestFileIdentity(t, startMenuShortcut)
		desktopBefore := windowsTestFileIdentity(t, desktopShortcut)

		cmd := exec.Command(
			powerShell,
			"-NoProfile",
			"-NonInteractive",
			"-ExecutionPolicy", "Bypass",
			"-File", scriptPath,
			"-ApplicationDataFolder", appData+`\.`,
			"-StartMenuShortcut", startMenuShortcut,
			"-DesktopShortcut", desktopShortcut,
			"-StagedIconDirectory", installDir+`\.`,
			"-ExpectedTarget", exePath,
			"-EnsureDesktopShortcut",
		)
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("apply-brand-icon.ps1 exited with error: %v\n%s", err, out)
		}
		desktopAfter := windowsTestFileIdentity(t, desktopShortcut)
		if !os.SameFile(desktopBefore, desktopAfter) {
			t.Fatal("desktop shortcut file identity changed; installing an icon must not replace the .lnk")
		}
		startMenuAfter := windowsTestFileIdentity(t, startMenuShortcut)
		if os.SameFile(startMenuBefore, startMenuAfter) {
			t.Fatal("Start Menu shortcut should still use whole-file replacement to refresh its icon cache")
		}

		if _, statErr := os.Stat(filepath.Join(iconDir, "installer-brand-icon.log")); statErr == nil {
			t.Fatal("install flow must not create installer-brand-icon.log in user-writable directory")
		}
		stagedMatches, err := filepath.Glob(filepath.Join(installDir, "gonavi-staged-brand-*.ico"))
		if err != nil || len(stagedMatches) != 1 {
			t.Fatalf("expected exactly 1 staged icon in %s, got %v (err=%v)", installDir, stagedMatches, err)
		}
		wantStagedIcon := stagedMatches[0] + ",0"
		for _, shortcut := range []string{startMenuShortcut, desktopShortcut} {
			gotIcon := readTestWindowsShortcutIconLocation(t, powerShell, shortcut)
			if !strings.EqualFold(gotIcon, wantStagedIcon) {
				t.Fatalf("shortcut %s icon = %q, want staged %q", shortcut, gotIcon, wantStagedIcon)
			}
			aclCheck := exec.Command(
				powerShell,
				"-NoProfile",
				"-NonInteractive",
				"-Command",
				`$usersSid = New-Object System.Security.Principal.SecurityIdentifier('S-1-5-32-545'); $explicit = @([IO.File]::GetAccessControl($env:TEST_LNK_PATH).Access | Where-Object { -not $_.IsInherited -and $_.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]) -eq $usersSid }); Write-Output $explicit.Count`,
			)
			aclCheck.Env = append(os.Environ(), "TEST_LNK_PATH="+shortcut)
			aclOut, err := aclCheck.CombinedOutput()
			if err != nil {
				t.Fatalf("inspect ACL on %s: %v\n%s", shortcut, err, aclOut)
			}
			if got := strings.TrimSpace(string(aclOut)); got != "0" {
				t.Fatalf("shortcut %s received explicit BUILTIN\\Users ACE count = %s, want 0", shortcut, got)
			}
		}
	})

	t.Run("rejects_invalid_ico_header", func(t *testing.T) {
		root := windowsCanonicalFixtureDirectory(t)
		userProfile := filepath.Join(root, "users", "alice")
		appData := filepath.Join(userProfile, "AppData", "Roaming")
		iconDir := filepath.Join(userProfile, ".gonavi", "application-icons")
		installDir := filepath.Join(root, "install")
		startMenuDir := filepath.Join(root, "common-programs")
		desktopDir := filepath.Join(root, "common-desktop")

		for _, dir := range []string{appData, iconDir, installDir, startMenuDir, desktopDir} {
			if err := os.MkdirAll(dir, 0o755); err != nil {
				t.Fatal(err)
			}
		}

		exePath := filepath.Join(installDir, "GoNavi.exe")
		if err := os.WriteFile(exePath, []byte("exe"), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(iconDir, "not-an-ico.ico"), []byte("MZnot-a-valid-ico-payload-at-all"), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(iconDir, "active-icon.txt"), []byte("not-an-ico.ico\n"), 0o644); err != nil {
			t.Fatal(err)
		}

		defaultIcon := exePath + ",0"
		startMenuShortcut := filepath.Join(startMenuDir, "GoNavi.lnk")
		desktopShortcut := filepath.Join(desktopDir, "GoNavi.lnk")
		createTestWindowsShortcut(t, powerShell, startMenuShortcut, exePath, defaultIcon)
		createTestWindowsShortcut(t, powerShell, desktopShortcut, exePath, defaultIcon)

		cmd := exec.Command(
			powerShell,
			"-NoProfile",
			"-NonInteractive",
			"-ExecutionPolicy", "Bypass",
			"-File", scriptPath,
			"-ApplicationDataFolder", appData+`\.`,
			"-StartMenuShortcut", startMenuShortcut,
			"-DesktopShortcut", desktopShortcut,
			"-StagedIconDirectory", installDir+`\.`,
		)
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("apply-brand-icon.ps1 exited with error: %v\n%s", err, out)
		}

		if matches, _ := filepath.Glob(filepath.Join(installDir, "gonavi-staged-brand-*.ico")); len(matches) != 0 {
			t.Fatalf("invalid ICO must not be staged, found %v", matches)
		}
		for _, shortcut := range []string{startMenuShortcut, desktopShortcut} {
			gotIcon := readTestWindowsShortcutIconLocation(t, powerShell, shortcut)
			if !strings.EqualFold(gotIcon, defaultIcon) {
				t.Fatalf("shortcut %s icon changed to %q for invalid ICO, want %q", shortcut, gotIcon, defaultIcon)
			}
		}
	})
}

func TestWindowsShortcutBrandIconSkipsReadOnlyMachineShortcutsWithoutFailing(t *testing.T) {
	powerShell, err := exec.LookPath("powershell.exe")
	if err != nil {
		t.Skip("powershell.exe is unavailable")
	}

	tempDir := windowsCanonicalFixtureDirectory(t)
	targetPath := filepath.Join(tempDir, "install", "GoNavi.exe")
	userShortcutsDir := filepath.Join(tempDir, "user-programs")
	machineDesktopDir := filepath.Join(tempDir, "common-desktop")
	machineProgramsDir := filepath.Join(tempDir, "common-programs")
	userDesktopDir := filepath.Join(tempDir, "user-desktop")
	taskbarDir := filepath.Join(tempDir, "taskbar")

	for _, dir := range []string{
		filepath.Dir(targetPath),
		userShortcutsDir,
		machineDesktopDir,
		machineProgramsDir,
		userDesktopDir,
		taskbarDir,
	} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(targetPath, []byte("exe"), 0o644); err != nil {
		t.Fatal(err)
	}

	harness := windowsShortcutRepairPowerShellScript + `
$ErrorActionPreference = 'Stop'
$shell = New-Object -ComObject WScript.Shell
$currentUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name

function New-TestShortcut {
    param([string]$Path, [string]$TargetPath, [string]$IconLocation)
    $shortcut = $shell.CreateShortcut($Path)
    $shortcut.TargetPath = $TargetPath
    $shortcut.IconLocation = $IconLocation
    $shortcut.Save()
}

function Set-TestShortcutReadOnly {
    param([string]$Path)
    $acl = [IO.File]::GetAccessControl($Path)
    $deny = New-Object System.Security.AccessControl.FileSystemAccessRule($currentUser, 'WriteData', 'Deny')
    $acl.AddAccessRule($deny)
    [IO.File]::SetAccessControl($Path, $acl)
}

$target = $env:GONAVI_TEST_TARGET
$userPrograms = $env:GONAVI_TEST_USER_PROGRAMS
$machineDesktop = $env:GONAVI_TEST_MACHINE_DESKTOP
$machinePrograms = $env:GONAVI_TEST_MACHINE_PROGRAMS
$userDesktop = $env:GONAVI_TEST_USER_DESKTOP
$taskbar = $env:GONAVI_TEST_TASKBAR

$userShortcut = Join-Path $userPrograms 'GoNavi.lnk'
$publicDesktopShortcut = Join-Path $machineDesktop 'GoNavi.lnk'
$commonProgramsShortcut = Join-Path $machinePrograms 'GoNavi.lnk'

New-TestShortcut $userShortcut $target 'C:\stale-icon.ico,0'
New-TestShortcut $publicDesktopShortcut $target 'C:\stale-icon.ico,0'
New-TestShortcut $commonProgramsShortcut $target 'C:\stale-icon.ico,0'
Set-TestShortcutReadOnly $publicDesktopShortcut
Set-TestShortcutReadOnly $commonProgramsShortcut

$brandIcon = Join-Path $env:GONAVI_TEST_ROOT 'gonavi-brand-112233445566778899aabbcc.ico'
[IO.File]::WriteAllBytes($brandIcon, [byte[]](0, 0, 1, 0, 1, 0))

$script:GoNaviBrandFailureCount = 0
$updated = Set-GoNaviShortcutBrandIcon -TargetPath $target -IconPath $brandIcon -ShortcutDirectories @($userPrograms, $machineDesktop, $machinePrograms) -TaskbarDirectory $taskbar -MachineShortcutDirectories @($machineDesktop, $machinePrograms)

if ($updated -lt 1) {
    throw ('writable user shortcut was not updated: ' + $updated)
}
if ([int]$script:GoNaviBrandFailureCount -ne 0) {
    throw ('read-only machine shortcut must not fail standard-user brand switch, failures=' + $script:GoNaviBrandFailureCount)
}
$readBackUser = $shell.CreateShortcut($userShortcut)
if (-not [string]::Equals([string]$readBackUser.IconLocation, ($brandIcon + ',0'), [StringComparison]::OrdinalIgnoreCase)) {
    throw ('user shortcut icon was not updated: ' + $readBackUser.IconLocation)
}

$script:GoNaviBrandFailureCount = 0
$migrated = Set-GoNaviMachineShortcutMigration -TargetPath $target -CommonDesktopDirectory $machineDesktop -CommonProgramsDirectory $machinePrograms -UserDesktopDirectory $userDesktop -UserProgramsDirectory $userPrograms
if ([int]$script:GoNaviBrandFailureCount -ne 0) {
    throw ('read-only machine shortcut migration must not report failure, failures=' + $script:GoNaviBrandFailureCount)
}
if ($migrated -ne 0) {
    throw ('read-only machine shortcut must not be counted as migrated: ' + $migrated)
}
`
	scriptPath := filepath.Join(tempDir, "readonly-machine-shortcut-test.ps1")
	if err := os.WriteFile(scriptPath, []byte(strings.ReplaceAll(harness, "\n", "\r\n")), 0o644); err != nil {
		t.Fatal(err)
	}

	cmd := exec.Command(powerShell, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "RemoteSigned", "-File", scriptPath)
	cmd.Env = append(os.Environ(),
		"GONAVI_TEST_TARGET="+targetPath,
		"GONAVI_TEST_USER_PROGRAMS="+userShortcutsDir,
		"GONAVI_TEST_MACHINE_DESKTOP="+machineDesktopDir,
		"GONAVI_TEST_MACHINE_PROGRAMS="+machineProgramsDir,
		"GONAVI_TEST_USER_DESKTOP="+userDesktopDir,
		"GONAVI_TEST_TASKBAR="+taskbarDir,
		"GONAVI_TEST_ROOT="+tempDir,
	)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("read-only machine shortcut test failed: %v\n%s", err, out)
	}
}
