package appdata

import (
	"slices"
	"testing"
)

func TestDefaultWindowsWebView2MemoryTuning(t *testing.T) {
	t.Setenv("GONAVI_DISABLE_WEBVIEW2_MEMORY_FLAGS", "")

	features := DefaultWindowsWebView2DisabledFeatures()
	for _, want := range []string{"Translate", "BackForwardCache", "MediaRouter"} {
		if !slices.Contains(features, want) {
			t.Fatalf("disabled features %v missing %q", features, want)
		}
	}

	args := DefaultWindowsWebView2BrowserArgs()
	for _, want := range []string{
		"--disable-background-networking",
		"--disable-component-update",
		"--renderer-process-limit=2",
		"--disable-gpu-shader-disk-cache",
		"--disable-extensions",
		"--disable-default-apps",
		"--disable-client-side-phishing-detection",
		"--disk-cache-size=16777216",
		"--media-cache-size=4194304",
	} {
		if !slices.Contains(args, want) {
			t.Fatalf("browser args %v missing %q", args, want)
		}
	}
}

func TestDefaultWindowsWebView2MemoryTuningCanBeDisabledViaEnv(t *testing.T) {
	t.Setenv("GONAVI_DISABLE_WEBVIEW2_MEMORY_FLAGS", "1")
	if got := DefaultWindowsWebView2DisabledFeatures(); len(got) != 0 {
		t.Fatalf("disabled features = %v, want empty when opted out", got)
	}
	if got := DefaultWindowsWebView2BrowserArgs(); len(got) != 0 {
		t.Fatalf("browser args = %v, want empty when opted out", got)
	}
}
