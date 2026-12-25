//go:build !windows && wails3

package main

import "log"

func reportStartupFailure(stage, detail, browserPath string, stack []byte) {
	log.Printf("startup failure [%s]: %s (webview2=%q)\n%s", stage, detail, browserPath, string(stack))
}
