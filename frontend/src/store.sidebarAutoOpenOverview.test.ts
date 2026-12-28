import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PERSIST_STORAGE_KEY } from './store/persistIdentity';
import { sanitizeAppearance } from './store/storeSettingsSanitizers';
import { routePreferenceSearchEntry } from './components/settings/preferences/preferenceSearchRouting';
import { PREFERENCES_SEARCH_ENTRIES } from './components/settings/settingsSearchEntries/preferences';

class MemoryStorage implements Storage {
  private data = new Map<string, string>();
  get length(): number { return this.data.size; }
  clear(): void { this.data.clear(); }
  getItem(key: string): string | null { return this.data.has(key) ? this.data.get(key)! : null; }
  key(index: number): string | null { return Array.from(this.data.keys())[index] ?? null; }
  removeItem(key: string): void { this.data.delete(key); }
  setItem(key: string, value: string): void { this.data.set(key, String(value)); }
}

const importStore = async () => {
  const store = await import('./store');
  await store.useStore.persist.rehydrate();
  return store;
};

describe('sidebarAutoOpenObjectOverview store persistence and settings routing', () => {
  let storage: MemoryStorage;

  beforeEach(() => {
    storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('sanitizes missing and non-boolean values to false while preserving explicit true', () => {
    expect(sanitizeAppearance(undefined, 22).sidebarAutoOpenObjectOverview).toBe(false);
    expect(sanitizeAppearance({}, 22).sidebarAutoOpenObjectOverview).toBe(false);
    expect(sanitizeAppearance({ sidebarAutoOpenObjectOverview: 'yes' as unknown as boolean }, 22).sidebarAutoOpenObjectOverview).toBe(false);
    expect(sanitizeAppearance({ sidebarAutoOpenObjectOverview: true }, 22).sidebarAutoOpenObjectOverview).toBe(true);
  });

  it('defaults to false and persists explicit true state across store reloads', async () => {
    storage.setItem(PERSIST_STORAGE_KEY, JSON.stringify({
      state: {
        appearance: {
          sidebarAutoOpenObjectOverview: 'yes',
        },
      },
      version: 22,
    }));

    const { useStore } = await importStore();
    expect(useStore.getState().appearance.sidebarAutoOpenObjectOverview).toBe(false);

    useStore.getState().setAppearance({ sidebarAutoOpenObjectOverview: true });
    expect(useStore.getState().appearance.sidebarAutoOpenObjectOverview).toBe(true);

    // Flush debounced persistence write
    await new Promise((resolve) => setTimeout(resolve, 220));
    const raw = storage.getItem(PERSIST_STORAGE_KEY);
    expect(raw).toBeTruthy();
    const persisted = JSON.parse(raw as string);
    expect(persisted.state.appearance.sidebarAutoOpenObjectOverview).toBe(true);

    vi.resetModules();
    const reloaded = await importStore();
    expect(reloaded.useStore.getState().appearance.sidebarAutoOpenObjectOverview).toBe(true);
  }, 15000);

  it('routes the setting search entry to sidebar-settings page', () => {
    const entry = PREFERENCES_SEARCH_ENTRIES.find(
      (candidate) => 'labelKey' in candidate
        && candidate.labelKey === 'app.theme.appearance.sidebar_auto_open_overview_title',
    );
    expect(entry).toBeDefined();
    const routed = routePreferenceSearchEntry(entry!);
    expect(routed.group).toBe('sidebar-settings');
    expect(routed.item).toBe('sidebar-settings');
  });
});
