//go:build !bindings && !wails3

package main

import (
	"reflect"
	"runtime"
	"sync"
	"sync/atomic"
	"testing"

	"GoNavi-Wails/shared/i18n"

	"github.com/wailsapp/wails/v2/pkg/menu"
)

func collectV2MenuLabels(items []*menu.MenuItem) []string {
	var labels []string
	for _, item := range items {
		if item == nil {
			continue
		}
		labels = append(labels, item.Label)
		if item.SubMenu != nil {
			labels = append(labels, collectV2MenuLabels(item.SubMenu.Items)...)
		}
	}
	return labels
}

func TestMacPreferencesMenuV2SyncCoalescesUpdate(t *testing.T) {
	localizer, err := i18n.NewLocalizer(i18n.LanguageEnUS)
	if err != nil {
		t.Fatalf("NewLocalizer() error = %v", err)
	}
	preferences := newMacPreferencesMenu(localizer, nil)
	var updates atomic.Int32
	preferences.bindMenuUpdater(func() {
		updates.Add(1)
	})

	if !preferences.syncPreferences(macMenuSyncPayload{
		Language:    "zh-CN",
		HasLanguage: true,
		Theme:       "dark",
		HasTheme:    true,
	}) {
		t.Fatal("syncPreferences(zh-CN, dark) = false, want true")
	}
	if got := updates.Load(); got != 1 {
		t.Fatalf("coalesced sync update count = %d, want 1", got)
	}
	wantZhDark := []string{
		"设置", "偏好设置",
		"主题", "切换亮色模式", "打开主题设置",
		"驱动管理", "驱动管理",
		"关于", "检查更新", "关于 GoNavi",
	}
	if got := collectV2MenuLabels(preferences.topLevelItems()); !reflect.DeepEqual(got, wantZhDark) {
		t.Fatalf("labels after coalesced sync = %v, want %v", got, wantZhDark)
	}

	// Unchanged sync must not invoke MenuUpdateApplicationMenu.
	if preferences.syncPreferences(macMenuSyncPayload{
		Language:    "zh-CN",
		HasLanguage: true,
		Theme:       "dark",
		HasTheme:    true,
	}) {
		t.Fatal("unchanged syncPreferences returned true, want false")
	}
	if got := updates.Load(); got != 1 {
		t.Fatalf("unchanged sync update count = %d, want 1", got)
	}

	// Wails v2 requires MenuUpdateApplicationMenu to push leaf label changes to Cocoa.
	if !preferences.setTheme("light") {
		t.Fatal("setTheme(light) = false, want true")
	}
	if got := updates.Load(); got != 2 {
		t.Fatalf("setTheme update count = %d, want 2", got)
	}
	if got := preferences.theme.Label; got != "切换暗色模式" {
		t.Fatalf("theme label = %q, want 切换暗色模式", got)
	}
}

func TestMacPreferencesMenuV2ConcurrentRace(t *testing.T) {
	localizer, err := i18n.NewLocalizer(i18n.LanguageEnUS)
	if err != nil {
		t.Fatalf("NewLocalizer() error = %v", err)
	}
	preferences := newMacPreferencesMenu(localizer, nil)
	topLevel := preferences.topLevelItems()

	var inFlight atomic.Int32
	var overlapDetected atomic.Bool
	preferences.bindMenuUpdater(func() {
		if inFlight.Add(1) > 1 {
			overlapDetected.Store(true)
		}
		_ = collectV2MenuLabels(topLevel)
		runtime.Gosched()
		inFlight.Add(-1)
	})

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
		t.Fatal("detected concurrent v2 menu update overlap; updates must be strictly serialized")
	}
}

func TestMacPreferencesMenuV2ParsePayloads(t *testing.T) {
	cyclic := make([]any, 1)
	cyclic[0] = cyclic

	if got, ok := parseMacMenuStringPayload([]any{"zh-CN"}); !ok || got != "zh-CN" {
		t.Fatalf("parseMacMenuStringPayload wrapped = (%q, %v), want (zh-CN, true)", got, ok)
	}
	if _, ok := parseMacMenuStringPayload("   "); ok {
		t.Fatal("parseMacMenuStringPayload(blank) = true, want false")
	}
	if _, ok := parseMacMenuStringPayload(cyclic); ok {
		t.Fatal("parseMacMenuStringPayload(cyclic) = true, want false")
	}
	if _, ok := parseMacMenuStringPayload(nil); ok {
		t.Fatal("parseMacMenuStringPayload(nil) = true, want false")
	}
	payload, ok := parseMacMenuSyncPayload(map[string]any{"language": "zh-CN", "theme": "dark"})
	if !ok || !payload.HasLanguage || payload.Language != "zh-CN" || !payload.HasTheme || payload.Theme != "dark" {
		t.Fatalf("parseMacMenuSyncPayload map = (%+v, %v)", payload, ok)
	}
	if _, ok := parseMacMenuSyncPayload(macMenuSyncPayload{Theme: "  ", HasTheme: true}); ok {
		t.Fatal("parseMacMenuSyncPayload blank struct theme = true, want false")
	}
	if _, ok := parseMacMenuSyncPayload(map[string]any{"language": " ", "theme": ""}); ok {
		t.Fatal("parseMacMenuSyncPayload blank fields = true, want false")
	}
	if _, ok := parseMacMenuSyncPayload(cyclic); ok {
		t.Fatal("parseMacMenuSyncPayload(cyclic) = true, want false")
	}
}
