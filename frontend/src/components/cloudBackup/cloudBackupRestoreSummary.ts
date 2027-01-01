import type { I18nParams } from '../../i18n';
import type { CloudBackupRestoreCategory } from '../CloudBackupRestoreDialog';
import { fallbackText } from './cloudBackupTypes';

export type CloudBackupRestoreStrategy = 'merge' | 'replace';

export interface CloudBackupRestoreSelectionSummary {
  selectedCount: number;
  totalCount: number;
  mergeCategoryCount: number;
  replaceCategoryCount: number;
  selectedConnections: number;
  selectedFiles: number;
  restartRequired: boolean;
}

export interface CloudBackupPulledCounts {
  pulledConnections?: number;
  pulledQueries?: number;
  pulledFiles?: number;
  restartRequired?: boolean;
}

type Translate = (key: string, params?: I18nParams) => string;

export const getCloudBackupCategoryRestoreStrategy = (
  categoryId: string,
): CloudBackupRestoreStrategy => (
  categoryId === 'connections' || categoryId === 'saved_queries' ? 'merge' : 'replace'
);

export const summarizeCloudBackupRestoreSelection = (
  categories: ReadonlyArray<CloudBackupRestoreCategory>,
  selectedIds: ReadonlyArray<string>,
): CloudBackupRestoreSelectionSummary => {
  const selectedSet = new Set(selectedIds);
  let selectedCount = 0;
  let mergeCategoryCount = 0;
  let replaceCategoryCount = 0;
  let selectedConnections = 0;
  let selectedFiles = 0;
  let restartRequired = false;

  for (const category of categories) {
    if (!selectedSet.has(category.id)) continue;
    selectedCount += 1;
    if (getCloudBackupCategoryRestoreStrategy(category.id) === 'merge') {
      mergeCategoryCount += 1;
    } else {
      replaceCategoryCount += 1;
    }
    if (category.id === 'connections') {
      selectedConnections += Math.max(0, Number(category.itemCount) || 0);
    } else {
      selectedFiles += Math.max(0, Number(category.itemCount) || 0);
    }
    if (category.restartRequired) {
      restartRequired = true;
    }
  }

  return {
    selectedCount,
    totalCount: categories.length,
    mergeCategoryCount,
    replaceCategoryCount,
    selectedConnections,
    selectedFiles,
    restartRequired,
  };
};

export const countCloudBackupPulledItems = (
  status?: CloudBackupPulledCounts | null,
): number => (
  Math.max(0, Number(status?.pulledConnections) || 0)
  + Math.max(0, Number(status?.pulledQueries) || 0)
  + Math.max(0, Number(status?.pulledFiles) || 0)
);

export const formatCloudBackupPulledSummary = (
  t: Translate,
  status?: CloudBackupPulledCounts | null,
): string => {
  const parts: string[] = [];
  const connections = Math.max(0, Number(status?.pulledConnections) || 0);
  const queries = Math.max(0, Number(status?.pulledQueries) || 0);
  const files = Math.max(0, Number(status?.pulledFiles) || 0);

  if (connections > 0) {
    parts.push(
      fallbackText(
        t,
        'app.cloud_backup.connection_count',
        `${connections} connections`,
        { count: connections },
      ),
    );
  }
  if (queries > 0) {
    parts.push(
      fallbackText(
        t,
        'app.cloud_backup.query_count',
        `${queries} queries`,
        { count: queries },
      ),
    );
  }
  if (files > 0) {
    parts.push(
      fallbackText(
        t,
        'app.cloud_backup.file_count',
        `${files} files`,
        { count: files },
      ),
    );
  }
  const separator = fallbackText(t, 'app.cloud_backup.list_separator', ', ');
  return parts.join(separator);
};
