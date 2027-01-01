import type { I18nParams } from '../../i18n';
import type {
  ConnectionSidebarLayout,
  SavedConnection,
  SavedQuery,
  SavedQueryGroup,
} from '../../types';
import type {
  CloudBackupRestorePreview,
  CloudBackupRestoreResult,
} from '../CloudBackupRestoreDialog';

export const CLOUD_BACKUP_CATEGORY_IDS = [
  'connections',
  'saved_queries',
  'ai_settings',
  'proxy_settings',
  'daily_secrets',
  'update_settings',
] as const;

export type CloudBackupCategoryID = typeof CLOUD_BACKUP_CATEGORY_IDS[number];

export type CloudBackupTranslate = (key: string, params?: I18nParams) => string;

export type CloudBackupProvider = 'webdav' | 's3';
export type CloudBackupProxyMode = 'direct' | 'global';
export type CloudBackupS3AddressingStyle = 'auto' | 'virtual-host' | 'path';

export interface CloudBackupConfig {
  enabled: boolean;
  provider: string;
  webdavEndpoint: string;
  webdavFilePath: string;
  s3Endpoint: string;
  s3Bucket?: string;
  s3Region?: string;
  s3ObjectKey: string;
  s3AddressingStyle: CloudBackupS3AddressingStyle;
  proxyMode: CloudBackupProxyMode;
  allowInsecureHttp: boolean;
  schedule: string;
  backupCategories: string[];
  hasWebdavCredential: boolean;
  hasS3Credential: boolean;
  hasEncryptionKey: boolean;
  webdavUsernameHint?: string;
  s3AccessKeyHint?: string;
  webdavLastSyncAt?: string;
  webdavLastSyncSuccess: boolean;
  webdavLastSyncError?: string;
  webdavRemoteAvailable: boolean;
  webdavRemoteUpdatedAt?: string;
  s3LastSyncAt?: string;
  s3LastSyncSuccess: boolean;
  s3LastSyncError?: string;
  s3RemoteAvailable: boolean;
  s3RemoteUpdatedAt?: string;
}

export interface CloudBackupTestResult {
  success: boolean;
  provider: string;
  endpoint?: string;
  latencyMs: number;
  remoteExists: boolean;
  remoteSize?: number;
  remoteUpdatedAt?: string;
  remoteEtag?: string;
  message?: string;
  hint?: string;
}

export interface CloudBackupSecretDraft {
  webdavUsername: string;
  webdavPassword: string;
  s3AccessKey: string;
  s3SecretKey: string;
  encryptionPassword: string;
}

export interface CloudBackupClearFlags {
  clearWebdavCredential?: boolean;
  clearS3Credential?: boolean;
  clearEncryptionKey?: boolean;
}

export type CloudBackupSecretField =
  | 'webdavUsername'
  | 'webdavPassword'
  | 's3AccessKey'
  | 's3SecretKey'
  | 'encryptionPassword';

export interface CloudBackupPreviewItemResult {
  category: string;
  itemKey: string;
  title: string;
  format: 'sql' | 'json' | 'text' | string;
  content: string;
  redacted?: boolean;
  truncated?: boolean;
}

export interface CloudBackupSyncStatus {
  lastSyncAt?: string;
  pulledConnections?: number;
  pulledQueries?: number;
  pulledFiles?: number;
  restartRequired?: boolean;
}

export interface CloudBackupBindings {
  CloudBackupGetConfig?: () => Promise<CloudBackupConfig>;
  SaveCloudBackupConfig?: (input: Record<string, unknown>) => Promise<CloudBackupConfig>;
  CloudBackupRevealSecret?: (field: CloudBackupSecretField) => Promise<string>;
  CloudBackupTestConnection?: (input: Record<string, unknown>) => Promise<CloudBackupTestResult>;
  CloudBackupSyncNow?: () => Promise<CloudBackupSyncStatus>;
  CloudBackupPreviewRestore?: () => Promise<CloudBackupRestorePreview>;
  CloudBackupPreviewItem?: (
    confirmationToken: string,
    category: string,
    itemKey: string,
  ) => Promise<CloudBackupPreviewItemResult>;
  CloudBackupRestore?: (request: {
    confirmationToken: string;
    categories: string[];
  }) => Promise<CloudBackupRestoreResult>;
  GetSavedConnections?: () => Promise<SavedConnection[]>;
  LoadConnectionSidebarLayout?: () => Promise<ConnectionSidebarLayout>;
  GetSavedQueries?: () => Promise<SavedQuery[]>;
  GetSavedQueryGroups?: () => Promise<SavedQueryGroup[]>;
}

export const EMPTY_SECRET_DRAFT: CloudBackupSecretDraft = {
  webdavUsername: '',
  webdavPassword: '',
  s3AccessKey: '',
  s3SecretKey: '',
  encryptionPassword: '',
};

export const DEFAULT_CLOUD_BACKUP_CONFIG: CloudBackupConfig = {
  enabled: false,
  provider: 'webdav',
  webdavEndpoint: '',
  webdavFilePath: 'gonavi/backup.gonavi',
  s3Endpoint: '',
  s3Bucket: '',
  s3Region: 'us-east-1',
  s3ObjectKey: 'gonavi/backup.gonavi',
  s3AddressingStyle: 'auto',
  proxyMode: 'direct',
  allowInsecureHttp: false,
  schedule: 'manual',
  backupCategories: [...CLOUD_BACKUP_CATEGORY_IDS],
  hasWebdavCredential: false,
  hasS3Credential: false,
  hasEncryptionKey: false,
  webdavUsernameHint: '',
  s3AccessKeyHint: '',
  webdavLastSyncSuccess: false,
  webdavRemoteAvailable: false,
  s3LastSyncSuccess: false,
  s3RemoteAvailable: false,
};

export const getCloudBackupBindings = (): CloudBackupBindings | null => {
  if (typeof window === 'undefined') return null;
  const goWindow = window as unknown as {
    go?: { app?: { App?: CloudBackupBindings } };
  };
  return goWindow.go?.app?.App ?? null;
};

export const fallbackText = (
  t: CloudBackupTranslate,
  key: string,
  value: string,
  params?: I18nParams,
): string => {
  const translated = t(key, params);
  return translated === key ? value : translated;
};

export const formatSyncTimestamp = (value?: string): string => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
};

export const formatByteSize = (bytes?: number): string => {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    return '';
  }
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

export const normalizeLoadedCloudBackupConfig = (
  loaded: Partial<CloudBackupConfig> | null | undefined,
): CloudBackupConfig => {
  const proxyMode: CloudBackupProxyMode = loaded?.proxyMode === 'global' ? 'global' : 'direct';
  const s3AddressingStyle: CloudBackupS3AddressingStyle = loaded?.s3AddressingStyle === 'virtual-host'
    || loaded?.s3AddressingStyle === 'path'
    ? loaded.s3AddressingStyle
    : 'auto';
  return {
    ...DEFAULT_CLOUD_BACKUP_CONFIG,
    ...loaded,
    proxyMode,
    s3AddressingStyle,
    allowInsecureHttp: Boolean(loaded?.allowInsecureHttp),
    backupCategories: Array.isArray(loaded?.backupCategories)
      ? loaded.backupCategories
      : [...CLOUD_BACKUP_CATEGORY_IDS],
  };
};

const COMPARED_CONFIG_FIELDS: ReadonlyArray<keyof CloudBackupConfig> = [
  'enabled',
  'provider',
  'webdavEndpoint',
  'webdavFilePath',
  's3Endpoint',
  's3Bucket',
  's3Region',
  's3ObjectKey',
  's3AddressingStyle',
  'proxyMode',
  'allowInsecureHttp',
  'schedule',
];

export const hasUnsavedCloudBackupChanges = (
  config: CloudBackupConfig,
  savedConfig: CloudBackupConfig,
  secrets: CloudBackupSecretDraft,
): boolean => {
  const configChanged = COMPARED_CONFIG_FIELDS.some(
    (field) => config[field] !== savedConfig[field],
  );
  if (configChanged) return true;
  if (config.backupCategories.length !== savedConfig.backupCategories.length) {
    return true;
  }
  if (config.backupCategories.some((item, index) => item !== savedConfig.backupCategories[index])) {
    return true;
  }
  return Boolean(
    secrets.webdavUsername
    || secrets.webdavPassword
    || secrets.s3AccessKey
    || secrets.s3SecretKey
    || secrets.encryptionPassword,
  );
};

export const buildCloudBackupPayloadInput = (
  config: CloudBackupConfig,
  secrets: CloudBackupSecretDraft,
  clearFlags: CloudBackupClearFlags = {},
): Record<string, unknown> => ({
  enabled: config.enabled,
  provider: config.provider,
  webdavEndpoint: config.webdavEndpoint,
  webdavFilePath: config.webdavFilePath,
  s3Endpoint: config.s3Endpoint,
  s3Bucket: config.s3Bucket || '',
  s3Region: config.s3Region || '',
  s3ObjectKey: config.s3ObjectKey,
  s3AddressingStyle: config.s3AddressingStyle,
  proxyMode: config.proxyMode,
  allowInsecureHttp: config.allowInsecureHttp,
  schedule: config.schedule,
  backupCategories: config.backupCategories,
  webdavUsername: secrets.webdavUsername,
  webdavPassword: secrets.webdavPassword,
  s3AccessKey: secrets.s3AccessKey,
  s3SecretKey: secrets.s3SecretKey,
  encryptionPassword: secrets.encryptionPassword,
  ...(clearFlags.clearWebdavCredential ? { clearWebdavCredential: true } : {}),
  ...(clearFlags.clearS3Credential ? { clearS3Credential: true } : {}),
  ...(clearFlags.clearEncryptionKey ? { clearEncryptionKey: true } : {}),
});

export const resolveCloudBackupHintText = (
  t: CloudBackupTranslate,
  hint?: string,
): string => {
  switch (hint) {
    case 'proxy_reset':
      return fallbackText(
        t,
        'app.cloud_backup.hint.proxy_reset',
        'Connection was reset by the local proxy. Switch network route to Direct for domestic NAS or self-hosted WebDAV.',
      );
    case 'auth_failed':
      return fallbackText(
        t,
        'app.cloud_backup.hint.auth_failed',
        'Authentication failed. Verify your username/password or Access Key/Secret Key and remote directory permissions.',
      );
    case 's3_addressing_or_region':
      return fallbackText(
        t,
        'app.cloud_backup.hint.s3_addressing_or_region',
        'S3 rejected the addressing style or region. Try switching between Virtual-Host and Path-Style or verifying the Region.',
      );
    case 's3_bucket_not_found':
      return fallbackText(
        t,
        'app.cloud_backup.hint.s3_bucket_not_found',
        'Target S3 bucket was not found. Check the bucket name and endpoint.',
      );
    case 'lan_http_opt_in':
      return fallbackText(
        t,
        'app.cloud_backup.hint.lan_http_opt_in',
        'Plain HTTP is blocked by default. Use HTTPS, or enable Allow LAN HTTP for private network or Tailscale hosts.',
      );
    case 'tls_error':
      return fallbackText(
        t,
        'app.cloud_backup.hint.tls_error',
        'TLS certificate verification failed. Check the server certificate chain or system trust store.',
      );
    case 'network_unreachable':
      return fallbackText(
        t,
        'app.cloud_backup.hint.network_unreachable',
        'Remote host is unreachable or timed out. Check the URL, firewall, or try toggling Direct vs Global Proxy.',
      );
    default:
      return '';
  }
};

export const inferCloudBackupHint = (
  config: Pick<CloudBackupConfig, 'proxyMode'>,
  rawError: string,
): string => {
  const text = String(rawError || '').toLowerCase();
  if (!text) return '';
  if (
    text.includes('127.0.0.1:')
    || text.includes('proxyconnect')
    || (config.proxyMode === 'global'
      && (text.includes('connection reset') || text.includes('eof') || text.includes('connection refused')))
  ) {
    return 'proxy_reset';
  }
  if (
    text.includes('401')
    || text.includes('authentication failed')
    || text.includes('invalidaccesskeyid')
    || text.includes('accessdenied')
  ) {
    return 'auth_failed';
  }
  if (
    text.includes('signaturedoesnotmatch')
    || text.includes('secondleveldomainforbidden')
    || text.includes('permanentredirect')
    || text.includes('authorizationheadermalformed')
  ) {
    return 's3_addressing_or_region';
  }
  if (text.includes('nosuchbucket') || (text.includes('bucket') && text.includes('not found'))) {
    return 's3_bucket_not_found';
  }
  if (text.includes('https') && text.includes('endpoint')) {
    return 'lan_http_opt_in';
  }
  if (text.includes('x509:') || text.includes('tls:')) {
    return 'tls_error';
  }
  if (text.includes('timeout') || text.includes('deadline exceeded') || text.includes('no such host')) {
    return 'network_unreachable';
  }
  return '';
};

export const countKeyringReadySlots = (config: CloudBackupConfig): { ready: number; total: number } => {
  const remoteReady = config.provider === 's3' ? config.hasS3Credential : config.hasWebdavCredential;
  const ready = (remoteReady ? 1 : 0) + (config.hasEncryptionKey ? 1 : 0);
  return { ready, total: 2 };
};

export const getActiveRemoteObjectLabel = (config: CloudBackupConfig): string => {
  const raw = config.provider === 's3' ? config.s3ObjectKey : config.webdavFilePath;
  const trimmed = String(raw || '').trim();
  if (!trimmed) return 'backup.gonavi';
  const parts = trimmed.split('/').filter(Boolean);
  return parts[parts.length - 1] || trimmed;
};
