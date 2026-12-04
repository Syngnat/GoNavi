import type { ConnectionConfig, ConnectionProfile, SavedConnection } from '../types';

export const DEFAULT_CONNECTION_PROFILE_ID = '__default__';
export const OPEN_CONNECTION_PROFILES_EVENT = 'gonavi:open-connection-profiles';
export const CONNECTION_PROFILE_SWITCHED_EVENT = 'gonavi:connection-profile-switched';

export interface ConnectionProfileMenuOption {
  id: string;
  name: string;
  selected: boolean;
  isDefault: boolean;
  summary: string;
}

export interface ConnectionProfileSwitchedEventDetail {
  connectionId: string;
  connection: SavedConnection;
}

export const normalizeConnectionProfileId = (profileId?: string | null): string => {
  const trimmed = String(profileId ?? '').trim();
  if (!trimmed || trimmed === DEFAULT_CONNECTION_PROFILE_ID) {
    return '';
  }
  return trimmed;
};

export const openConnectionProfilesModal = (connectionId: string): void => {
  const id = String(connectionId ?? '').trim();
  if (!id || typeof window === 'undefined') {
    return;
  }
  window.dispatchEvent(
    new CustomEvent(OPEN_CONNECTION_PROFILES_EVENT, { detail: { connectionId: id } }),
  );
};

export const notifyConnectionProfileSwitched = (connection: SavedConnection): void => {
  if (!connection?.id || typeof window === 'undefined') {
    return;
  }
  window.dispatchEvent(
    new CustomEvent<ConnectionProfileSwitchedEventDetail>(CONNECTION_PROFILE_SWITCHED_EVENT, {
      detail: { connectionId: connection.id, connection },
    }),
  );
};

export const resolveActiveConnectionProfile = (
  conn?: Pick<SavedConnection, 'activeProfileId' | 'activeProfileName' | 'profiles'> | null,
): ConnectionProfile | null => {
  if (!conn) {
    return null;
  }
  const activeId = normalizeConnectionProfileId(conn.activeProfileId);
  if (!activeId) {
    return null;
  }
  const profiles = Array.isArray(conn.profiles) ? conn.profiles : [];
  return profiles.find((item) => String(item.id || '').trim() === activeId) ?? null;
};

export const getActiveConnectionProfileBadge = (
  conn?: Pick<SavedConnection, 'activeProfileId' | 'activeProfileName' | 'profiles'> | null,
): string => {
  if (!conn) {
    return '';
  }
  const activeId = normalizeConnectionProfileId(conn.activeProfileId);
  if (!activeId) {
    return '';
  }
  const matched = resolveActiveConnectionProfile(conn);
  const name = String(matched?.name || conn.activeProfileName || '').trim();
  return name;
};

export const buildConnectionProfileSummary = (config?: Partial<ConnectionConfig> | null): string => {
  if (!config) {
    return '';
  }
  const user = String(config.user || '').trim();
  const host = String(config.host || '').trim();
  const port = Number(config.port || 0);
  const database = String(config.database || '').trim();
  const endpoint = host ? (port > 0 ? `${host}:${port}` : host) : '';
  const head = user && endpoint ? `${user}@${endpoint}` : (endpoint || user);
  if (head && database) {
    return `${head} / ${database}`;
  }
  return head || database || String(config.dsn || config.uri || '').trim();
};

export const buildConnectionProfileMenuOptions = (
  conn: SavedConnection | null | undefined,
  defaultLabel: string,
): ConnectionProfileMenuOption[] => {
  if (!conn) {
    return [];
  }
  const profiles = Array.isArray(conn.profiles) ? conn.profiles : [];
  const activeId = normalizeConnectionProfileId(conn.activeProfileId);
  const options: ConnectionProfileMenuOption[] = [
    {
      id: '',
      name: defaultLabel,
      selected: activeId === '',
      isDefault: true,
      summary: buildConnectionProfileSummary(conn.config),
    },
  ];
  for (const profile of profiles) {
    const id = String(profile.id || '').trim();
    if (!id) {
      continue;
    }
    options.push({
      id,
      name: String(profile.name || '').trim() || id,
      selected: activeId === id,
      isDefault: false,
      summary: buildConnectionProfileSummary(profile.config),
    });
  }
  return options;
};
