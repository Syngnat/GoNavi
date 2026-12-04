import { connection } from '../../wailsjs/go/models';
import type { MetadataDiscoveryScope } from './metadataDiscoveryScope';
import {
  deriveLegacyConnectionReadOnlyFlag,
  resolveConnectionProtectionConfig,
} from './connectionReadOnly';
import {
  OCEANBASE_PROTOCOL_PARAM_KEYS,
  resolveOceanBaseProtocolFromConfig,
} from './oceanBaseProtocol';

export type RpcConnectionConfig = connection.ConnectionConfig & { id?: string; metadataScope?: MetadataDiscoveryScope };
type ConnectionConfigInput = {
  id?: string;
  ssh?: Record<string, any>;
  proxy?: Record<string, any>;
  httpTunnel?: Record<string, any>;
  [key: string]: any;
};
type SSHConfigInput = Record<string, any>;
type ProxyConfigInput = Record<string, any>;
type HttpTunnelConfigInput = Record<string, any>;

const toStringValue = (value: unknown, fallback = ''): string => {
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return fallback;
};

const toOptionalInteger = (value: unknown, fallback?: number): number | undefined => {
  if (value === undefined || value === null || value === '') {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.trunc(parsed);
};

const normalizeProxyType = (value: unknown): 'socks5' | 'http' => {
  return toStringValue(value).toLowerCase() === 'http' ? 'http' : 'socks5';
};

const normalizeSSHConfig = (value: unknown): connection.SSHConfig => {
  const raw = (value ?? {}) as SSHConfigInput;
  return new connection.SSHConfig({
    host: toStringValue(raw.host),
    port: toOptionalInteger(raw.port, 22) ?? 22,
    user: toStringValue(raw.user),
    password: toStringValue(raw.password),
    keyPath: toStringValue(raw.keyPath),
    keyPassphrase: toStringValue(raw.keyPassphrase),
    knownHostsPath: toStringValue(raw.knownHostsPath),
    hostKeyFingerprint: toStringValue(raw.hostKeyFingerprint),
    execFallback: raw.execFallback === true,
  });
};

const normalizeProxyConfig = (value: unknown): connection.ProxyConfig => {
  const raw = (value ?? {}) as ProxyConfigInput;
  const type = normalizeProxyType(raw.type);
  return new connection.ProxyConfig({
    type,
    host: toStringValue(raw.host),
    port: toOptionalInteger(raw.port, type === 'http' ? 8080 : 1080) ?? (type === 'http' ? 8080 : 1080),
    user: toStringValue(raw.user),
    password: toStringValue(raw.password),
  });
};

const normalizeHttpTunnelConfig = (value: unknown): connection.HTTPTunnelConfig => {
  const raw = (value ?? {}) as HttpTunnelConfigInput;
  return new connection.HTTPTunnelConfig({
    host: toStringValue(raw.host),
    port: toOptionalInteger(raw.port, 8080) ?? 8080,
    user: toStringValue(raw.user),
    password: toStringValue(raw.password),
  });
};

const withOceanBaseProtocolParam = (config: ConnectionConfigInput): ConnectionConfigInput => {
  const type = toStringValue(config.type).trim().toLowerCase();
  const driver = toStringValue(config.driver).trim().toLowerCase();
  const isOceanBase = type === 'oceanbase'
    || (type === 'custom' && driver === 'oceanbase');
  if (!isOceanBase) {
    return config;
  }
  const selectedProtocol = resolveOceanBaseProtocolFromConfig(config);
  const params = new URLSearchParams(toStringValue(config.connectionParams));
  for (const key of OCEANBASE_PROTOCOL_PARAM_KEYS) {
    params.delete(key);
  }
  params.set('protocol', selectedProtocol);
  return {
    ...config,
    connectionParams: params.toString(),
  };
};

export function buildRpcConnectionConfig(
  config: ConnectionConfigInput,
  overrides: ConnectionConfigInput = {},
): RpcConnectionConfig {
  const mergedSSH = {
    ...(config.ssh ?? {}),
    ...(overrides.ssh ?? {}),
  };
  const mergedProxy = {
    ...(config.proxy ?? {}),
    ...(overrides.proxy ?? {}),
  };
  const mergedHttpTunnel = {
    ...(config.httpTunnel ?? {}),
    ...(overrides.httpTunnel ?? {}),
  };
  const merged: ConnectionConfigInput = {
    ...config,
    ...overrides,
    ssh: mergedSSH,
    proxy: mergedProxy,
    httpTunnel: mergedHttpTunnel,
  };
  const rpcMerged = withOceanBaseProtocolParam(merged);
  const { oceanBaseProtocol: _oceanBaseProtocol, ...rpcPayload } = rpcMerged;

  const baseId = toStringValue(config.id).trim() || toStringValue(overrides.id).trim() || undefined;
  const profileId = toStringValue(overrides.profileId ?? config.profileId).trim() || undefined;
  const timeout = toOptionalInteger(rpcMerged.timeout, toOptionalInteger(config.timeout));
  const queryTimeout = toOptionalInteger(rpcMerged.queryTimeout, toOptionalInteger(config.queryTimeout));
  const redisDB = toOptionalInteger(rpcMerged.redisDB, toOptionalInteger(config.redisDB));
  const protection = resolveConnectionProtectionConfig({
    type: toStringValue(rpcMerged.type),
    driver: rpcMerged.driver,
    oceanBaseProtocol: rpcMerged.oceanBaseProtocol,
    readOnly: rpcMerged.readOnly,
    pluginWritable: rpcMerged.pluginWritable,
    protection: rpcMerged.protection,
  });

  const rpcConfig = new connection.ConnectionConfig({
    ...rpcPayload,
    type: toStringValue(rpcMerged.type),
    host: toStringValue(rpcMerged.host),
    port: toOptionalInteger(rpcMerged.port, toOptionalInteger(config.port, 0)) ?? 0,
    user: toStringValue(rpcMerged.user),
    password: toStringValue(rpcMerged.password),
    database: toStringValue(rpcMerged.database),
    readOnly: deriveLegacyConnectionReadOnlyFlag(protection),
    pluginWritable: rpcMerged.pluginWritable === true,
    protection: new connection.ConnectionProtectionConfig(protection),
    useSSH: rpcMerged.useSSH === true,
    ssh: normalizeSSHConfig(rpcMerged.ssh),
    useProxy: rpcMerged.useProxy === true,
    proxy: normalizeProxyConfig(rpcMerged.proxy),
    useHttpTunnel: rpcMerged.useHttpTunnel === true,
    httpTunnel: normalizeHttpTunnelConfig(rpcMerged.httpTunnel),
    timeout,
    queryTimeout,
    redisDB,
  }) as RpcConnectionConfig;

  if (rpcConfig.httpTunnel) {
    // ConnectionConfig reconstructs nested generated models, so attach the new
    // field after that conversion. This keeps user-modified generated bindings
    // untouched while still including the property in the RPC payload.
    const rpcHttpTunnel = rpcConfig.httpTunnel as connection.HTTPTunnelConfig & {
      encodeBase64: boolean;
    };
    rpcHttpTunnel.encodeBase64 =
      ((rpcMerged.httpTunnel ?? {}) as HttpTunnelConfigInput).encodeBase64 !== false;
  }
  rpcConfig.id = baseId;
  if (profileId) {
    rpcConfig.profileId = profileId;
  }
  rpcConfig.metadataScope = rpcMerged.metadataScope;
  return rpcConfig;
}
