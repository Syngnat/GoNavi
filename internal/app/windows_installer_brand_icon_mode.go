package app

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os/exec"
	"strings"
	"time"
)

const (
	windowsInstallerBrandIconTimeout   = 45 * time.Second
	windowsInstallerBrandIconWaitDelay = 5 * time.Second
)

// windowsInstallerBrandIconModeArg selects the MSI helper entry point. The
// Windows Installer custom actions used to run powershell.exe directly, which
// pops an elevated console window during install/repair (msiexec runs the
// deferred action as SYSTEM, so the window is titled "Administrator: ...").
// Calling the GUI-subsystem GoNavi.exe instead keeps the work identical while
// never creating a console; the helper launches the script with
// CREATE_NO_WINDOW through configureWindowsUpdateCommand.
const windowsInstallerBrandIconModeArg = "--installer-brand-icon"

type windowsInstallerBrandIconOptions struct {
	PowerShellPath        string
	ScriptPath            string
	ApplicationDataFolder string
	StartMenuShortcut     string
	DesktopShortcut       string
	StagedIconDirectory   string
	EnsureDesktopShortcut bool
	UninstallCleanup      bool
	ExpectedTarget        string
}

func isWindowsInstallerBrandIconModeArgs(args []string) bool {
	if len(args) == 0 {
		return false
	}
	return strings.EqualFold(strings.TrimSpace(args[0]), windowsInstallerBrandIconModeArg)
}

func parseWindowsInstallerBrandIconOptions(args []string) (windowsInstallerBrandIconOptions, error) {
	var options windowsInstallerBrandIconOptions
	if !isWindowsInstallerBrandIconModeArgs(args) {
		return options, fmt.Errorf("missing %s mode argument", windowsInstallerBrandIconModeArg)
	}

	flags := flag.NewFlagSet(windowsInstallerBrandIconModeArg, flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	flags.StringVar(&options.PowerShellPath, "powershell", "", "Windows PowerShell executable")
	flags.StringVar(&options.ScriptPath, "script", "", "apply-brand-icon.ps1 path")
	flags.StringVar(&options.ApplicationDataFolder, "app-data", "", "installing user's roaming AppData folder")
	flags.StringVar(&options.StartMenuShortcut, "start-menu", "", "start menu shortcut path")
	flags.StringVar(&options.DesktopShortcut, "desktop", "", "desktop shortcut path")
	flags.StringVar(&options.StagedIconDirectory, "staged-icons", "", "install folder that stages the icon copy")
	flags.BoolVar(&options.EnsureDesktopShortcut, "ensure-desktop-shortcut", false, "restore or retarget the desktop shortcut when it is owned by the installer")
	flags.BoolVar(&options.UninstallCleanup, "uninstall-cleanup", false, "remove user-layer leftovers on uninstall")
	flags.StringVar(&options.ExpectedTarget, "expected-target", "", "executable the removed shortcuts must point at")
	if err := flags.Parse(args[1:]); err != nil {
		return options, fmt.Errorf("parse %s arguments: %w", windowsInstallerBrandIconModeArg, err)
	}
	if flags.NArg() > 0 {
		return options, fmt.Errorf("unexpected %s positional arguments: %s", windowsInstallerBrandIconModeArg, strings.Join(flags.Args(), " "))
	}

	options.PowerShellPath = strings.TrimSpace(options.PowerShellPath)
	options.ScriptPath = strings.TrimSpace(options.ScriptPath)
	options.ApplicationDataFolder = strings.TrimSpace(options.ApplicationDataFolder)
	options.StartMenuShortcut = strings.TrimSpace(options.StartMenuShortcut)
	options.DesktopShortcut = strings.TrimSpace(options.DesktopShortcut)
	options.StagedIconDirectory = strings.TrimSpace(options.StagedIconDirectory)
	options.ExpectedTarget = strings.TrimSpace(options.ExpectedTarget)

	if options.ScriptPath == "" {
		return options, errors.New("installer brand icon script path is required")
	}
	if options.PowerShellPath == "" {
		options.PowerShellPath = "powershell.exe"
	}
	return options, nil
}

// buildWindowsInstallerBrandIconPowerShellArgs mirrors the command lines the
// MSI used to embed, so the script contract (named parameters and the
// trailing-dot trick for folders) stays unchanged.
func buildWindowsInstallerBrandIconPowerShellArgs(options windowsInstallerBrandIconOptions) []string {
	args := []string{
		"-NoProfile",
		"-NonInteractive",
		"-ExecutionPolicy",
		windowsUpdatePowerShellExecutionPolicy,
		"-File",
		options.ScriptPath,
	}
	if options.UninstallCleanup {
		args = append(args, "-UninstallCleanup")
		if options.ApplicationDataFolder != "" {
			args = append(args, "-ApplicationDataFolder", options.ApplicationDataFolder)
		}
		if options.ExpectedTarget != "" {
			args = append(args, "-ExpectedTarget", options.ExpectedTarget)
		}
		return args
	}
	if options.ApplicationDataFolder != "" {
		args = append(args, "-ApplicationDataFolder", options.ApplicationDataFolder)
	}
	if options.StartMenuShortcut != "" {
		args = append(args, "-StartMenuShortcut", options.StartMenuShortcut)
	}
	if options.DesktopShortcut != "" {
		args = append(args, "-DesktopShortcut", options.DesktopShortcut)
	}
	if options.StagedIconDirectory != "" {
		args = append(args, "-StagedIconDirectory", options.StagedIconDirectory)
	}
	if options.ExpectedTarget != "" {
		args = append(args, "-ExpectedTarget", options.ExpectedTarget)
	}
	if options.EnsureDesktopShortcut {
		args = append(args, "-EnsureDesktopShortcut")
	}
	return args
}

// runWindowsInstallerBrandIconCommand executes the MSI brand-icon PowerShell
// script under a strict deadline and pipe WaitDelay so a stalled Shell/COM call
// inside Session 0 never hangs msiexec indefinitely.
func runWindowsInstallerBrandIconCommand(
	parent context.Context,
	timeout time.Duration,
	waitDelay time.Duration,
	commandPath string,
	args []string,
	configure func(*exec.Cmd),
) ([]byte, error) {
	if parent == nil {
		parent = context.Background()
	}
	if timeout <= 0 {
		timeout = windowsInstallerBrandIconTimeout
	}
	if waitDelay <= 0 {
		waitDelay = windowsInstallerBrandIconWaitDelay
	}
	ctx, cancel := context.WithTimeout(parent, timeout)
	defer cancel()

	cmd := exec.CommandContext(ctx, commandPath, args...)
	cmd.WaitDelay = waitDelay
	if configure != nil {
		configure(cmd)
	}
	output, err := cmd.CombinedOutput()
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return output, fmt.Errorf("installer brand icon command timed out after %s: %w", timeout, ctx.Err())
	}
	return output, err
}
