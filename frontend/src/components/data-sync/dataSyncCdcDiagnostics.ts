import type { DataSyncCdcSourceStatus } from './model';
import type { DataSyncWorkbenchTranslate } from './text';

// i18n-scan: allow-raw backend error sentinel matchers
const UNREGISTERED_CDC_ADAPTER_PATTERN =
  /(cdc adapter is not registered|no cdc adapter is available)/i;
const MYSQL_LOG_BIN_OFF_PATTERN = /(log_bin\s*=\s*off|binary logging is disabled)/i;
const MYSQL_BINLOG_FORMAT_PATTERN = /binlog_format\s*=\s*row/i;
const MYSQL_BINLOG_ROW_IMAGE_PATTERN = /binlog_row_image\s*=\s*full/i;
const MYSQL_PARTIAL_JSON_PATTERN = /partial_json|binlog_row_value_options/i;
const MYSQL_SERVER_ID_PATTERN = /non-zero\s+server_id/i;
const MYSQL_PRIVILEGE_PATTERN =
  /(replication slave|replication client|binlog monitor|mysql cdc probe was not authorized)/i;
const MYSQL_HTTP_TUNNEL_PATTERN = /http tunnelling cannot carry a mysql binary log stream/i;
const PG_WAL_LEVEL_PATTERN = /wal_level\s*=\s*logical/i;
const PG_SLOTS_OR_SENDERS_PATTERN = /(max_replication_slots|max_wal_senders)/i;
const PG_PRIVILEGE_OR_HBA_PATTERN =
  /(lacks the replication privilege|pg_hba\.conf|postgresql cdc probe was not authorized)/i;
const PG_REPLICA_IDENTITY_PATTERN = /replica identity full/i;
const PG_HTTP_TUNNEL_PATTERN = /http tunnelling cannot carry a logical replication stream/i;
const MSSQL_DB_NOT_ENABLED_PATTERN = /sp_cdc_enable_db/i;
const MSSQL_TABLE_NOT_ENABLED_PATTERN = /sp_cdc_enable_table/i;
const MSSQL_PRIVILEGE_PATTERN =
  /(cdc\.change_tables|sql server cdc probe was not authorized)/i;
const MSSQL_DATABASE_REQUIRED_PATTERN = /sql server cdc requires a (?:selected )?source database/i;
const MSSQL_HTTP_TUNNEL_PATTERN = /sql server cdc requires a tcp\/tls\/ssh\/proxy connection/i;
const MONGO_STANDALONE_PATTERN = /(standalone servers|replica set or sharded cluster)/i;
const MONGO_PRIVILEGE_PATTERN =
  /(mongodb cdc probe was not authorized|changestream and find privileges)/i;

export const isUnregisteredCdcAdapterError = (rawMessage: string): boolean =>
  UNREGISTERED_CDC_ADAPTER_PATTERN.test(String(rawMessage || ''));

export const formatDataSyncCdcAdapterLabel = (
  adapter: string,
  status: DataSyncCdcSourceStatus['status'],
  sourceType: string,
  t: DataSyncWorkbenchTranslate,
): string => {
  const trimmedAdapter = String(adapter || '').trim();
  if (trimmedAdapter) return trimmedAdapter;
  if (status === 'unsupported') return t('cdc.adapter_unavailable');
  return String(sourceType || '').trim() || '—';
};

export const formatDataSyncCdcReason = (
  rawReason: string,
  sourceType: string,
  t: DataSyncWorkbenchTranslate,
): string => {
  const trimmed = String(rawReason || '').trim();
  if (!trimmed) return '';
  const normalizedType = String(sourceType || '').trim() || 'unknown';
  if (UNREGISTERED_CDC_ADAPTER_PATTERN.test(trimmed)) {
    return t('cdc.reason.unsupported_source', { sourceType: normalizedType });
  }
  if (MYSQL_LOG_BIN_OFF_PATTERN.test(trimmed)) {
    return t('cdc.reason.mysql_log_bin_off');
  }
  if (MYSQL_BINLOG_FORMAT_PATTERN.test(trimmed)) {
    return t('cdc.reason.mysql_binlog_format');
  }
  if (MYSQL_BINLOG_ROW_IMAGE_PATTERN.test(trimmed)) {
    return t('cdc.reason.mysql_binlog_row_image');
  }
  if (MYSQL_PARTIAL_JSON_PATTERN.test(trimmed)) {
    return t('cdc.reason.mysql_partial_json');
  }
  if (MYSQL_SERVER_ID_PATTERN.test(trimmed)) {
    return t('cdc.reason.mysql_server_id');
  }
  if (MYSQL_PRIVILEGE_PATTERN.test(trimmed)) {
    return t('cdc.reason.mysql_privilege');
  }
  if (MYSQL_HTTP_TUNNEL_PATTERN.test(trimmed)) {
    return t('cdc.reason.mysql_http_tunnel');
  }
  if (PG_WAL_LEVEL_PATTERN.test(trimmed)) {
    return t('cdc.reason.pg_wal_level');
  }
  if (PG_SLOTS_OR_SENDERS_PATTERN.test(trimmed)) {
    return t('cdc.reason.pg_slots_or_senders');
  }
  if (PG_PRIVILEGE_OR_HBA_PATTERN.test(trimmed)) {
    return t('cdc.reason.pg_privilege');
  }
  if (PG_REPLICA_IDENTITY_PATTERN.test(trimmed)) {
    return t('cdc.reason.pg_replica_identity');
  }
  if (PG_HTTP_TUNNEL_PATTERN.test(trimmed)) {
    return t('cdc.reason.pg_http_tunnel');
  }
  if (MSSQL_DB_NOT_ENABLED_PATTERN.test(trimmed)) {
    return t('cdc.reason.mssql_db_not_enabled');
  }
  if (MSSQL_TABLE_NOT_ENABLED_PATTERN.test(trimmed)) {
    return t('cdc.reason.mssql_table_not_enabled');
  }
  if (MSSQL_PRIVILEGE_PATTERN.test(trimmed)) {
    return t('cdc.reason.mssql_privilege');
  }
  if (MSSQL_DATABASE_REQUIRED_PATTERN.test(trimmed)) {
    return t('cdc.reason.mssql_database_required');
  }
  if (MSSQL_HTTP_TUNNEL_PATTERN.test(trimmed)) {
    return t('cdc.reason.mssql_http_tunnel');
  }
  if (MONGO_STANDALONE_PATTERN.test(trimmed)) {
    return t('cdc.reason.mongo_standalone');
  }
  if (MONGO_PRIVILEGE_PATTERN.test(trimmed)) {
    return t('cdc.reason.mongo_privilege');
  }
  return trimmed;
};
