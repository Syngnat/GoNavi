const DATA_SYNC_ROLLBACK_SNAPSHOT_STORAGE_KEY = 'gonavi:data-sync:create-rollback-snapshot:v1';

const resolveDefaultStorage = (): Storage | null => {
  try {
    return typeof globalThis.localStorage === 'undefined' ? null : globalThis.localStorage;
  } catch {
    return null;
  }
};

export const loadDataSyncRollbackSnapshotPreference = (
  storage: Pick<Storage, 'getItem'> | null | undefined = resolveDefaultStorage(),
): boolean => {
  if (!storage) return false;
  try {
    return storage.getItem(DATA_SYNC_ROLLBACK_SNAPSHOT_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
};

export const saveDataSyncRollbackSnapshotPreference = (
  enabled: boolean,
  storage: Pick<Storage, 'setItem'> | null | undefined = resolveDefaultStorage(),
): boolean => {
  if (!storage) return false;
  try {
    storage.setItem(DATA_SYNC_ROLLBACK_SNAPSHOT_STORAGE_KEY, enabled ? 'true' : 'false');
    return true;
  } catch {
    return false;
  }
};
