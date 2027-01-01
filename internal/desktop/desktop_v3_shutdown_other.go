//go:build wails3 && !windows

package desktop

import "github.com/wailsapp/wails/v3/pkg/application"

func closeApplicationWindowsForQuit(*application.App) bool {
	return false
}

func DestroyRemainingWindowsForExit() {}
