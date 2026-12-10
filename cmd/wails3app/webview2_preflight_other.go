//go:build !windows && wails3

package main

func preflightWindowsWebView2(_ string) bool {
	return true
}
