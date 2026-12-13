import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sanitizeConnections, sanitizeSavedConnection } from './storeConnectionConfig';
import { buildRpcConnectionConfig } from '../utils/connectionRpcConfig';
import {
  buildConnectionConfig,
  buildSavedConnectionInput,
  createEmptyConnectionSecretClearState,
} from '../components/connectionModal/connectionModalConfig';

const createStorageMock = () => {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => (data.has(key) ? data.get(key)! : null),
    setItem: (key: string, value: string) => {
      data.set(key, String(value));
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
    clear: () => {
      data.clear();
    },
  };
};

const importStore = async () => {
  vi.resetModules();
  return import('../store');
};

describe('storeConnectionConfig ssh.execFallback preservation', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createStorageMock());
  });

  it('preserves ssh.execFallback across top-level and profile sanitization and RPC building', () => {
    const sanitized = sanitizeSavedConnection(
      {
        id: 'conn-ssh-exec-fallback',
        name: 'MySQL via SSH Exec Fallback',
        config: {
          id: 'conn-ssh-exec-fallback',
          type: 'mysql',
          host: '127.0.0.1',
          port: 3306,
          user: 'root',
          useSSH: true,
          ssh: {
            host: 'jump.internal',
            port: 32222,
            user: 'dbx',
            knownHostsPath: ' /home/user/.ssh/known_hosts ',
            hostKeyFingerprint: ' SHA256:pinned-host-key ',
            execFallback: true,
          },
        },
        profiles: [
          {
            id: 'prof-exec-fallback',
            name: 'Fallback Profile',
            config: {
              type: 'mysql',
              host: '127.0.0.1',
              port: 3306,
              user: 'readonly',
              useSSH: true,
              ssh: {
                host: 'jump.internal',
                port: 32222,
                user: 'dbx',
                execFallback: true,
              },
            },
          },
        ],
      },
      0,
    );

    expect(sanitized).not.toBeNull();
    expect(sanitized?.config.ssh?.execFallback).toBe(true);
    expect(sanitized?.profiles?.[0]?.config.ssh?.execFallback).toBe(true);

    const rpcConfig = buildRpcConnectionConfig(sanitized!.config);
    expect(rpcConfig.ssh.execFallback).toBe(true);

    const rehydrated = sanitizeConnections([sanitized]);
    expect(rehydrated[0]?.config.ssh?.execFallback).toBe(true);
    expect(rehydrated[0]?.profiles?.[0]?.config.ssh?.execFallback).toBe(true);
    expect(buildRpcConnectionConfig(rehydrated[0].config).ssh.execFallback).toBe(true);
  });

  it('defaults missing or non-boolean ssh.execFallback values to false', () => {
    const missingFlag = sanitizeSavedConnection(
      {
        id: 'conn-ssh-default',
        name: 'MySQL via SSH Default',
        config: {
          type: 'mysql',
          host: '127.0.0.1',
          port: 3306,
          user: 'root',
          useSSH: true,
          ssh: {
            host: 'jump.internal',
            port: 22,
            user: 'ops',
          },
        },
      },
      0,
    );
    expect(missingFlag?.config.ssh?.execFallback).toBe(false);

    const truthyStringFlag = sanitizeSavedConnection(
      {
        id: 'conn-ssh-string',
        name: 'MySQL via SSH Non-Boolean',
        config: {
          type: 'mysql',
          host: '127.0.0.1',
          port: 3306,
          user: 'root',
          useSSH: true,
          ssh: {
            host: 'jump.internal',
            port: 22,
            user: 'ops',
            execFallback: 'true',
          },
        },
      },
      1,
    );
    expect(truthyStringFlag?.config.ssh?.execFallback).toBe(false);
  });

  it('preserves ssh.execFallback across store addConnection, updateConnection, and replaceConnections', async () => {
    const { useStore } = await importStore();

    const baseConnection = {
      id: 'conn-store-ssh-fallback',
      name: 'MySQL SSH Tunnel',
      config: {
        id: 'conn-store-ssh-fallback',
        type: 'mysql' as const,
        host: '127.0.0.1',
        port: 3306,
        user: 'root',
        useSSH: true,
        ssh: {
          host: 'jump.internal',
          port: 32222,
          user: 'dbx',
          execFallback: false,
        },
      },
    };

    useStore.getState().addConnection(baseConnection);
    expect(useStore.getState().connections[0]?.config.ssh?.execFallback).toBe(false);

    useStore.getState().updateConnection({
      ...baseConnection,
      config: {
        ...baseConnection.config,
        ssh: {
          ...baseConnection.config.ssh,
          execFallback: true,
        },
      },
    });
    const updated = useStore.getState().connections[0];
    expect(updated?.config.ssh?.execFallback).toBe(true);
    expect(buildRpcConnectionConfig(updated!.config).ssh.execFallback).toBe(true);

    useStore.getState().replaceConnections([
      {
        ...baseConnection,
        config: {
          ...baseConnection.config,
          ssh: {
            ...baseConnection.config.ssh,
            execFallback: true,
          },
        },
      },
    ]);
    const replaced = useStore.getState().connections[0];
    expect(replaced?.config.ssh?.execFallback).toBe(true);
    expect(buildRpcConnectionConfig(replaced!.config).ssh.execFallback).toBe(true);
  });

  it('preserves ssh.execFallback end-to-end from ConnectionModal save through store and DBGetDatabases/DBGetServerVersion RPC payloads', async () => {
    const { useStore } = await importStore();
    const {
      ensureDatabaseServerVersionById,
      resetDatabaseServerVersionCache,
      setDatabaseServerVersionQuery,
    } = await import('../components/queryEditor/queryEditorServerVersion');

    const modalValues = {
      name: 'Issue 1673 MySQL SSH',
      type: 'mysql',
      host: '127.0.0.1',
      port: 3306,
      user: 'root',
      password: 'db-password',
      database: '',
      useSSL: false,
      sslMode: 'preferred',
      useSSH: true,
      sshHost: 'jump.internal',
      sshPort: 32222,
      sshUser: 'dbx',
      sshPassword: 'ssh-password',
      sshKeyPath: '',
      sshKeyPassphrase: '',
      sshKnownHostsPath: '',
      sshHostKeyFingerprint: '',
      sshExecFallback: true,
      useProxy: false,
      useHttpTunnel: false,
      timeout: 30,
      savePassword: true,
      uri: '',
      connectionParams: '',
      mysqlTopology: 'single',
      mysqlReplicaHosts: [],
    };

    const testConfig = await buildConnectionConfig({
      values: modalValues,
      forPersist: false,
      translate: (key) => key,
    });
    expect(buildRpcConnectionConfig(testConfig).ssh.execFallback).toBe(true);

    const persistConfig = await buildConnectionConfig({
      values: modalValues,
      forPersist: true,
      translate: (key) => key,
    });
    const saveInput = buildSavedConnectionInput({
      config: persistConfig,
      values: modalValues,
      clearSecrets: createEmptyConnectionSecretClearState(),
    });
    expect(saveInput.config.ssh?.execFallback).toBe(true);

    // Simulate backend SaveConnection view (secrets stripped, metadata preserved)
    const backendView = {
      id: saveInput.id,
      name: saveInput.name,
      config: {
        ...saveInput.config,
        password: '',
        ssh: {
          ...saveInput.config.ssh,
          password: '',
          keyPassphrase: '',
        },
      },
      hasPrimaryPassword: true,
      hasSSHPassword: true,
    };

    useStore.getState().addConnection(backendView);
    const storedAfterSave = useStore.getState().connections.find((c) => c.id === saveInput.id)!;
    expect(storedAfterSave.config.ssh?.execFallback).toBe(true);

    // Simulate Sidebar DBGetDatabases RPC payload construction
    const sidebarRpc = buildRpcConnectionConfig({
      ...storedAfterSave.config,
      port: Number(storedAfterSave.config.port),
      password: storedAfterSave.config.password || '',
      database: storedAfterSave.config.database || '',
      useSSH: storedAfterSave.config.useSSH || false,
      ssh: storedAfterSave.config.ssh || { host: '', port: 22, user: '', password: '', keyPath: '' },
    });
    expect(sidebarRpc.ssh.execFallback).toBe(true);

    // Simulate QueryEditor/Sidebar DBGetServerVersion RPC payload construction
    const versionCalls: boolean[] = [];
    resetDatabaseServerVersionCache();
    setDatabaseServerVersionQuery(async (cfg) => {
      versionCalls.push(buildRpcConnectionConfig(cfg).ssh.execFallback === true);
      return { success: true, message: '5.7.43' };
    });
    try {
      const version = await ensureDatabaseServerVersionById(saveInput.id);
      expect(version).toBe('5.7.43');
      expect(versionCalls).toEqual([true]);
    } finally {
      setDatabaseServerVersionQuery(null);
      resetDatabaseServerVersionCache();
    }

    // Simulate app restart (GetSavedConnections -> replaceConnections)
    useStore.getState().replaceConnections([backendView]);
    const storedAfterRestart = useStore.getState().connections.find((c) => c.id === saveInput.id)!;
    expect(buildRpcConnectionConfig(storedAfterRestart.config).ssh.execFallback).toBe(true);
  });
});
