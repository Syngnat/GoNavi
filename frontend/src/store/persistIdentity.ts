export const PERSIST_VERSION = 22;
export const PERSIST_STORAGE_KEY = "lite-db-storage";

export type PersistedStateRecord = Record<string, unknown>;

/**
 * Accept both the current Zustand `{ state, version }` payload and legacy raw
 * state objects so early startup reads the same values as the hydration path.
 */
export const unwrapPersistedStateRecord = (value: unknown): PersistedStateRecord | null => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const raw = value as PersistedStateRecord;
  if (raw.state && typeof raw.state === "object" && !Array.isArray(raw.state)) {
    return raw.state as PersistedStateRecord;
  }
  return raw;
};
