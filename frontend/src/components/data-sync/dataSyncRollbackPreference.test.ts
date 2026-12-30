import { describe, expect, it } from 'vitest';
import {
  loadDataSyncRollbackSnapshotPreference,
  saveDataSyncRollbackSnapshotPreference,
} from './dataSyncRollbackPreference';

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>();
  get length() { return this.values.size; }
  clear() { this.values.clear(); }
  getItem(key: string) { return this.values.get(key) ?? null; }
  key(index: number) { return Array.from(this.values.keys())[index] ?? null; }
  removeItem(key: string) { this.values.delete(key); }
  setItem(key: string, value: string) { this.values.set(key, value); }
}

describe('dataSyncRollbackPreference', () => {
  it('defaults to false and remembers explicit toggles', () => {
    const storage = new MemoryStorage();
    expect(loadDataSyncRollbackSnapshotPreference(storage)).toBe(false);
    expect(loadDataSyncRollbackSnapshotPreference(null)).toBe(false);

    expect(saveDataSyncRollbackSnapshotPreference(true, storage)).toBe(true);
    expect(loadDataSyncRollbackSnapshotPreference(storage)).toBe(true);

    expect(saveDataSyncRollbackSnapshotPreference(false, storage)).toBe(true);
    expect(loadDataSyncRollbackSnapshotPreference(storage)).toBe(false);
  });
});
