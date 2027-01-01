import { describe, expect, it } from 'vitest';

import { PERSIST_STORAGE_KEY, unwrapPersistedStateRecord } from './persistIdentity';

describe('persistIdentity', () => {
  it('unwraps Zustand payloads and accepts raw state objects', () => {
    const state = { windowBounds: { width: 1200, height: 800, x: 10, y: 20 } };
    expect(unwrapPersistedStateRecord({ state, version: 22 })).toBe(state);
    expect(unwrapPersistedStateRecord(state)).toBe(state);
    expect(PERSIST_STORAGE_KEY).toBe('lite-db-storage');
  });

  it('rejects non-object and array payloads', () => {
    expect(unwrapPersistedStateRecord(null)).toBeNull();
    expect(unwrapPersistedStateRecord([])).toBeNull();
    expect(unwrapPersistedStateRecord('state')).toBeNull();
  });
});
