//go:build !bindings && !wails3

package main

import (
	"os"
	"strings"
	"sync"

	"GoNavi-Wails/shared/i18n"

	"github.com/wailsapp/wails/v2/pkg/menu"
)

// macOS 菜单栏「GoNavi 设置」「主题」「驱动管理」「关于」菜单向前端派发的事件。
//
// 原生菜单只能放文字菜单项（Wails v2 的 MenuItem 没有图标字段），点击后
// 由前端复用标题栏同名按钮的处理函数，保证两处入口行为一致。
const (
	nativeOpenPreferencesEvent   = "gonavi:native-open-preferences"
	nativeToggleThemeEvent       = "gonavi:native-toggle-theme"
	nativeOpenThemeSettingsEvent = "gonavi:native-open-theme-settings"
	nativeOpenDriversEvent       = "gonavi:native-open-drivers"
	nativeCheckUpdateEvent       = "gonavi:native-check-update"
	nativeOpenAboutEvent         = "gonavi:native-open-about"
	// nativeMenuLanguageEvent 由前端在界面语言变化时发出，携带语言代码。
	// 语言偏好只存在前端持久化里，Go 启动时拿不到，所以菜单先按环境变量
	// 猜一个语言渲染，前端就绪后再按这个事件校正标签。
	nativeMenuLanguageEvent = "gonavi:native-menu-language"
	// nativeMenuThemeEvent 由前端在主题模式变化时发出，携带 "light" / "dark"。
	// 「切换主题」子项的标签要说明点击后会切到哪个模式，所以菜单需要知道当前模式。
	nativeMenuThemeEvent = "gonavi:native-menu-theme"
	// nativeMenuSyncEvent 在启动首帧或语言与主题同时变更时合并上报，减少原生菜单重建次数。
	nativeMenuSyncEvent = "gonavi:native-menu-sync"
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

// macPreferencesMenu 是菜单栏上并列的四个顶层菜单：GoNavi 设置 / 主题 / 驱动管理 / 关于。
//
// macOS 菜单栏顶层项必须挂子菜单才能响应点击，所以「驱动管理」只有一个子项，
// 动作放在子项上；「主题」有两个子项：切换亮暗模式、打开主题设置；「关于」有两个
// 子项：检查更新、打开关于页。
//
// 所有状态更新、标签改写与 MenuUpdateApplicationMenu 调用都在 mu 下串行化，
// 防止前端并发事件导致 Localizer / MenuItem 数据竞争或原生菜单重建竞态。
type macPreferencesMenu struct {
	mu            sync.Mutex
	onMenuUpdate  func()
	root          *menu.MenuItem
	preferences   *menu.MenuItem
	themeRoot     *menu.MenuItem
	theme         *menu.MenuItem
	themeSettings *menu.MenuItem
	driversRoot   *menu.MenuItem
	drivers       *menu.MenuItem
	aboutRoot     *menu.MenuItem
	checkUpdate   *menu.MenuItem
	about         *menu.MenuItem
	localizer     *i18n.Localizer
	// darkMode 是前端最近一次同步过来的主题模式；启动时前端还没就绪，先按亮色渲染。
	darkMode bool
}

// newMacPreferencesMenu 构建菜单栏里的「GoNavi 设置」「主题」「驱动管理」「关于」四个顶层菜单。
//
// 刻意不绑定快捷键：⌘, 已被前端的「快捷键管理」占用，且前端快捷键可由用户
// 自定义；原生加速键会在 WebView 之前截获按键，写死在这里会让用户的自定义失效。
func newMacPreferencesMenu(localizer *i18n.Localizer, emit func(event string)) *macPreferencesMenu {
	emitOnClick := func(event string) menu.Callback {
		return func(_ *menu.CallbackData) {
			if emit != nil {
				emit(event)
			}
		}
	}
	m := &macPreferencesMenu{
		preferences:   menu.Text("", nil, emitOnClick(nativeOpenPreferencesEvent)),
		theme:         menu.Text("", nil, emitOnClick(nativeToggleThemeEvent)),
		themeSettings: menu.Text("", nil, emitOnClick(nativeOpenThemeSettingsEvent)),
		drivers:       menu.Text("", nil, emitOnClick(nativeOpenDriversEvent)),
		checkUpdate:   menu.Text("", nil, emitOnClick(nativeCheckUpdateEvent)),
		about:         menu.Text("", nil, emitOnClick(nativeOpenAboutEvent)),
		localizer:     localizer,
	}
	m.root = menu.SubMenu("", menu.NewMenuFromItems(m.preferences))
	m.themeRoot = menu.SubMenu("", menu.NewMenuFromItems(m.theme, m.themeSettings))
	m.driversRoot = menu.SubMenu("", menu.NewMenuFromItems(m.drivers))
	m.aboutRoot = menu.SubMenu("", menu.NewMenuFromItems(m.checkUpdate, m.about))
	m.relabelLocked()
	return m
}

func (m *macPreferencesMenu) bindMenuUpdater(update func()) {
	if m == nil {
		return
	}
	m.mu.Lock()
	m.onMenuUpdate = update
	m.mu.Unlock()
}

// topLevelItems 按菜单栏从左到右的顺序返回要追加的顶层菜单。
func (m *macPreferencesMenu) topLevelItems() []*menu.MenuItem {
	if m == nil {
		return nil
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	return []*menu.MenuItem{m.root, m.themeRoot, m.driversRoot, m.aboutRoot}
}

// setTheme 同步前端当前主题模式（"dark" 之外一律按亮色处理）；返回 true 表示
// 「切换主题」的标签有变化并在锁内完成了原生菜单刷新。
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
	m.updateMenuLocked()
	return true
}

// setLanguage 切换菜单语言；返回 true 表示标签有变化并在锁内完成了原生菜单刷新。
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
	m.updateMenuLocked()
	return true
}

// syncPreferences 在单次持锁内合并应用语言与主题变更，避免启动首帧触发两次菜单重建。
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
		m.updateMenuLocked()
		return true
	case themeChanged:
		m.relabelThemeLocked()
		m.updateMenuLocked()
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
	// 标签直接说明点击后的结果：当前是亮色就叫「切换暗色模式」，反之亦然。
	if m.darkMode {
		m.theme.SetLabel(m.translateLocked("app.native_menu.theme.to_light"))
	} else {
		m.theme.SetLabel(m.translateLocked("app.native_menu.theme.to_dark"))
	}
}

func (m *macPreferencesMenu) relabelLocked() {
	m.root.SetLabel(m.translateLocked("app.sidebar.settings"))
	m.preferences.SetLabel(m.translateLocked("app.settings.group.preferences.title"))
	m.themeRoot.SetLabel(m.translateLocked("app.titlebar.theme"))
	m.relabelThemeLocked()
	m.themeSettings.SetLabel(m.translateLocked("app.native_menu.theme_settings"))
	// 顶层与子项复用同一个文案：驱动管理没有「切换」「关于 GoNavi」那样的动词/
	// 限定语，标题栏按钮用的也是这个 key，两处入口叫法保持一致。
	m.driversRoot.SetLabel(m.translateLocked("app.tools.entry.drivers.title"))
	m.drivers.SetLabel(m.translateLocked("app.tools.entry.drivers.title"))
	m.aboutRoot.SetLabel(m.translateLocked("app.settings.group.about.title"))
	// 检查更新复用关于页「检查更新」按钮的文案，两处入口叫法一致。
	m.checkUpdate.SetLabel(m.translateLocked("app.about.action.check_updates"))
	m.about.SetLabel(m.translateLocked("app.native_menu.about"))
}

func (m *macPreferencesMenu) updateMenuLocked() {
	if m.onMenuUpdate != nil {
		m.onMenuUpdate()
	}
}

// resolveStartupMenuLanguage 从 POSIX 语言环境变量猜首帧菜单语言。
//
// 从 Finder 启动的 .app 通常没有这些变量，会落到英文；前端就绪后发出的
// nativeMenuLanguageEvent 会立即校正，所以这里只求「大多数终端启动时不闪」。
func resolveStartupMenuLanguage() i18n.Language {
	candidates := make([]string, 0, 3)
	for _, name := range []string{"LC_ALL", "LC_MESSAGES", "LANG"} {
		if value := os.Getenv(name); value != "" {
			// 形如 zh_CN.UTF-8：去掉编码后缀交给 NormalizeLanguage。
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
