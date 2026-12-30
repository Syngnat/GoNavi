//go:build wails3

package main

import (
	"reflect"
	"runtime"
	"sync"
	"sync/atomic"
	"testing"

	"GoNavi-Wails/shared/i18n"

	"github.com/wailsapp/wails/v3/pkg/application"
)

func collectAllMenuLabels(menu *application.Menu) []string {
	var labels []string
	for index := 0; ; index++ {
		item := menu.ItemAt(index)
		if item == nil {
			return labels
		}
		labels = append(labels, item.Label())
		if sub := item.GetSubmenu(); sub != nil {
			labels = append(labels, collectAllMenuLabels(sub)...)
		}
	}
}

func TestMacPreferencesMenuLabelsTopLevelItems(t *testing.T) {
	localizer, err := i18n.NewLocalizer(i18n.LanguageZhCN)
	if err != nil {
		t.Fatalf("NewLocalizer() error = %v", err)
	}
	preferences := newMacPreferencesMenu(localizer, nil)
	menu := application.NewMenu()
	preferences.appendTo(menu)

	labels := func() []string {
		var result []string
		for index := 0; ; index++ {
			item := menu.ItemAt(index)
			if item == nil {
				return result
			}
			result = append(result, item.Label())
		}
	}
	assertLabels := func(want ...string) {
		t.Helper()
		got := labels()
		if len(got) != len(want) {
			t.Fatalf("top-level menu labels = %v, want %v", got, want)
		}
		for index := range want {
			if got[index] != want[index] {
				t.Fatalf("top-level menu labels = %v, want %v", got, want)
			}
		}
	}

	assertLabels("设置", "主题", "驱动管理", "关于")

	if !preferences.setLanguage("en-US") {
		t.Fatal("setLanguage(en-US) = false, want relabel")
	}
	assertLabels("Settings", "Theme", "Driver Manager", "About")
}

func TestMacPreferencesMenuRefreshGranularity(t *testing.T) {
	localizer, err := i18n.NewLocalizer(i18n.LanguageEnUS)
	if err != nil {
		t.Fatalf("NewLocalizer() error = %v", err)
	}
	preferences := newMacPreferencesMenu(localizer, nil)
	var rebuilds atomic.Int32
	preferences.onMenuUpdate = func() {
		rebuilds.Add(1)
	}
	menu := application.NewMenu()
	preferences.appendTo(menu)

	// Theme-only updates must mutate only the leaf toggle item without rebuilding the NSMenu tree.
	if preferences.setTheme("light") {
		t.Fatal("setTheme(light) = true while already in light mode")
	}
	if !preferences.setTheme("dark") {
		t.Fatal("setTheme(dark) = false, want true")
	}
	if got := preferences.theme.Label(); got != "Switch to Light Mode" {
		t.Fatalf("theme label after dark = %q, want %q", got, "Switch to Light Mode")
	}
	if got := rebuilds.Load(); got != 0 {
		t.Fatalf("setTheme rebuild count = %d, want 0", got)
	}
	if preferences.setTheme(" DARK ") {
		t.Fatal("setTheme( DARK ) = true, want idempotent no-op")
	}
	if !preferences.setTheme("unknown") {
		t.Fatal("setTheme(unknown) = false, want fallback to light")
	}
	if got := preferences.theme.Label(); got != "Switch to Dark Mode" {
		t.Fatalf("theme label after fallback = %q, want %q", got, "Switch to Dark Mode")
	}
	if got := rebuilds.Load(); got != 0 {
		t.Fatalf("theme-only rebuild count = %d, want 0", got)
	}

	// Language changes must trigger a full menu rebuild so macOS top-level NSMenu titles refresh.
	if !preferences.setLanguage("zh-CN") {
		t.Fatal("setLanguage(zh-CN) = false, want true")
	}
	if got := rebuilds.Load(); got != 1 {
		t.Fatalf("setLanguage rebuild count = %d, want 1", got)
	}
	if preferences.setLanguage("zh-CN") || preferences.setLanguage("xx-YY") {
		t.Fatal("same or unsupported language unexpectedly returned true")
	}
	if got := rebuilds.Load(); got != 1 {
		t.Fatalf("no-op setLanguage rebuild count = %d, want 1", got)
	}

	// Coalesced sync with both language and theme changes runs one rebuild with both values applied.
	if !preferences.syncPreferences(macMenuSyncPayload{
		Language:    "en-US",
		HasLanguage: true,
		Theme:       "dark",
		HasTheme:    true,
	}) {
		t.Fatal("syncPreferences(en-US, dark) = false, want true")
	}
	if got := rebuilds.Load(); got != 2 {
		t.Fatalf("coalesced language+theme sync rebuild count = %d, want 2", got)
	}
	if got := preferences.root.item.Label(); got != "Settings" {
		t.Fatalf("root label = %q, want Settings", got)
	}
	if got := preferences.theme.Label(); got != "Switch to Light Mode" {
		t.Fatalf("theme label = %q, want Switch to Light Mode", got)
	}

	// Coalesced sync where language already matches and only theme changes avoids menu.Update().
	if !preferences.syncPreferences(macMenuSyncPayload{
		Language:    "en-US",
		HasLanguage: true,
		Theme:       "light",
		HasTheme:    true,
	}) {
		t.Fatal("syncPreferences(same lang, light) = false, want true")
	}
	if got := rebuilds.Load(); got != 2 {
		t.Fatalf("theme-only coalesced sync rebuild count = %d, want 2", got)
	}
	if got := preferences.theme.Label(); got != "Switch to Dark Mode" {
		t.Fatalf("theme label = %q, want Switch to Dark Mode", got)
	}

	// No-op coalesced sync does nothing.
	if preferences.syncPreferences(macMenuSyncPayload{
		Language:    "en-US",
		HasLanguage: true,
		Theme:       "light",
		HasTheme:    true,
	}) {
		t.Fatal("unchanged syncPreferences returned true, want false")
	}
	if got := rebuilds.Load(); got != 2 {
		t.Fatalf("unchanged sync rebuild count = %d, want 2", got)
	}
}

func TestMacPreferencesMenuNilAndPreAppendSafety(t *testing.T) {
	var nilMenu *macPreferencesMenu
	if nilMenu.setTheme("dark") || nilMenu.setLanguage("zh-CN") || nilMenu.syncPreferences(macMenuSyncPayload{Language: "zh-CN", HasLanguage: true}) {
		t.Fatal("nil macPreferencesMenu unexpectedly returned true")
	}

	localizer, err := i18n.NewLocalizer(i18n.LanguageEnUS)
	if err != nil {
		t.Fatalf("NewLocalizer() error = %v", err)
	}
	preferences := newMacPreferencesMenu(localizer, nil)
	if !preferences.setTheme("dark") {
		t.Fatal("setTheme before appendTo returned false")
	}
	if !preferences.setLanguage("zh-CN") {
		t.Fatal("setLanguage before appendTo returned false")
	}
	menu := application.NewMenu()
	preferences.appendTo(menu)
	if got := preferences.root.item.Label(); got != "设置" {
		t.Fatalf("root label after deferred appendTo = %q, want 设置", got)
	}
	if got := preferences.theme.Label(); got != "切换亮色模式" {
		t.Fatalf("theme label after deferred appendTo = %q, want 切换亮色模式", got)
	}
}

func TestMacPreferencesMenuConcurrentSetLanguageAndThemeRace(t *testing.T) {
	localizer, err := i18n.NewLocalizer(i18n.LanguageEnUS)
	if err != nil {
		t.Fatalf("NewLocalizer() error = %v", err)
	}
	preferences := newMacPreferencesMenu(localizer, nil)
	menu := application.NewMenu()

	var inFlight atomic.Int32
	var overlapDetected atomic.Bool
	preferences.onMenuUpdate = func() {
		if inFlight.Add(1) > 1 {
			overlapDetected.Store(true)
		}
		// Walk every MenuItem label inside onMenuUpdate just like macosMenu.processMenu;
		// if Menu.Update ever runs outside the mutex, -race fails immediately.
		_ = collectAllMenuLabels(menu)
		runtime.Gosched()
		inFlight.Add(-1)
	}
	preferences.appendTo(menu)

	var wg sync.WaitGroup
	wg.Add(3)
	go func() {
		defer wg.Done()
		languages := []string{"zh-CN", "en-US", "ja-JP"}
		for i := 0; i < 60; i++ {
			preferences.setLanguage(languages[i%len(languages)])
		}
	}()
	go func() {
		defer wg.Done()
		for i := 0; i < 60; i++ {
			if i%2 == 0 {
				preferences.setTheme("dark")
			} else {
				preferences.setTheme("light")
			}
		}
	}()
	go func() {
		defer wg.Done()
		for i := 0; i < 60; i++ {
			lang := "zh-CN"
			theme := "dark"
			if i%2 == 1 {
				lang = "en-US"
				theme = "light"
			}
			preferences.syncPreferences(macMenuSyncPayload{
				Language:    lang,
				HasLanguage: true,
				Theme:       theme,
				HasTheme:    true,
			})
		}
	}()
	wg.Wait()

	if overlapDetected.Load() {
		t.Fatal("detected concurrent menu.Update() overlap; updates must be strictly serialized")
	}

	preferences.syncPreferences(macMenuSyncPayload{
		Language:    "zh-CN",
		HasLanguage: true,
		Theme:       "dark",
		HasTheme:    true,
	})
	want := []string{
		"设置", "偏好设置",
		"主题", "切换亮色模式", "打开主题设置",
		"驱动管理", "驱动管理",
		"关于", "检查更新", "关于 GoNavi",
	}
	if got := collectAllMenuLabels(menu); !reflect.DeepEqual(got, want) {
		t.Fatalf("final menu labels = %v, want %v", got, want)
	}
}

func TestParseMacMenuPayloads(t *testing.T) {
	cyclic := make([]any, 1)
	cyclic[0] = cyclic

	t.Run("string payload", func(t *testing.T) {
		cases := []struct {
			name   string
			input  any
			want   string
			wantOK bool
		}{
			{name: "direct string", input: "zh-CN", want: "zh-CN", wantOK: true},
			{name: "single-element slice", input: []any{"dark"}, want: "dark", wantOK: true},
			{name: "empty string rejected", input: "", wantOK: false},
			{name: "whitespace string rejected", input: "   ", wantOK: false},
			{name: "wrapped whitespace rejected", input: []any{"  "}, wantOK: false},
			{name: "cyclic slice rejected without overflow", input: cyclic, wantOK: false},
			{name: "multi-element slice", input: []any{"a", "b"}, wantOK: false},
			{name: "nil", input: nil, wantOK: false},
			{name: "number", input: 42, wantOK: false},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				got, ok := parseMacMenuStringPayload(tc.input)
				if ok != tc.wantOK || got != tc.want {
					t.Fatalf("parseMacMenuStringPayload(%#v) = (%q, %v), want (%q, %v)", tc.input, got, ok, tc.want, tc.wantOK)
				}
			})
		}
	})

	t.Run("sync payload", func(t *testing.T) {
		cases := []struct {
			name   string
			input  any
			want   macMenuSyncPayload
			wantOK bool
		}{
			{
				name:   "map with language and theme",
				input:  map[string]any{"language": "zh-CN", "theme": "dark"},
				want:   macMenuSyncPayload{Language: "zh-CN", HasLanguage: true, Theme: "dark", HasTheme: true},
				wantOK: true,
			},
			{
				name:   "single-element wrapped map",
				input:  []any{map[string]any{"language": "en-US", "theme": "light"}},
				want:   macMenuSyncPayload{Language: "en-US", HasLanguage: true, Theme: "light", HasTheme: true},
				wantOK: true,
			},
			{
				name:   "theme only map",
				input:  map[string]any{"theme": "dark"},
				want:   macMenuSyncPayload{Theme: "dark", HasTheme: true},
				wantOK: true,
			},
			{
				name:   "string map",
				input:  map[string]string{"language": "ja-JP"},
				want:   macMenuSyncPayload{Language: "ja-JP", HasLanguage: true},
				wantOK: true,
			},
			{
				name:   "struct pointer",
				input:  &macMenuSyncPayload{Language: "zh-CN", HasLanguage: true},
				want:   macMenuSyncPayload{Language: "zh-CN", HasLanguage: true},
				wantOK: true,
			},
			{
				name:   "struct with blank theme rejected",
				input:  macMenuSyncPayload{Theme: "   ", HasTheme: true},
				wantOK: false,
			},
			{name: "blank fields", input: map[string]any{"language": "  ", "theme": ""}, wantOK: false},
			{name: "cyclic slice rejected without overflow", input: cyclic, wantOK: false},
			{name: "nil pointer", input: (*macMenuSyncPayload)(nil), wantOK: false},
			{name: "unsupported type", input: "zh-CN", wantOK: false},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				got, ok := parseMacMenuSyncPayload(tc.input)
				if ok != tc.wantOK || got != tc.want {
					t.Fatalf("parseMacMenuSyncPayload(%#v) = (%+v, %v), want (%+v, %v)", tc.input, got, ok, tc.want, tc.wantOK)
				}
			})
		}
	})
}
