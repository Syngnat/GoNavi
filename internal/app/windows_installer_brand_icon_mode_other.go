//go:build !windows

package app

// HandleWindowsInstallerBrandIconArgs is Windows-only: the MSI custom actions
// that use this mode never run on other platforms.
func HandleWindowsInstallerBrandIconArgs(args []string) (bool, int) {
	return false, 0
}
