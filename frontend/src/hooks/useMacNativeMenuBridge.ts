import { useEffect, useRef } from 'react';

import { EventsEmit, EventsOn } from '../../wailsjs/runtime';

// Event names shared with mac_preferences_menu.go and cmd/wails3app/menu.go.
export const MAC_NATIVE_MENU_EVENTS = {
  openPreferences: 'gonavi:native-open-preferences',
  toggleTheme: 'gonavi:native-toggle-theme',
  openThemeSettings: 'gonavi:native-open-theme-settings',
  openDrivers: 'gonavi:native-open-drivers',
  checkUpdate: 'gonavi:native-check-update',
  openAbout: 'gonavi:native-open-about',
  language: 'gonavi:native-menu-language',
  theme: 'gonavi:native-menu-theme',
  sync: 'gonavi:native-menu-sync',
} as const;

export interface MacNativeMenuSyncPayload {
  language: string;
  theme: 'light' | 'dark';
}

export interface MacNativeMenuBridgeOptions {
  // Only macOS desktop runtime exposes the native menu bar; inactive elsewhere.
  enabled: boolean;
  // Current UI language; changes are synced to relabel the native menu bar.
  language: string;
  // Current theme mode; controls the toggle-theme menu item label.
  themeMode: 'light' | 'dark';
  onOpenPreferences: () => void;
  onToggleTheme: () => void;
  onOpenThemeSettings: () => void;
  onOpenDrivers: () => void;
  onCheckUpdate: () => void;
  onOpenAbout: () => void;
}

// Connects macOS native menu bar items (Settings / Theme / Driver Manager / About)
// to existing frontend handlers and syncs language/theme changes back to Go.
// Startup or simultaneous language + theme changes are coalesced into a single
// `gonavi:native-menu-sync` event so Go updates labels in one serialized pass;
// single-field changes continue emitting individual language/theme events.
export function useMacNativeMenuBridge({
  enabled,
  language,
  themeMode,
  onOpenPreferences,
  onToggleTheme,
  onOpenThemeSettings,
  onOpenDrivers,
  onCheckUpdate,
  onOpenAbout,
}: MacNativeMenuBridgeOptions): void {
  const handlersRef = useRef({ onOpenPreferences, onToggleTheme, onOpenThemeSettings, onOpenDrivers, onCheckUpdate, onOpenAbout });
  handlersRef.current = { onOpenPreferences, onToggleTheme, onOpenThemeSettings, onOpenDrivers, onCheckUpdate, onOpenAbout };

  const lastSyncedRef = useRef<{ language: string; themeMode: 'light' | 'dark' } | null>(null);

  useEffect(() => {
    if (!enabled) {
      return undefined;
    }
    const offs = [
      EventsOn(MAC_NATIVE_MENU_EVENTS.openPreferences, () => handlersRef.current.onOpenPreferences()),
      EventsOn(MAC_NATIVE_MENU_EVENTS.toggleTheme, () => handlersRef.current.onToggleTheme()),
      EventsOn(MAC_NATIVE_MENU_EVENTS.openThemeSettings, () => handlersRef.current.onOpenThemeSettings()),
      EventsOn(MAC_NATIVE_MENU_EVENTS.openDrivers, () => handlersRef.current.onOpenDrivers()),
      EventsOn(MAC_NATIVE_MENU_EVENTS.checkUpdate, () => handlersRef.current.onCheckUpdate()),
      EventsOn(MAC_NATIVE_MENU_EVENTS.openAbout, () => handlersRef.current.onOpenAbout()),
    ];
    return () => {
      offs.forEach((off) => off());
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled) {
      lastSyncedRef.current = null;
      return;
    }

    const normalizedLanguage = typeof language === 'string' ? language.trim() : '';
    const prev = lastSyncedRef.current;
    const languageChanged = normalizedLanguage.length > 0 && prev?.language !== normalizedLanguage;
    const themeChanged = prev?.themeMode !== themeMode;

    if (languageChanged && themeChanged) {
      const payload: MacNativeMenuSyncPayload = {
        language: normalizedLanguage,
        theme: themeMode,
      };
      EventsEmit(MAC_NATIVE_MENU_EVENTS.sync, payload);
      lastSyncedRef.current = { language: normalizedLanguage, themeMode };
      return;
    }

    if (languageChanged) {
      EventsEmit(MAC_NATIVE_MENU_EVENTS.language, normalizedLanguage);
      lastSyncedRef.current = {
        language: normalizedLanguage,
        themeMode: prev?.themeMode ?? themeMode,
      };
      return;
    }

    if (themeChanged) {
      EventsEmit(MAC_NATIVE_MENU_EVENTS.theme, themeMode);
      lastSyncedRef.current = {
        language: prev?.language ?? '',
        themeMode,
      };
    }
  }, [enabled, language, themeMode]);
}
