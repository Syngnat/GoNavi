import type { ConnectionConfig, SavedConnection } from '../types';
import { t } from '../i18n';

export type ConnectionImportSource = 'all' | 'gonavi' | 'navicat' | 'dbeaver' | 'datagrip' | 'workbench' | 'excel';
export type ConnectionExportFormat = 'package' | 'excel';
export type ConnectionImportKind =
  | 'app-managed-package'
  | 'encrypted-package'
  | 'legacy-json'
  | 'generic-json'
  | 'mysql-workbench-xml'
  | 'navicat-ncx'
  | 'dbeaver-json'
  | 'datagrip-xml'
  | 'invalid';
export type ConnectionPackageDialogSnapshot = {
  open: boolean;
  mode: 'export' | 'import';
  exportFormat?: ConnectionExportFormat;
  includeSecrets: boolean;
  useFilePassword: boolean;
  password: string;
  error: string;
  confirmLoading: boolean;
  // 导出时必选；导入弹窗可为空数组。始终为 string[]，避免 setState 类型不兼容。
  selectedConnectionIds: string[];
};
export type ConnectionPackageDialogUpdater<T extends ConnectionPackageDialogSnapshot = ConnectionPackageDialogSnapshot> = (
  current: T,
) => T;

export type ConnectionPackageExportResult<T extends ConnectionPackageDialogSnapshot = ConnectionPackageDialogSnapshot> =
  | { kind: 'canceled'; nextDialog: ConnectionPackageDialogUpdater<T> }
  | { kind: 'succeeded' }
  | { kind: 'failed'; error: string };

type JsonObject = Record<string, unknown>;

const CONNECTION_PACKAGE_KIND = 'gonavi_connection_package';
const CONNECTION_PACKAGE_SCHEMA_VERSION_V2 = 2;
const CONNECTION_PACKAGE_PROTECTION_APP_MANAGED = 1;
const CONNECTION_PACKAGE_PROTECTION_FILE_PASSWORD = 2;
export const BACKEND_CANCELLED_MESSAGE = '已取消';
const CONNECTION_PACKAGE_PASSWORD_REQUIRED_MESSAGE = t(
  'file.backend.error.connection_package_password_required',
  undefined,
  'zh-CN',
);

const isJsonObject = (value: unknown): value is JsonObject => (
  typeof value === 'object' && value !== null && !Array.isArray(value)
);

const isConnectionPackageKDF = (value: unknown): value is JsonObject => (
  isJsonObject(value)
  && typeof value.name === 'string'
  && typeof value.memoryKiB === 'number'
  && typeof value.timeCost === 'number'
  && typeof value.parallelism === 'number'
  && typeof value.salt === 'string'
);

const isConnectionPackageEnvelope = (value: unknown): value is JsonObject => (
  isJsonObject(value)
  && typeof value.schemaVersion === 'number'
  && value.kind === CONNECTION_PACKAGE_KIND
  && typeof value.cipher === 'string'
  && isConnectionPackageKDF(value.kdf)
  && typeof value.nonce === 'string'
  && typeof value.payload === 'string'
);

const isConnectionPackageV2Envelope = (value: unknown): value is JsonObject => (
  isJsonObject(value)
  && value.kind === CONNECTION_PACKAGE_KIND
  && value.v === CONNECTION_PACKAGE_SCHEMA_VERSION_V2
  && typeof value.p === 'number'
);

const isConnectionPackageKDFV2 = (value: unknown): value is JsonObject => (
  isJsonObject(value)
  && typeof value.n === 'string'
  && typeof value.m === 'number'
  && typeof value.t === 'number'
  && typeof value.l === 'number'
  && typeof value.s === 'string'
);

const isConnectionPackageV2AppManagedEnvelope = (value: unknown): value is JsonObject => (
  isConnectionPackageV2Envelope(value)
  && value.p === CONNECTION_PACKAGE_PROTECTION_APP_MANAGED
  && Array.isArray(value.connections)
);

const isConnectionPackageV2ProtectedEnvelope = (value: unknown): value is JsonObject => (
  isConnectionPackageV2Envelope(value)
  && value.p === CONNECTION_PACKAGE_PROTECTION_FILE_PASSWORD
  && isConnectionPackageKDFV2(value.kdf)
  && typeof value.nc === 'string'
  && typeof value.d === 'string'
);

const isLegacyConnectionConfig = (value: unknown): value is JsonObject => (
  isJsonObject(value)
  && typeof value.type === 'string'
);

const isLegacyConnectionItem = (value: unknown): value is JsonObject => (
  isJsonObject(value)
  && typeof value.id === 'string'
  && typeof value.name === 'string'
  && isLegacyConnectionConfig(value.config)
);

const parseConnectionImportRaw = (raw: unknown): unknown => {
  if (typeof raw !== 'string') {
    return raw;
  }

  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
};

const isMySQLWorkbenchXML = (raw: string): boolean => (
  raw.includes('<data') && raw.includes('grt_format') && raw.includes('db.mgmt.Connection')
);

const isDataGripXML = (raw: string): boolean => (
  raw.includes('<data-source')
  && (raw.includes('<jdbc-url>') || raw.includes('DataSourceManagerImpl'))
);

const isNavicatNCX = (raw: string): boolean => (
  raw.includes('<Connection')
  && raw.includes('ConnType=')
  && raw.includes('ConnectionName=')
);

const isDBeaverDataSourcesObject = (value: unknown): boolean => {
  if (!isJsonObject(value) || !isJsonObject(value.connections)) {
    return false;
  }
  const entries = Object.values(value.connections);
  if (entries.length === 0) {
    return false;
  }
  return entries.some((entry) => (
    isJsonObject(entry)
    && (
      typeof entry.provider === 'string'
      || typeof entry.driver === 'string'
      || (isJsonObject(entry.configuration) && (typeof entry.configuration.url === 'string' || typeof entry.configuration.host === 'string'))
    )
  ));
};

const isEncryptedGenericJSONEnvelope = (value: unknown): boolean => {
  if (!isJsonObject(value) || 'kind' in value) {
    return false;
  }
  if (value.version !== 1) {
    return false;
  }
  if (
    typeof value.format === 'string'
    && value.format.trim() !== ''
    && !value.format.trim().toLowerCase().endsWith('-encrypted')
  ) {
    return false;
  }
  return (
    typeof value.salt === 'string' && value.salt.trim() !== ''
    && typeof value.iv === 'string' && value.iv.trim() !== ''
    && typeof value.data === 'string' && value.data.trim() !== ''
  );
};

const isGenericConnectionEntry = (value: unknown): boolean => {
  if (!isJsonObject(value)) {
    return false;
  }
  const hasDirectField = [
    value.db_type,
    value.dbType,
    value.type,
    value.driver,
    value.connection_string,
    value.uri,
    value.url,
  ].some((field) => typeof field === 'string' && field.trim() !== '');
  if (hasDirectField) {
    return true;
  }
  return isJsonObject(value.config) && (
    (typeof value.config.type === 'string' && value.config.type.trim() !== '')
    || (typeof value.config.db_type === 'string' && value.config.db_type.trim() !== '')
  );
};

const isGenericConnectionsJSON = (value: unknown): boolean => {
  if (Array.isArray(value)) {
    return value.length > 0 && value.some((item) => isGenericConnectionEntry(item));
  }
  if (!isJsonObject(value) || 'kind' in value || !Array.isArray(value.connections)) {
    return false;
  }
  if (value.connections.length === 0) {
    return typeof value.format === 'string' && value.format.trim() !== '';
  }
  return value.connections.some((item) => isGenericConnectionEntry(item));
};

export const detectConnectionImportKind = (raw: unknown): ConnectionImportKind => {
  if (typeof raw === 'string' && isDataGripXML(raw)) {
    return 'datagrip-xml';
  }
  if (typeof raw === 'string' && isMySQLWorkbenchXML(raw)) {
    return 'mysql-workbench-xml';
  }
  if (typeof raw === 'string' && isNavicatNCX(raw)) {
    return 'navicat-ncx';
  }

  const parsed = parseConnectionImportRaw(raw);

  if (isConnectionPackageV2AppManagedEnvelope(parsed)) {
    return 'app-managed-package';
  }

  if (isConnectionPackageV2ProtectedEnvelope(parsed)) {
    return 'encrypted-package';
  }

  if (isConnectionPackageV2Envelope(parsed)) {
    return 'invalid';
  }

  if (isEncryptedGenericJSONEnvelope(parsed)) {
    return 'encrypted-package';
  }

  if (isDBeaverDataSourcesObject(parsed)) {
    return 'dbeaver-json';
  }

  if (Array.isArray(parsed) && parsed.every((item) => isLegacyConnectionItem(item))) {
    return 'legacy-json';
  }

  if (isGenericConnectionsJSON(parsed)) {
    return 'generic-json';
  }

  if (isConnectionPackageEnvelope(parsed)) {
    return 'encrypted-package';
  }

  return 'invalid';
};

/**
 * ImportConfigFile 统一入口对 .xlsx 直接完成后端导入，并以
 * { gonaviExcelImport: true, result } 信封返回结果；文本格式仍返回原始内容。
 * 这里解出 Excel 导入结果，非信封返回 null。
 */
export const parseConnectionsExcelImportEnvelope = (raw: string): unknown | null => {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed.startsWith('{')) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (
      parsed
      && typeof parsed === 'object'
      && (parsed as { gonaviExcelImport?: unknown }).gonaviExcelImport === true
    ) {
      return (parsed as { result?: unknown }).result ?? null;
    }
  } catch {
    return null;
  }
  return null;
};

export const normalizeConnectionPackagePassword = (value: string): string => value.trim();

const matchesPasswordRequiredMessage = (message: string): boolean => {
  const trimmed = message.trim();
  return (
    trimmed === CONNECTION_PACKAGE_PASSWORD_REQUIRED_MESSAGE
    || trimmed === t('file.backend.error.connection_package_password_required').trim()
  );
};

export const isConnectionPackagePasswordRequiredError = (value: unknown): boolean => {
  if (typeof value === 'string') {
    return matchesPasswordRequiredMessage(value);
  }

  if (value instanceof Error) {
    return matchesPasswordRequiredMessage(value.message);
  }

  return isJsonObject(value)
    && typeof value.message === 'string'
    && matchesPasswordRequiredMessage(value.message);
};

export const isBackendCancelledResult = (result: unknown): boolean => (
  isJsonObject(result)
  && result.success === false
  && result.message === BACKEND_CANCELLED_MESSAGE
);

export const isConnectionPackageExportCanceled = (result: unknown): boolean => (
  isBackendCancelledResult(result)
);

const formatConnectionPackageExportFailure = (detail?: string): string => {
  const normalizedDetail = String(detail || '').trim();
  if (!normalizedDetail) {
    return t('app.connection_package.message.export_failed');
  }
  return `${t('app.connection_package.message.export_failed')}: ${normalizedDetail}`;
};

export const resolveConnectionPackageExportResult = <T extends ConnectionPackageDialogSnapshot>(
  _currentDialog: T,
  result: unknown,
): ConnectionPackageExportResult<T> => {
  if (isConnectionPackageExportCanceled(result)) {
    return {
      kind: 'canceled',
      nextDialog: (current) => ({
        ...current,
        confirmLoading: false,
        error: '',
      }),
    };
  }

  if (isJsonObject(result) && result.success === true) {
    return { kind: 'succeeded' };
  }

  return {
    kind: 'failed',
    error: isJsonObject(result) && typeof result.message === 'string' && result.message.trim()
      ? formatConnectionPackageExportFailure(result.message)
      : formatConnectionPackageExportFailure(),
  };
};

const legacyExportRemovedError = (): never => {
  throw new Error('Legacy connection JSON export has been removed. Use the recovery package flow instead.');
};

export const sanitizeConnectionConfigForExport = (_config: ConnectionConfig): never => legacyExportRemovedError();

export const buildExportableConnections = (_connections: SavedConnection[]): never => legacyExportRemovedError();
