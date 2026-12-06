import { describe, expect, it } from 'vitest';
import type { SavedConnection } from '../types';
import {
  buildConnectionProfileMenuOptions,
  buildConnectionProfileSummary,
  DEFAULT_CONNECTION_PROFILE_ID,
  getActiveConnectionProfileBadge,
  normalizeConnectionProfileId,
  resolveActiveConnectionProfile,
} from './connectionProfiles';

const buildSavedConnection = (overrides: Partial<SavedConnection> = {}): SavedConnection => ({
  id: 'conn-1',
  name: 'Conn A',
  createdAt: 1_700_000_000_000,
  config: {
    type: 'mysql',
    host: '10.0.0.10',
    port: 3306,
    user: 'default_user',
    password: '',
    database: 'app_db',
  },
  profiles: [
    {
      id: 'prof-1',
      name: 'A_user1',
      createdAt: 1_700_000_001_000,
      config: {
        type: 'mysql',
        host: '10.0.0.11',
        port: 3307,
        user: 'a_user1',
        password: '',
        database: 'db_one',
      },
    },
    {
      id: 'prof-2',
      name: 'A_user2',
      createdAt: 1_700_000_002_000,
      config: {
        type: 'mysql',
        host: '10.0.0.12',
        port: 3308,
        user: 'a_user2',
        password: '',
        database: '',
      },
    },
  ],
  ...overrides,
});

describe('connectionProfiles helpers', () => {
  it('normalizes empty and default sentinel selectors to empty string', () => {
    expect(normalizeConnectionProfileId(undefined)).toBe('');
    expect(normalizeConnectionProfileId('')).toBe('');
    expect(normalizeConnectionProfileId('   ')).toBe('');
    expect(normalizeConnectionProfileId(DEFAULT_CONNECTION_PROFILE_ID)).toBe('');
    expect(normalizeConnectionProfileId('  prof-1  ')).toBe('prof-1');
  });

  it('returns empty badge on default profile and profile name on active sub-profile', () => {
    const defaultConn = buildSavedConnection();
    expect(resolveActiveConnectionProfile(defaultConn)).toBeNull();
    expect(getActiveConnectionProfileBadge(defaultConn)).toBe('');

    const subActiveConn = buildSavedConnection({
      activeProfileId: 'prof-1',
      activeProfileName: 'FallbackName',
    });
    expect(resolveActiveConnectionProfile(subActiveConn)?.id).toBe('prof-1');
    expect(getActiveConnectionProfileBadge(subActiveConn)).toBe('A_user1');

    const fallbackOnlyConn = buildSavedConnection({
      activeProfileId: 'prof-missing',
      activeProfileName: 'TempProfile',
      profiles: [],
    });
    expect(getActiveConnectionProfileBadge(fallbackOnlyConn)).toBe('TempProfile');
  });

  it('formats concise connection profile summaries', () => {
    expect(
      buildConnectionProfileSummary({
        host: '10.0.0.11',
        port: 3307,
        user: 'a_user1',
        database: 'db_one',
      }),
    ).toBe('a_user1@10.0.0.11:3307 / db_one');

    expect(
      buildConnectionProfileSummary({
        host: 'db.internal',
        port: 0,
        user: '',
        database: 'analytics',
      }),
    ).toBe('db.internal / analytics');

    expect(
      buildConnectionProfileSummary({
        dsn: 'custom://endpoint:9000/db',
      }),
    ).toBe('custom://endpoint:9000/db');
  });

  it('builds menu options with default first and marks the active item selected', () => {
    const optionsOnDefault = buildConnectionProfileMenuOptions(buildSavedConnection(), 'Default');
    expect(optionsOnDefault).toHaveLength(3);
    expect(optionsOnDefault[0]).toMatchObject({
      id: '',
      name: 'Default',
      selected: true,
      isDefault: true,
      summary: 'default_user@10.0.0.10:3306 / app_db',
    });
    expect(optionsOnDefault[1].selected).toBe(false);
    expect(optionsOnDefault[2].selected).toBe(false);

    const optionsOnSub = buildConnectionProfileMenuOptions(
      buildSavedConnection({ activeProfileId: 'prof-2', activeProfileName: 'A_user2' }),
      'Default',
    );
    expect(optionsOnSub[0].selected).toBe(false);
    expect(optionsOnSub[1].selected).toBe(false);
    expect(optionsOnSub[2]).toMatchObject({
      id: 'prof-2',
      name: 'A_user2',
      selected: true,
      isDefault: false,
    });
  });
});
