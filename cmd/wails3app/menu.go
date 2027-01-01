//go:build wails3

package main

import (
	"os"
	"strings"
	"sync"

	"GoNavi-Wails/shared/i18n"

	"github.com/wailsapp/wails/v3/pkg/application"
)

const (
	nativeOpenPreferencesEvent   = "gonavi:native-open-preferences"
	nativeToggleThemeEvent       = "gonavi:native-toggle-theme"
	nativeOpenThemeSettingsEvent = "gonavi:native-open-theme-settings"
	nativeOpenDriversEvent       = "gonavi:native-open-drivers"
	nativeCheckUpdateEvent       = "gonavi:native-check-update"
	nativeOpenAboutEvent         = "gonavi:native-open-about"
	nativeMenuLanguageEvent      = "gonavi:native-menu-language"
	nativeMenuThemeEvent         = "gonavi:native-menu-theme"
	nativeMenuSyncEvent          = "gonavi:native-menu-sync"
)

type macMenuSyncPayload struct {
	Language    string
	HasLanguage bool
	Theme       string
	HasTheme    bool
}

func unwrapSingleElementSlice(data any) (any, bool) {
	current := data
	for depth := 0; depth < 2; depth++ {
		values, ok := current.([]any)
		if !ok {
			return current, true
		}
		if len(values) != 1 {
			return nil, false
		}
		current = values[0]
	}
	if _, stillSlice := current.([]any); stillSlice {
		return nil, false
	}
	return current, true
}

func normalizeMacMenuSyncPayload(raw macMenuSyncPayload) (macMenuSyncPayload, bool) {
	var normalized macMenuSyncPayload
	if raw.HasLanguage && strings.TrimSpace(raw.Language) != "" {
		normalized.Language = raw.Language
		normalized.HasLanguage = true
	}
	if raw.HasTheme && strings.TrimSpace(raw.Theme) != "" {
		normalized.Theme = raw.Theme
		normalized.HasTheme = true
	}
	return normalized, normalized.HasLanguage || normalized.HasTheme
}

func parseMacMenuStringPayload(data any) (string, bool) {
	unwrapped, ok := unwrapSingleElementSlice(data)
	if !ok {
		return "", false
	}
	value, ok := unwrapped.(string)
	if !ok || strings.TrimSpace(value) == "" {
		return "", false
	}
	return value, true
}

func parseMacMenuSyncPayload(data any) (macMenuSyncPayload, bool) {
	unwrapped, ok := unwrapSingleElementSlice(data)
	if !ok {
		return macMenuSyncPayload{}, false
	}
	switch value := unwrapped.(type) {
	case macMenuSyncPayload:
		return normalizeMacMenuSyncPayload(value)
	case *macMenuSyncPayload:
		if value == nil {
			return macMenuSyncPayload{}, false
		}
		return normalizeMacMenuSyncPayload(*value)
	case map[string]any:
		var payload macMenuSyncPayload
		if rawLang, ok := value["language"].(string); ok {
			payload.Language = rawLang
			payload.HasLanguage = true
		}
		if rawTheme, ok := value["theme"].(string); ok {
			payload.Theme = rawTheme
			payload.HasTheme = true
		}
		return normalizeMacMenuSyncPayload(payload)
	case map[string]string:
		var payload macMenuSyncPayload
		if rawLang, ok := value["language"]; ok {
			payload.Language = rawLang
			payload.HasLanguage = true
		}
		if rawTheme, ok := value["theme"]; ok {
			payload.Theme = rawTheme
			payload.HasTheme = true
		}
		return normalizeMacMenuSyncPayload(payload)
	default:
		return macMenuSyncPayload{}, false
	}
}

// macMenuSection is a top-level menu row plus the submenu it opens. Wails v3's
// Menu.SetLabel only renames the submenu; the row shown in the macOS menu bar
// keeps its own label, so both must be kept in sync.
type macMenuSection struct {
	item *application.MenuItem
	menu *application.Menu
}

func (s macMenuSection) setLabel(label string) {
	if s.item != nil {
		s.item.SetLabel(label)
	}
	if s.menu != nil {
		s.menu.SetLabel(label)
	}
}

// macPreferencesMenu is the v3 port of the v2 preferences menu: four top-level
// menus that dispatch the same frontend events, relabelled when the frontend
// reports a language or theme change.
//
// All state mutations, relabelling, and full Menu.Update rebuilds are
// serialized under mu: Wails v3 dispatches each event listener on its own
// goroutine, and calling MenuItem.SetLabel concurrently with Menu.Update
// races on item.impl / NSMenuItem destruction on macOS.
type macPreferencesMenu struct {
	mu            sync.Mutex
	appMenu       *application.Menu
	onMenuUpdate  func()
	root          macMenuSection
	preferences   *application.MenuItem
	themeRoot     macMenuSection
	theme         *application.MenuItem
	themeSettings *application.MenuItem
	driversRoot   macMenuSection
	drivers       *application.MenuItem
	aboutRoot     macMenuSection
	checkUpdate   *application.MenuItem
	about         *application.MenuItem
	localizer     *i18n.Localizer
	darkMode      bool
	emit          func(string)
}

func newMacPreferencesMenu(localizer *i18n.Localizer, emit func(string)) *macPreferencesMenu {
	return &macPreferencesMenu{localizer: localizer, emit: emit}
}

func (m *macPreferencesMenu) click(event string) func(*application.Context) {
	return func(*application.Context) {
		if m.emit != nil {
			m.emit(event)
		}
	}
}

// addMenuSection appends a top-level submenu and captures both the visible row
// and the menu its child items are added to.
func addMenuSection(parent *application.Menu, label string) macMenuSection {
	submenu := parent.AddSubmenu(label)
	var item *application.MenuItem
	for index := 0; ; index++ {
		candidate := parent.ItemAt(index)
		if candidate == nil {
			break
		}
		item = candidate
	}
	return macMenuSection{item: item, menu: submenu}
}

func (m *macPreferencesMenu) appendTo(menu *application.Menu) {
	if m == nil || menu == nil {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()

	m.appMenu = menu
	m.root = addMenuSection(menu, "")
	m.preferences = m.root.menu.Add("")
	m.preferences.OnClick(m.click(nativeOpenPreferencesEvent))
	m.themeRoot = addMenuSection(menu, "")
	m.theme = m.themeRoot.menu.Add("")
	m.theme.OnClick(m.click(nativeToggleThemeEvent))
	m.themeSettings = m.themeRoot.menu.Add("")
	m.themeSettings.OnClick(m.click(nativeOpenThemeSettingsEvent))
	m.driversRoot = addMenuSection(menu, "")
	m.drivers = m.driversRoot.menu.Add("")
	m.drivers.OnClick(m.click(nativeOpenDriversEvent))
	m.aboutRoot = addMenuSection(menu, "")
	m.checkUpdate = m.aboutRoot.menu.Add("")
	m.checkUpdate.OnClick(m.click(nativeCheckUpdateEvent))
	m.about = m.aboutRoot.menu.Add("")
	m.about.OnClick(m.click(nativeOpenAboutEvent))
	m.relabelLocked()
}

// setTheme updates only the leaf theme-toggle MenuItem label under mu without
// calling Menu.Update(), avoiding unnecessary NSMenu rebuilds on theme toggles.
func (m *macPreferencesMenu) setTheme(mode string) bool {
	if m == nil {
		return false
	}
	m.mu.Lock()
	defer m.mu.Unlock()

	if !m.updateDarkModeLocked(mode) {
		return false
	}
	m.relabelThemeLocked()
	return true
}

// setLanguage relabels every section/item and rebuilds the native menu under
// mu so macOS top-level NSMenu titles refresh atomically.
func (m *macPreferencesMenu) setLanguage(value string) bool {
	if m == nil {
		return false
	}
	m.mu.Lock()
	defer m.mu.Unlock()

	if !m.updateLanguageLocked(value) {
		return false
	}
	m.relabelLocked()
	m.rebuildMenuLocked()
	return true
}

// syncPreferences coalesces language and theme updates into a single locked
// pass: language changes perform one relabel + Menu.Update(), while theme-only
// changes update only the leaf theme toggle item.
func (m *macPreferencesMenu) syncPreferences(payload macMenuSyncPayload) bool {
	if m == nil {
		return false
	}
	m.mu.Lock()
	defer m.mu.Unlock()

	languageChanged := payload.HasLanguage && m.updateLanguageLocked(payload.Language)
	themeChanged := payload.HasTheme && m.updateDarkModeLocked(payload.Theme)

	switch {
	case languageChanged:
		m.relabelLocked()
		m.rebuildMenuLocked()
		return true
	case themeChanged:
		m.relabelThemeLocked()
		return true
	default:
		return false
	}
}

func (m *macPreferencesMenu) updateDarkModeLocked(mode string) bool {
	dark := strings.EqualFold(strings.TrimSpace(mode), "dark")
	if dark == m.darkMode {
		return false
	}
	m.darkMode = dark
	return true
}

func (m *macPreferencesMenu) updateLanguageLocked(value string) bool {
	if m.localizer == nil {
		return false
	}
	language, ok := i18n.NormalizeLanguage(value)
	if !ok || language == m.localizer.Language() {
		return false
	}
	m.localizer.SetLanguage(language)
	return true
}

func (m *macPreferencesMenu) translateLocked(key string) string {
	if m.localizer == nil {
		return key
	}
	return m.localizer.T(key, nil)
}

func (m *macPreferencesMenu) relabelThemeLocked() {
	if m.theme == nil {
		return
	}
	if m.darkMode {
		m.theme.SetLabel(m.translateLocked("app.native_menu.theme.to_light"))
	} else {
		m.theme.SetLabel(m.translateLocked("app.native_menu.theme.to_dark"))
	}
}

func (m *macPreferencesMenu) relabelLocked() {
	m.root.setLabel(m.translateLocked("app.sidebar.settings"))
	if m.preferences != nil {
		m.preferences.SetLabel(m.translateLocked("app.settings.group.preferences.title"))
	}
	m.themeRoot.setLabel(m.translateLocked("app.titlebar.theme"))
	m.relabelThemeLocked()
	if m.themeSettings != nil {
		m.themeSettings.SetLabel(m.translateLocked("app.native_menu.theme_settings"))
	}
	m.driversRoot.setLabel(m.translateLocked("app.tools.entry.drivers.title"))
	if m.drivers != nil {
		m.drivers.SetLabel(m.translateLocked("app.tools.entry.drivers.title"))
	}
	m.aboutRoot.setLabel(m.translateLocked("app.settings.group.about.title"))
	if m.checkUpdate != nil {
		m.checkUpdate.SetLabel(m.translateLocked("app.about.action.check_updates"))
	}
	if m.about != nil {
		m.about.SetLabel(m.translateLocked("app.native_menu.about"))
	}
}

func (m *macPreferencesMenu) rebuildMenuLocked() {
	if m.onMenuUpdate != nil {
		m.onMenuUpdate()
		return
	}
	if m.appMenu != nil {
		m.appMenu.Update()
	}
}

// resolveStartupMenuLanguage guesses the first-frame menu language from the
// POSIX locale; the frontend corrects it as soon as it reports its preference.
func resolveStartupMenuLanguage() i18n.Language {
	candidates := make([]string, 0, 3)
	for _, name := range []string{"LC_ALL", "LC_MESSAGES", "LANG"} {
		if value := os.Getenv(name); value != "" {
			for i, r := range value {
				if r == '.' || r == '@' {
					value = value[:i]
					break
				}
			}
			candidates = append(candidates, value)
		}
	}
	return i18n.ResolveLanguage("", candidates)
}
