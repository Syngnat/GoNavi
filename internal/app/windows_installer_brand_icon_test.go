package app

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// The MSI install-time brand icon restore ships as a standalone PowerShell
// file next to installer.wxs. These tests keep its contract aligned with the
// Go data-root resolution (internal/appdata) and the embedded shortcut repair
// script, so a reinstall keeps restoring the persisted selection.
func readWindowsInstallerBrandIconScript(t *testing.T) string {
	t.Helper()
	data, err := os.ReadFile(filepath.Join("..", "..", "build", "windows", "apply-brand-icon.ps1"))
	if err != nil {
		t.Fatalf("read installer brand icon script: %v", err)
	}
	return string(data)
}

func TestWindowsInstallerBrandIconScriptMirrorsDataRootResolution(t *testing.T) {
	script := readWindowsInstallerBrandIconScript(t)
	for _, token := range []string{
		// Data root: default <USERPROFILE>\.gonavi, redirectable through the
		// bootstrap file's dataRoot field (internal/appdata/root.go).
		`'.gonavi'`,
		`storage_root.json`,
		`dataRoot`,
		// Brand state pointer. The pointer is the only authority: legacy
		// content-addressed ICO files must never be guessed from (they are
		// never pruned and survive uninstall, so guessing resurrects an icon
		// the user never selected). Mirrors the Go loader.
		`active-icon.txt`,
		`$iconName = $candidate`,
		// The profile is derived from the AppDataFolder property because the
		// deferred action runs as SYSTEM.
		`$ApplicationDataFolder`,
		`[IO.Path]::GetDirectoryName([IO.Path]::GetDirectoryName($appDataRoot))`,
	} {
		if !strings.Contains(script, token) {
			t.Fatalf("installer brand icon script missing %q:\n%s", token, script)
		}
	}
}

// 回归防线：安装期不得再按修改时间挑最新的 gonavi-brand-*.ico。内容寻址 ICO
// 从不清理、卸载也刻意保留，猜测会把用户从未选择过的图标（旧版默认吉祥物）
// 恢复到新建快捷方式上，而应用内选择器仍显示默认值——这正是用户报告的现象，
// 且因为安装器早于首次启动运行而更难诊断。只检查可执行代码行，注释（含本
// 契约的说明文字）不参与判定。
func TestWindowsInstallerBrandIconScriptNeverGuessesFromResidualIcons(t *testing.T) {
	script := readWindowsInstallerBrandIconScript(t)
	var code strings.Builder
	for _, line := range strings.Split(script, "\n") {
		if strings.HasPrefix(strings.TrimSpace(line), "#") {
			continue
		}
		code.WriteString(line)
		code.WriteString("\n")
	}
	executable := code.String()
	for _, forbidden := range []string{
		// The residual ICO glob and the mtime ordering that turned it into a
		// "current selection" guess.
		`gonavi-brand-*.ico`,
		`LastWriteTime`,
		`Sort-Object`,
	} {
		if strings.Contains(executable, forbidden) {
			t.Fatalf("installer brand icon script must not guess an icon from residual ICO files, found %q in executable code:\n%s", forbidden, executable)
		}
	}
	// The icon name may only ever come from active-icon.txt, never from a
	// directory scan.
	if strings.Contains(executable, `-Filter 'gonavi-brand`) {
		t.Fatalf("installer brand icon script must resolve the icon from active-icon.txt only:\n%s", executable)
	}
}

func TestWindowsInstallerBrandIconScriptAppliesShortcutIconSafely(t *testing.T) {
	script := readWindowsInstallerBrandIconScript(t)
	for _, token := range []string{
		// MSI writes the AppUserModel property bag on its shortcuts; a
		// WScript.Shell save or replacement drops it, so the relaunch
		// identity must be restored with the ID (pid 5) written last.
		`new PROPERTYKEY(PKEY_AppUserModel, 2), "\"" + targetPath + "\"")`,
		`new PROPERTYKEY(PKEY_AppUserModel, 3), iconPath)`,
		`new PROPERTYKEY(PKEY_AppUserModel, 4), "GoNavi")`,
		`new PROPERTYKEY(PKEY_AppUserModel, 5), applicationUserModelID)`,
		// The Start menu ignores in-place IconLocation rewrites; the shortcut
		// must be replaced as a whole file, with leftovers of a killed run
		// cleaned up on the next install.
		`-gonavi-apply-`,
		`Move-Item -LiteralPath $replacementPath -Destination $shortcutPath -Force`,
		`'*-gonavi-apply-*.lnk'`,
		`$isDesktopShortcut = Test-BrandSameFilePath $shortcutPath $DesktopShortcut`,
		`if ($isDesktopShortcut) {`,
	} {
		if !strings.Contains(script, token) {
			t.Fatalf("installer brand icon script missing %q:\n%s", token, script)
		}
	}
	desktopBranch := strings.Index(script, `if ($isDesktopShortcut) {`)
	replacement := strings.Index(script, `Move-Item -LiteralPath $replacementPath -Destination $shortcutPath -Force`)
	if desktopBranch < 0 || replacement < 0 || desktopBranch > replacement {
		t.Fatalf("desktop in-place save must precede the Start menu whole-file replacement:\n%s", script)
	}
	if !strings.Contains(script[desktopBranch:replacement], `$shortcut.Save()`) {
		t.Fatalf("desktop shortcut branch must save in place:\n%s", script)
	}
	pid2 := strings.Index(script, `new PROPERTYKEY(PKEY_AppUserModel, 2), "\"" + targetPath + "\"")`)
	pid3 := strings.Index(script, `new PROPERTYKEY(PKEY_AppUserModel, 3), iconPath)`)
	pid4 := strings.Index(script, `new PROPERTYKEY(PKEY_AppUserModel, 4), "GoNavi")`)
	pid5 := strings.Index(script, `new PROPERTYKEY(PKEY_AppUserModel, 5), applicationUserModelID)`)
	if !(pid2 < pid3 && pid3 < pid4 && pid4 < pid5) {
		t.Fatalf("relaunch properties must be written before AppUserModel.ID:\n%s", script)
	}
}

// 安全边界契约：机器层公共快捷方式不得授予 BUILTIN\Users 修改权限（防止跨用户
// 篡改 TargetPath/Arguments 劫持执行），且安装期 SYSTEM 上下文必须校验 dataRoot
// 边界、拒绝 ReparsePoint/非合法 ICO、并将图标暂存至管理员目录，且禁止在安装期向
// 用户可写目录写入日志文件。
func TestWindowsInstallerBrandIconScriptEnforcesPrivilegeBoundaries(t *testing.T) {
	script := readWindowsInstallerBrandIconScript(t)
	for _, forbidden := range []string{
		`S-1-5-32-545`,
		`icacls.exe`,
		`Restore-GoNaviShortcutUserModifyGrant`,
	} {
		if strings.Contains(script, forbidden) {
			t.Fatalf("installer brand icon script must not grant Users modify ACLs, found %q:\n%s", forbidden, script)
		}
	}
	for _, required := range []string{
		`function Test-GoNaviLocalDrivePath`,
		`function Test-GoNaviPathWithinRoot`,
		`function Test-GoNaviPathHasReparsePoint`,
		`function Test-GoNaviValidIcoBytes`,
		`function Copy-GoNaviStagedBrandIcon`,
		`Test-GoNaviPathWithinRoot -CandidatePath $configuredRoot -RootPath $userProfile`,
		`[IO.FileAttributes]::ReparsePoint`,
	} {
		if !strings.Contains(script, required) {
			t.Fatalf("installer brand icon script missing security guard %q:\n%s", required, script)
		}
	}
	// The install (SYSTEM) flow after Invoke-GoNaviShellAssocRefresh must never
	// assign $script:ApplyBrandIconLogFile inside a user-writable directory.
	installIdx := strings.LastIndex(script, "Invoke-GoNaviShellAssocRefresh")
	if installIdx < 0 {
		t.Fatalf("could not locate install flow marker:\n%s", script)
	}
	installFlow := script[installIdx:]
	if strings.Contains(installFlow, `$script:ApplyBrandIconLogFile =`) {
		t.Fatalf("install SYSTEM flow must not configure a log file in user-writable directories:\n%s", installFlow)
	}
}

// 卸载清理契约：移除启动期迁移到用户层的开始菜单快捷方式与指向卸载目标
// 的任务栏固定项；外来/存活的快捷方式必须保留，死固定项还要求图标归属证
// 据（位于用户品牌图标目录内）才能认领删除。
func TestWindowsInstallerBrandIconScriptUninstallCleanup(t *testing.T) {
	script := readWindowsInstallerBrandIconScript(t)
	for _, token := range []string{
		`[switch]$UninstallCleanup`,
		`function Remove-GoNaviUserShortcutsForUninstall`,
		`GoNavi*.lnk`,
		`User Pinned\TaskBar`,
		`Start Menu\Programs`,
		// Ownership evidence for dead pins: icon inside the user's
		// brand-icon directory (same rule as the runtime repair script).
		`'.gonavi\application-icons'`,
		`$ownedIconPrefix`,
		// The all-apps list only rebuilds when its host restarts.
		`StartMenuExperienceHost`,
		`uninstall removed GoNavi shortcut`,
	} {
		if !strings.Contains(script, token) {
			t.Fatalf("installer uninstall cleanup missing %q:\n%s", token, script)
		}
	}
	// The cleanup branch must run before the install flow and exit.
	uninstallIndex := strings.Index(script, "if ($UninstallCleanup) {")
	installIndex := strings.Index(script, `$iconDir = [IO.Path]::Combine($activeRoot, 'application-icons')`)
	if uninstallIndex < 0 || installIndex < 0 || uninstallIndex > installIndex {
		t.Fatalf("uninstall cleanup dispatch must precede the install flow\n%s", script)
	}
}

func TestWindowsInstallerBrandIconScriptStaysPowerShell51Safe(t *testing.T) {
	script := readWindowsInstallerBrandIconScript(t)
	// Windows PowerShell 5.1 only allows Split-Path -LiteralPath together
	// with -Resolve; -Parent/-Leaf throw AmbiguousParameterSet at runtime
	// (silently swallowed by catch blocks).
	if strings.Contains(script, "Split-Path -LiteralPath") {
		t.Fatalf("PowerShell 5.1-incompatible Split-Path usage found:\n%s", script)
	}
	// Windows PowerShell 5.1 reads a BOM-less .ps1 as ANSI; ASCII-only keeps
	// every code page identical.
	for _, r := range script {
		if r > 0x7f {
			t.Fatalf("installer brand icon script must remain ASCII-only, found %q", r)
		}
	}
}

func TestWindowsInstallerBrandIconScriptRefreshesShellAssociations(t *testing.T) {
	script := readWindowsInstallerBrandIconScript(t)
	for _, token := range []string{
		`SHCNE_ASSOCCHANGED`,
		`NotifyAssociationsChanged`,
		`function Invoke-GoNaviShellAssocRefresh`,
	} {
		if !strings.Contains(script, token) {
			t.Fatalf("installer brand icon script missing %q:\n%s", token, script)
		}
	}
	uninstallIdx := strings.Index(script, "if ($UninstallCleanup) {")
	installRefreshCall := strings.LastIndex(script, "Invoke-GoNaviShellAssocRefresh")
	installAppDataExit := strings.LastIndex(script, "if ([string]::IsNullOrWhiteSpace($ApplicationDataFolder)) {")
	stateCheckExit := strings.Index(script, "if ([string]::IsNullOrWhiteSpace($iconName)) {")
	if uninstallIdx < 0 || installRefreshCall < 0 || installAppDataExit < 0 || stateCheckExit < 0 {
		t.Fatalf("could not locate shell assoc refresh call or install early-exit guards:\n%s", script)
	}
	// Make sure Invoke-GoNaviShellAssocRefresh runs in the install branch (after
	// the UninstallCleanup branch) and before any install early-exit guard.
	if installRefreshCall <= uninstallIdx || installRefreshCall >= installAppDataExit || installRefreshCall >= stateCheckExit {
		t.Fatalf("Invoke-GoNaviShellAssocRefresh must run in install flow before early exits:\n%s", script)
	}
}

func TestWindowsInstallerBrandIconScriptUsesNonBlockingShellNotifications(t *testing.T) {
	script := readWindowsInstallerBrandIconScript(t)
	if !strings.Contains(script, "SHCNF_FLUSHNOWAIT = 0x2000") {
		t.Fatalf("installer brand icon script must define async SHCNF_FLUSHNOWAIT (0x2000) to avoid hanging Session 0 / SYSTEM msiexec custom actions:\n%s", script)
	}
	if strings.Contains(script, "SHCNF_FLUSH =") || strings.Contains(script, "| SHCNF_FLUSH)") || strings.Contains(script, "| SHCNF_FLUSH,") {
		t.Fatalf("installer brand icon script must not use synchronous blocking SHCNF_FLUSH inside msiexec:\n%s", script)
	}
	for _, token := range []string{
		"SHCNF_PATHW | SHCNF_FLUSHNOWAIT",
		"SHCNF_IDLIST | SHCNF_FLUSHNOWAIT",
	} {
		if !strings.Contains(script, token) {
			t.Fatalf("installer brand icon script missing async Shell notification %q", token)
		}
	}
}
