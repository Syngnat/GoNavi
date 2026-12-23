import type { DataSyncStudioTextKey } from '../textStudio';

export type DataSyncErrorCategory =
  | 'config_changed'
  | 'cdc'
  | 'index_failed'
  | 'ddl_failed'
  | 'permission'
  | 'key_conflict'
  | 'connection'
  | 'generic';

export interface DataSyncErrorDiagnosis {
  category: DataSyncErrorCategory;
  affectedObject: string;
  errorCode: string;
  titleKey: DataSyncStudioTextKey;
  summaryKey: DataSyncStudioTextKey;
  stepKeys: DataSyncStudioTextKey[];
}

const extractAffectedObject = (raw: string): string => {
  // i18n-scan: allow-raw backend error sentinel matcher
  const tableFieldMatch = raw.match(/(?:表|table)\s*=\s*([^\s,;，；:：]+)/i);
  if (tableFieldMatch?.[1]) return tableFieldMatch[1].trim();

  const recreateMatch = raw.match(
    /(?:recreate|create|drop)\s+target\s+table\s+([^\s:;]+(?:\s*->\s*[^\s:;]+)?)/i,
  );
  if (recreateMatch?.[1]) return recreateMatch[1].trim();

  const onTableMatch = raw.match(/\bON\s+((?:"[^"]+"|`[^`]+`|\[[^\]]+\]|[A-Za-z0-9_]+)(?:\.(?:"[^"]+"|`[^`]+`|\[[^\]]+\]|[A-Za-z0-9_]+))?)/i);
  if (onTableMatch?.[1]) return onTableMatch[1].replace(/["`[\]]/g, '').trim();

  return '';
};

const extractErrorCode = (raw: string): string => {
  const match = raw.match(
    /\b(?:Error\s*-?\d+|ORA-\d+|SQLSTATE\s*[A-Z0-9]{5}|DM-\d+|MSG\s+\d+|errno\s*\d+)\b/i,
  );
  return match?.[0]?.trim() || '';
};

// i18n-scan: allow-raw backend error sentinel matchers
const CONFIG_CHANGED_PATTERN = /(任务配置|configuration changed during launch|task changed during this operation|preflight is not current|definition_changed)/i;
// i18n-scan: allow-raw backend error sentinel matchers
const CDC_ERROR_PATTERN = /(replica identity full|sp_cdc_enable_db|sp_cdc_enable_table|wal_level\s*=\s*logical|binlog_format|binlog_row_image|binlog history|replication slot|min_lsn|server_uuid changed|system_id changed|cdc checkpoint is incompatible|no apply-safe row|partial_json|cdc adapter is not registered)/i;
// i18n-scan: allow-raw backend error sentinel matchers
const INDEX_FAILED_PATTERN = /(创建索引失败|create unique index|create index|无效的索引名|-7021|duplicate key name)/i;
// i18n-scan: allow-raw backend error sentinel matchers
const PERMISSION_PATTERN = /(permission denied|access denied|read-only|readonly|只读|权限不足|insufficient privileges|无权)/i;
// i18n-scan: allow-raw backend error sentinel matchers
const DDL_FAILED_PATTERN = /(recreate target table|create target table|drop target table|create table|alter table|建表失败|创建目标表失败|补齐字段失败)/i;
// i18n-scan: allow-raw backend error sentinel matchers
const KEY_CONFLICT_PATTERN = /(primary key|unique constraint|duplicate entry|key_columns_required|主键|唯一约束|唯一性约束)/i;
// i18n-scan: allow-raw backend error sentinel matchers
const CONNECTION_PATTERN = /(connection refused|timed out|timeout|broken pipe|dial tcp|连接失败|连接超时|connection reset|\beof\b)/i;

const classifyErrorCategory = (raw: string): DataSyncErrorCategory => {
  if (CONFIG_CHANGED_PATTERN.test(raw)) return 'config_changed';
  if (CDC_ERROR_PATTERN.test(raw)) return 'cdc';
  if (INDEX_FAILED_PATTERN.test(raw)) return 'index_failed';
  if (PERMISSION_PATTERN.test(raw)) return 'permission';
  if (DDL_FAILED_PATTERN.test(raw)) return 'ddl_failed';
  if (KEY_CONFLICT_PATTERN.test(raw)) return 'key_conflict';
  if (CONNECTION_PATTERN.test(raw)) return 'connection';
  return 'generic';
};

const CATEGORY_STEP_KEYS: Record<DataSyncErrorCategory, DataSyncStudioTextKey[]> = {
  config_changed: [
    'studio.error_guide.config_changed.step_1',
    'studio.error_guide.config_changed.step_2',
  ],
  cdc: [
    'studio.error_guide.cdc.step_1',
    'studio.error_guide.cdc.step_2',
    'studio.error_guide.cdc.step_3',
  ],
  index_failed: [
    'studio.error_guide.index_failed.step_1',
    'studio.error_guide.index_failed.step_2',
    'studio.error_guide.index_failed.step_3',
  ],
  ddl_failed: [
    'studio.error_guide.ddl_failed.step_1',
    'studio.error_guide.ddl_failed.step_2',
    'studio.error_guide.ddl_failed.step_3',
  ],
  permission: [
    'studio.error_guide.permission.step_1',
    'studio.error_guide.permission.step_2',
    'studio.error_guide.permission.step_3',
  ],
  key_conflict: [
    'studio.error_guide.key_conflict.step_1',
    'studio.error_guide.key_conflict.step_2',
    'studio.error_guide.key_conflict.step_3',
  ],
  connection: [
    'studio.error_guide.connection.step_1',
    'studio.error_guide.connection.step_2',
  ],
  generic: [
    'studio.error_guide.generic.step_1',
    'studio.error_guide.generic.step_2',
    'studio.error_guide.generic.step_3',
  ],
};

// Maps raw database/runtime sync errors to structured, actionable user guidance.
export const diagnoseDataSyncError = (rawMessage: string): DataSyncErrorDiagnosis => {
  const trimmed = String(rawMessage || '').trim();
  const category = classifyErrorCategory(trimmed);
  return {
    category,
    affectedObject: extractAffectedObject(trimmed),
    errorCode: extractErrorCode(trimmed),
    titleKey: `studio.error_guide.${category}.title` as DataSyncStudioTextKey,
    summaryKey: `studio.error_guide.${category}.summary` as DataSyncStudioTextKey,
    stepKeys: CATEGORY_STEP_KEYS[category],
  };
};
