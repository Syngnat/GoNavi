//go:build wails3

package main

import (
	"context"
	"sync/atomic"
	"testing"

	"github.com/wailsapp/wails/v3/pkg/application"
)

func TestResolveV3StartURL(t *testing.T) {
	t.Run("uses the same origin as GoNavi v2 on every platform", func(t *testing.T) {
		cases := map[string]string{
			"darwin":  "wails://wails/",
			"linux":   "wails://wails/",
			"windows": "http://wails.localhost/",
		}
		for goos, want := range cases {
			if got := resolveV3StartURL(goos); got != want {
				t.Fatalf("%s: start URL = %q, want %q", goos, got, want)
			}
		}
	})

	t.Run("unknown platforms keep the Wails default", func(t *testing.T) {
		if got := resolveV3StartURL("plan9"); got != "/" {
			t.Fatalf("start URL = %q, want /", got)
		}
	})
}

func TestResolveV3WindowChrome(t *testing.T) {
	t.Run("windows and linux are frameless on an opaque surface", func(t *testing.T) {
		t.Setenv("GONAVI_LOW_MEMORY_MODE", "")
		for _, goos := range []string{"windows", "linux"} {
			frameless, backgroundType, colour, mac := resolveV3WindowChrome(goos)
			if !frameless {
				t.Fatalf("%s: frameless = false, want true", goos)
			}
			if backgroundType != application.BackgroundTypeSolid {
				t.Fatalf("%s: background type = %v, want solid", goos, backgroundType)
			}
			if colour != application.NewRGBA(255, 255, 255, 255) {
				t.Fatalf("%s: background = %#v, want white", goos, colour)
			}
			if mac.TitleBar != (application.MacTitleBar{}) {
				t.Fatalf("%s: unexpected mac window options %#v", goos, mac)
			}
		}
	})

	t.Run("darwin hides the title bar but keeps traffic lights", func(t *testing.T) {
		t.Setenv("GONAVI_LOW_MEMORY_MODE", "")
		frameless, backgroundType, colour, mac := resolveV3WindowChrome("darwin")
		if frameless {
			t.Fatal("darwin should keep the native frame")
		}
		if backgroundType != application.BackgroundTypeTransparent {
			t.Fatalf("background type = %v, want transparent", backgroundType)
		}
		if colour != application.NewRGBA(0, 0, 0, 0) {
			t.Fatalf("background = %#v, want fully transparent", colour)
		}
		if mac.TitleBar != application.MacTitleBarHidden {
			t.Fatalf("title bar = %#v, want MacTitleBarHidden", mac.TitleBar)
		}
		if mac.Backdrop != application.MacBackdropTranslucent {
			t.Fatalf("backdrop = %v, want translucent", mac.Backdrop)
		}
	})

	t.Run("low memory falls back to an opaque surface", func(t *testing.T) {
		t.Setenv("GONAVI_LOW_MEMORY_MODE", "1")
		for _, goos := range []string{"windows", "linux", "darwin"} {
			_, backgroundType, colour, mac := resolveV3WindowChrome(goos)
			if backgroundType != application.BackgroundTypeSolid {
				t.Fatalf("%s: background type = %v, want solid", goos, backgroundType)
			}
			if colour != application.NewRGBA(255, 255, 255, 255) {
				t.Fatalf("%s: background = %#v, want white", goos, colour)
			}
			if mac.Backdrop == application.MacBackdropTranslucent {
				t.Fatalf("%s: low memory must not enable a translucent backdrop", goos)
			}
		}
	})
}

func TestShouldAllowApplicationQuitPreventsReentrantPromptDuringTeardown(t *testing.T) {
	var quitting atomic.Bool
	guardCalls := 0
	prevent := true
	closeGuard := func(context.Context) bool {
		guardCalls++
		return prevent
	}

	if shouldAllowApplicationQuit(&quitting, closeGuard) {
		t.Fatal("expected first close guard interception to block quit")
	}
	if quitting.Load() {
		t.Fatal("expected quitting flag to stay false when close guard intercepts")
	}
	if guardCalls != 1 {
		t.Fatalf("guard calls = %d, want 1", guardCalls)
	}

	// Simulate ForceQuitApplication allowing the retried quit, followed by a
	// re-entrant ShouldQuit triggered by Windows DestroyWindow(WM_DESTROY).
	prevent = false
	if !shouldAllowApplicationQuit(&quitting, closeGuard) {
		t.Fatal("expected allowed quit to pass")
	}
	if !quitting.Load() {
		t.Fatal("expected quitting flag to be set once quit is allowed")
	}
	if guardCalls != 2 {
		t.Fatalf("guard calls = %d, want 2", guardCalls)
	}

	prevent = true
	if !shouldAllowApplicationQuit(&quitting, closeGuard) {
		t.Fatal("expected re-entrant quit during teardown to pass immediately")
	}
	if guardCalls != 2 {
		t.Fatalf("expected re-entrant quit not to re-invoke closeGuard, got %d calls", guardCalls)
	}
}
