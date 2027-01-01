//go:build wails3 && !windows

package desktop

import "github.com/wailsapp/wails/v3/pkg/application"

func refreshNativeWebViewBounds(*application.WebviewWindow) error {
	return nil
}
