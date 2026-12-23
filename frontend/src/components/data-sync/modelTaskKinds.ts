export type DataSyncTaskKind =
  | 'backup'
  | 'migration'
  | 'reconcile'
  | 'querySink'
  | 'compare'
  | 'cdc';

export type DataSyncTaskLifecycle =
  | 'draft'
  | 'ready'
  | 'enabled'
  | 'paused'
  | 'archived';

export type DataSyncTaskStage =
  | 'endpoints'
  | 'mappings'
  | 'delivery'
  | 'trigger'
  | 'preflight';

export const DATA_SYNC_TASK_STAGES: readonly DataSyncTaskStage[] = [
  'endpoints',
  'mappings',
  'delivery',
  'trigger',
  'preflight',
];

// 对比是整库行为：选完源和目标直接比，表清单由执行期按源库展开，所以只有一步。
export const DATA_SYNC_COMPARE_STAGES: readonly DataSyncTaskStage[] = [
  'endpoints',
];

export const dataSyncTaskStages = (
  kind: DataSyncTaskKind,
): readonly DataSyncTaskStage[] =>
  kind === 'compare' ? DATA_SYNC_COMPARE_STAGES : DATA_SYNC_TASK_STAGES;

export type DataSyncCompareMode = 'schema' | 'data' | 'both';

/** Workbench family: sync kinds vs read-only compare kinds. */
export type DataSyncWorkbenchFamily = 'sync' | 'compare';

export type DataSyncTaskKindChoice = {
  kind: DataSyncTaskKind;
  compareMode?: Exclude<DataSyncCompareMode, 'both'>;
};

export const DATA_SYNC_FAMILY_KIND_CHOICES: Record<
  DataSyncWorkbenchFamily,
  readonly DataSyncTaskKindChoice[]
> = {
  sync: [
    { kind: 'backup' },
    { kind: 'reconcile' },
    { kind: 'querySink' },
    { kind: 'cdc' },
  ],
  compare: [
    { kind: 'compare', compareMode: 'schema' },
    { kind: 'compare', compareMode: 'data' },
  ],
};

import { isRelationalCdcSourceType } from './dataSyncCdcFixSnippets';

// Runtime target creation support: migration and reconcile always allow creating
// missing targets; generic CDC defaults to false while relational CDC sources
// (MySQL, PostgreSQL, SQL Server) allow auto-creating missing targets via
// taskCanCreateTargetForSource.
export const taskKindCanCreateTarget = (taskKind: DataSyncTaskKind): boolean =>
  taskKind === 'migration' || taskKind === 'reconcile';

export const taskCanCreateTargetForSource = (
  taskKind: DataSyncTaskKind,
  sourceType?: string,
): boolean => {
  if (taskKindCanCreateTarget(taskKind)) return true;
  if (taskKind === 'cdc' && isRelationalCdcSourceType(sourceType || '')) return true;
  return false;
};

export const dataSyncTaskBelongsToFamily = (
  task: { kind: DataSyncTaskKind },
  family: DataSyncWorkbenchFamily,
): boolean => (family === 'compare' ? task.kind === 'compare' : task.kind !== 'compare');

/** Content selected by a writable migration task. */
export type DataSyncContent = 'data' | 'schema' | 'both';
