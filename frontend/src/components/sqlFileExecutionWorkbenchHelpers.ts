import { t as defaultTranslate } from '../i18n';
import type { SQLFileExecutionRunnerStatus, SQLFileExecutionState } from './useSQLFileExecutionRunner';

export type SQLFileExecutionHistoryEntry = SQLFileExecutionState & {
  requestKey: string;
};

export const EMPTY_SQL_FILE_EXECUTION_HISTORY: SQLFileExecutionHistoryEntry[] = [];

const LOCALIZED_IMPORT_STAGES = new Set([
  'prepare',
  'preflight',
  'read',
  'parse',
  'write',
  'finalize',
]);

export const formatSQLFileDateTime = (timestamp: number, locale: string): string => {
  if (!Number.isFinite(timestamp) || timestamp <= 0) {
    return '-';
  }
  return new Date(timestamp).toLocaleString(locale, { hour12: false });
};

export const getSQLFileDisplayName = (filePath: string): string => {
  const parts = String(filePath || '').split(/[\\/]/);
  return parts[parts.length - 1] || filePath;
};

export type SQLFileExecutionStatusMeta = {
  label: string;
  border: string;
  bg: string;
  text: string;
};

export const resolveSQLFilePreferenceStorage = (): Storage | null => {
  try {
    return typeof globalThis.localStorage === 'undefined' ? null : globalThis.localStorage;
  } catch {
    return null;
  }
};

export const resolveSQLFileStatusMeta = (
  status: SQLFileExecutionRunnerStatus,
  translate: typeof defaultTranslate = defaultTranslate,
): SQLFileExecutionStatusMeta => {
  const meta: Record<SQLFileExecutionRunnerStatus, SQLFileExecutionStatusMeta> = {
    idle: {
      label: translate('sidebar.sql_file_exec.workbench.empty.not_started'),
      border: 'var(--gn-br-2, rgba(148, 163, 184, 0.35))',
      bg: 'var(--gn-bg-subtle, rgba(148, 163, 184, 0.12))',
      text: 'var(--gn-fg-2, #475467)',
    },
    start: {
      label: translate('sidebar.sql_file_exec.workbench.stage.preparing'),
      border: 'color-mix(in srgb, var(--gn-info, #3b82f6) 30%, transparent)',
      bg: 'var(--gn-info-soft, rgba(59, 130, 246, 0.12))',
      text: 'var(--gn-info, #1d4ed8)',
    },
    running: {
      label: translate('sidebar.sql_file_exec.status.running'),
      border: 'color-mix(in srgb, var(--gn-status-connected, #10b981) 30%, transparent)',
      bg: 'color-mix(in srgb, var(--gn-status-connected, #10b981) 14%, transparent)',
      text: 'var(--gn-status-connected, #047857)',
    },
    stopping: {
      label: translate('sidebar.sql_file_exec.status.stopping'),
      border: 'color-mix(in srgb, var(--gn-warn, #f97316) 30%, transparent)',
      bg: 'var(--gn-warn-soft, rgba(249, 115, 22, 0.12))',
      text: 'var(--gn-warn, #c2410c)',
    },
    done: {
      label: translate('sidebar.sql_file_exec.status.done'),
      border: 'color-mix(in srgb, var(--gn-status-connected, #22c55e) 30%, transparent)',
      bg: 'color-mix(in srgb, var(--gn-status-connected, #22c55e) 14%, transparent)',
      text: 'var(--gn-status-connected, #15803d)',
    },
    cancelled: {
      label: translate('sidebar.sql_file_exec.status.cancelled'),
      border: 'color-mix(in srgb, var(--gn-warn, #f97316) 30%, transparent)',
      bg: 'var(--gn-warn-soft, rgba(249, 115, 22, 0.12))',
      text: 'var(--gn-warn, #c2410c)',
    },
    error: {
      label: translate('sidebar.sql_file_exec.status.error'),
      border: 'color-mix(in srgb, var(--gn-danger, #ef4444) 32%, transparent)',
      bg: 'color-mix(in srgb, var(--gn-danger, #ef4444) 12%, transparent)',
      text: 'var(--gn-danger, #dc2626)',
    },
  };
  return meta[status];
};

export const formatSQLFileExecutionSummary = (
  executed: number,
  failed: number,
  translate: typeof defaultTranslate = defaultTranslate,
): string =>
  `${translate('sidebar.sql_file_exec.executed_label')}${executed.toLocaleString()}${translate('sidebar.sql_file_exec.statements_separator')}${failed.toLocaleString()}${translate('sidebar.sql_file_exec.statements_suffix')}`;

export const resolveSQLFileProgressStatus = (
  status: SQLFileExecutionRunnerStatus,
): 'active' | 'success' | 'exception' | 'normal' => {
  if (status === 'done') return 'success';
  if (status === 'error') return 'exception';
  if (status === 'start' || status === 'running' || status === 'stopping') return 'active';
  return 'normal';
};

export const resolveSQLFileStageLabel = (
  stage: string,
  status: SQLFileExecutionRunnerStatus,
  translate: typeof defaultTranslate = defaultTranslate,
): string => {
  const normalizedStage = String(stage || '').trim();
  if (LOCALIZED_IMPORT_STAGES.has(normalizedStage)) {
    return translate(`import_preview.stage.${normalizedStage}`);
  }
  return normalizedStage || resolveSQLFileStatusMeta(status, translate).label;
};
