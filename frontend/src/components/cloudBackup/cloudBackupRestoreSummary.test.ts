import { describe, expect, it } from 'vitest';
import {
  countCloudBackupPulledItems,
  formatCloudBackupPulledSummary,
  getCloudBackupCategoryRestoreStrategy,
  summarizeCloudBackupRestoreSelection,
} from './cloudBackupRestoreSummary';
import type { CloudBackupRestoreCategory } from '../CloudBackupRestoreDialog';

const ALL_SIX_CATEGORIES: CloudBackupRestoreCategory[] = [
  { id: 'connections', itemCount: 20, restartRequired: false },
  { id: 'saved_queries', itemCount: 29, restartRequired: false },
  { id: 'ai_settings', itemCount: 1, restartRequired: true },
  { id: 'proxy_settings', itemCount: 1, restartRequired: true },
  { id: 'daily_secrets', itemCount: 1, restartRequired: true },
  { id: 'update_settings', itemCount: 1, restartRequired: true },
];

describe('cloudBackupRestoreSummary', () => {
  it('classifies connections and saved queries as merge-by-ID and singleton configs as replace-local', () => {
    expect(getCloudBackupCategoryRestoreStrategy('connections')).toBe('merge');
    expect(getCloudBackupCategoryRestoreStrategy('saved_queries')).toBe('merge');
    expect(getCloudBackupCategoryRestoreStrategy('ai_settings')).toBe('replace');
    expect(getCloudBackupCategoryRestoreStrategy('proxy_settings')).toBe('replace');
    expect(getCloudBackupCategoryRestoreStrategy('daily_secrets')).toBe('replace');
    expect(getCloudBackupCategoryRestoreStrategy('update_settings')).toBe('replace');
  });

  it('summarizes full, merge-only, and empty restore selections accurately', () => {
    expect(
      summarizeCloudBackupRestoreSelection(
        ALL_SIX_CATEGORIES,
        ALL_SIX_CATEGORIES.map((c) => c.id),
      ),
    ).toEqual({
      selectedCount: 6,
      totalCount: 6,
      mergeCategoryCount: 2,
      replaceCategoryCount: 4,
      selectedConnections: 20,
      selectedFiles: 33,
      restartRequired: true,
    });

    expect(
      summarizeCloudBackupRestoreSelection(ALL_SIX_CATEGORIES, ['connections', 'saved_queries']),
    ).toEqual({
      selectedCount: 2,
      totalCount: 6,
      mergeCategoryCount: 2,
      replaceCategoryCount: 0,
      selectedConnections: 20,
      selectedFiles: 29,
      restartRequired: false,
    });

    expect(summarizeCloudBackupRestoreSelection(ALL_SIX_CATEGORIES, [])).toEqual({
      selectedCount: 0,
      totalCount: 6,
      mergeCategoryCount: 0,
      replaceCategoryCount: 0,
      selectedConnections: 0,
      selectedFiles: 0,
      restartRequired: false,
    });
  });

  it('counts and formats bidirectional sync pulled items', () => {
    expect(countCloudBackupPulledItems(null)).toBe(0);
    expect(countCloudBackupPulledItems({ pulledConnections: 2, pulledQueries: 3, pulledFiles: 1 })).toBe(6);

    const identityT = (key: string) => key;
    expect(
      formatCloudBackupPulledSummary(identityT, { pulledConnections: 2, pulledQueries: 3, pulledFiles: 1 }),
    ).toBe('2 connections, 3 queries, 1 files');
    expect(
      formatCloudBackupPulledSummary(identityT, { pulledConnections: 1 }),
    ).toBe('1 connections');
    expect(formatCloudBackupPulledSummary(identityT, {})).toBe('');
  });
});
