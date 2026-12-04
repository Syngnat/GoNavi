import { describe, expect, it } from 'vitest';
import { sanitizeConnections, sanitizeSavedConnection } from './storeConnectionConfig';

describe('storeConnectionConfig multi-profile preservation', () => {
  it('preserves activeProfileId, activeProfileName, and sanitized sub-profiles', () => {
    const sanitized = sanitizeSavedConnection(
      {
        id: 'conn-1',
        name: 'Conn A',
        createdAt: 1_700_000_000_000,
        environmentType: 'production',
        activeProfileId: 'prof-1',
        activeProfileName: 'A_user1',
        config: {
          type: 'mysql',
          host: '10.0.0.10',
          port: 3306,
          user: 'a_user1',
          password: '',
          database: 'app_db',
        },
        profiles: [
          {
            id: 'prof-1',
            name: 'A_user1',
            createdAt: 1_700_000_001_000,
            environmentType: 'test',
            hasPrimaryPassword: true,
            config: {
              type: 'mysql',
              host: '10.0.0.11',
              port: 3307,
              user: 'a_user1',
              password: '',
              database: 'app_db',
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
              database: 'app_db',
            },
          },
        ],
      },
      0,
    );

    expect(sanitized).not.toBeNull();
    expect(sanitized?.activeProfileId).toBe('prof-1');
    expect(sanitized?.activeProfileName).toBe('A_user1');
    expect(sanitized?.profiles).toHaveLength(2);
    expect(sanitized?.profiles?.[0]).toMatchObject({
      id: 'prof-1',
      name: 'A_user1',
      environmentType: 'test',
      hasPrimaryPassword: true,
      config: {
        id: 'conn-1',
        type: 'mysql',
        host: '10.0.0.11',
        port: 3307,
        user: 'a_user1',
      },
    });

    const batch = sanitizeConnections([sanitized]);
    expect(batch).toHaveLength(1);
    expect(batch[0].activeProfileId).toBe('prof-1');
    expect(batch[0].profiles).toHaveLength(2);
  });

  it('drops malformed or duplicate profile entries safely', () => {
    const sanitized = sanitizeSavedConnection(
      {
        id: 'conn-2',
        name: 'Conn B',
        config: { type: 'postgres', host: '127.0.0.1', port: 5432 },
        profiles: [
          null,
          { id: '', name: 'NoID', config: { type: 'postgres' } },
          { id: 'p1', name: 'Valid 1', config: { type: 'postgres', host: '10.0.0.1' } },
          { id: 'p1', name: 'Duplicate ID', config: { type: 'postgres', host: '10.0.0.2' } },
        ],
      },
      0,
    );

    expect(sanitized?.profiles).toHaveLength(1);
    expect(sanitized?.profiles?.[0].name).toBe('Valid 1');
    expect(sanitized?.activeProfileId).toBeUndefined();
    expect(sanitized?.activeProfileName).toBeUndefined();
  });
});
