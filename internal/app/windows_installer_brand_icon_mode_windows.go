//go:build windows

package app

import (
	"context"
	"fmt"
	"os"
	"strings"
)

// HandleWindowsInstallerBrandIconArgs serves the MSI brand-icon custom actions.
// The deferred actions run as SYSTEM; launching powershell.exe straight from
// msiexec therefore opened an elevated console window on every install and
// update. msiexec now runs this GUI-subsystem executable instead, and the
// script keeps its CREATE_NO_WINDOW isolation.
func HandleWindowsInstallerBrandIconArgs(args []string) (bool, int) {
	if !isWindowsInstallerBrandIconModeArgs(args) {
		return false, 0
	}
	options, err := parseWindowsInstallerBrandIconOptions(args)
	if err != nil {
		fmt.Fprintf(os.Stderr, "installer brand icon helper: %v\n", err)
		return true, 1
	}

	output, runErr := runWindowsInstallerBrandIconCommand(
		context.Background(),
		windowsInstallerBrandIconTimeout,
		windowsInstallerBrandIconWaitDelay,
		options.PowerShellPath,
		buildWindowsInstallerBrandIconPowerShellArgs(options),
		configureWindowsUpdateCommand,
	)
	if runErr != nil {
		fmt.Fprintf(os.Stderr, "installer brand icon helper failed: %v: %s\n", runErr, strings.TrimSpace(string(output)))
		return true, 1
	}
	return true, 0
}
