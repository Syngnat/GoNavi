import { isTargetTableCreationAllowed } from './dataSyncTableCreation';
import {
  hasDataSyncProgrammableObjectsEnabled,
  type DataSyncProgrammableObjectOptions,
} from './data-sync/model';

export type SourceDatasetMode = 'table' | 'query';

type SyncContent = 'data' | 'schema' | 'both';
export type DataSyncTargetTableStrategy = 'existing_only' | 'auto_create_if_missing' | 'smart';

export const resolveDataSyncTargetTableStrategy = (
  strategy: DataSyncTargetTableStrategy,
  workflowType: 'sync' | 'migration',
  sourceDatasetMode: SourceDatasetMode,
  supportsAutoCreate: boolean,
  strategyExplicitlySelected = false,
  syncContent: SyncContent = 'data',
): DataSyncTargetTableStrategy => {
  const creationAllowed = isTargetTableCreationAllowed(workflowType, syncContent, sourceDatasetMode);
  // 数据同步入口在「仅同步数据」下不能建表：即使状态里残留了建表策略，也按已有目标表处理。
  if (workflowType === 'sync' && !creationAllowed) return 'existing_only';
  if (
    creationAllowed &&
    supportsAutoCreate &&
    strategy === 'existing_only' &&
    !strategyExplicitlySelected
  ) {
    return 'smart';
  }
  return strategy;
};

export type BuildDataSyncRequestParams = {
  sourceConfig: any;
  targetConfig: any;
  sourceDatabase?: string;
  targetDatabase?: string;
  targetSchema?: string;
  selectedTables: string[];
  sourceDatasetMode: SourceDatasetMode;
  sourceQuery: string;
  syncContent: SyncContent;
  syncMode: string;
  autoAddColumns: boolean;
  targetTableStrategy: DataSyncTargetTableStrategy;
  createIndexes: boolean;
  indexNamePrefix?: string;
  mongoCollectionName: string;
  programmableObjects?: DataSyncProgrammableObjectOptions;
  jobId?: string;
  tableOptions?: Record<string, any>;
};

export type BuildDataSyncAnalysisFingerprintParams = {
  sourceConnectionId?: string;
  targetConnectionId?: string;
  sourceDatabase?: string;
  targetDatabase?: string;
  targetSchema?: string;
  selectedTables: string[];
  sourceDatasetMode: SourceDatasetMode;
  sourceQuery: string;
  syncContent: SyncContent;
  syncMode: string;
  autoAddColumns: boolean;
  targetTableStrategy: DataSyncTargetTableStrategy;
  createIndexes: boolean;
  indexNamePrefix?: string;
  mongoCollectionName: string;
  programmableObjects?: DataSyncProgrammableObjectOptions;
};

type DataSyncAnalysisTable = {
  table?: unknown;
  canSync?: unknown;
  message?: unknown;
  inserts?: unknown;
  updates?: unknown;
  deletes?: unknown;
  schemaDiffCount?: unknown;
  targetTableExists?: unknown;
};

export type DataSyncTableOperationOptions = {
  insert: boolean;
  update: boolean;
  delete: boolean;
  selectedInsertPks?: string[];
  selectedUpdatePks?: string[];
  selectedDeletePks?: string[];
};

type ValidateDataSyncExecutionReadinessParams = {
  requiresAnalysis: boolean;
  syncContent: SyncContent;
  syncMode: string;
  currentFingerprint: string;
  analyzedFingerprint: string;
  selectedTables: string[];
  analyzedTables: DataSyncAnalysisTable[];
  tableOptions: Record<string, DataSyncTableOperationOptions>;
  programmableObjects?: DataSyncProgrammableObjectOptions;
};

export type DataSyncExecutionReadiness =
  | { ready: true }
  | {
      ready: false;
      reason:
        | 'analysis_required'
        | 'table_not_analyzed'
        | 'table_not_syncable'
        | 'insert_required'
        | 'full_overwrite_insert_required'
        | 'no_effective_operations';
      table?: string;
      message?: string;
    };

type ValidateDataSyncSelectionParams = {
  sourceDatasetMode: SourceDatasetMode;
  selectedTables: string[];
  sourceQuery: string;
  syncContent: SyncContent;
  programmableObjects?: DataSyncProgrammableObjectOptions;
};

export type DataSyncSelectionErrorKey =
  | 'data_sync.validation.source_query_required'
  | 'data_sync.validation.single_target_table_required'
  | 'data_sync.validation.query_mode_data_only'
  | 'data_sync.validation.select_at_least_one_table';

export const validateDataSyncSelection = ({
  sourceDatasetMode,
  selectedTables,
  sourceQuery,
  syncContent,
  programmableObjects,
}: ValidateDataSyncSelectionParams): DataSyncSelectionErrorKey | null => {
  if (sourceDatasetMode === 'query') {
    if (!String(sourceQuery || '').trim()) {
      return 'data_sync.validation.source_query_required';
    }
    if (selectedTables.length !== 1) {
      return 'data_sync.validation.single_target_table_required';
    }
    if (syncContent !== 'data') {
      return 'data_sync.validation.query_mode_data_only';
    }
    return null;
  }

  if (
    selectedTables.length === 0 &&
    !(syncContent !== 'data' && hasDataSyncProgrammableObjectsEnabled(programmableObjects))
  ) {
    return 'data_sync.validation.select_at_least_one_table';
  }
  return null;
};

export const buildDataSyncRequest = ({
  sourceConfig,
  targetConfig,
  sourceDatabase,
  targetDatabase,
  targetSchema,
  selectedTables,
  sourceDatasetMode,
  sourceQuery,
  syncContent,
  syncMode,
  autoAddColumns,
  targetTableStrategy,
  createIndexes,
  indexNamePrefix,
  mongoCollectionName,
  programmableObjects,
  jobId,
  tableOptions,
}: BuildDataSyncRequestParams) => {
  const isQueryMode = sourceDatasetMode === 'query';
  const includeProgrammable =
    !isQueryMode &&
    syncContent !== 'data' &&
    hasDataSyncProgrammableObjectsEnabled(programmableObjects);

  return {
    sourceConfig,
    targetConfig,
    sourceDatabase: String(sourceDatabase || '').trim(),
    targetDatabase: String(targetDatabase || '').trim(),
    targetSchema: String(targetSchema || '').trim(),
    tables: selectedTables,
    sourceQuery: isQueryMode ? String(sourceQuery || '').trim() : undefined,
    content: isQueryMode ? 'data' : syncContent,
    mode: syncMode,
    autoAddColumns: isQueryMode ? false : autoAddColumns,
    targetTableStrategy: isQueryMode ? 'existing_only' : targetTableStrategy,
    createIndexes: isQueryMode ? false : createIndexes,
    // 索引名前缀仅对自动建表生效；查询模式不建索引，无需透传。
    ...(isQueryMode || !String(indexNamePrefix || '').trim()
      ? {}
      : { indexNamePrefix: String(indexNamePrefix).trim() }),
    mongoCollectionName: String(mongoCollectionName || '').trim(),
    ...(includeProgrammable ? { programmableObjects } : {}),
    ...(jobId ? { jobId } : {}),
    ...(tableOptions ? { tableOptions } : {}),
  };
};

const normalizedText = (value: unknown): string => String(value ?? '').trim();

const normalizedCount = (value: unknown): number => {
  const count = Number(value);
  return Number.isFinite(count) && count > 0 ? Math.trunc(count) : 0;
};

const normalizedSyncMode = (value: unknown): 'insert_update' | 'insert_only' | 'full_overwrite' => {
  const mode = normalizedText(value).toLowerCase();
  if (mode === 'insert_only' || mode === 'full_overwrite') {
    return mode;
  }
  return 'insert_update';
};

export const buildInitialDataSyncTableOptions = (
  analysis: DataSyncAnalysisTable,
  syncMode: string,
): DataSyncTableOperationOptions => {
  const canSync = analysis.canSync === true;
  const mode = normalizedSyncMode(syncMode);
  const insert = canSync && (
    mode === 'insert_only'
    || mode === 'full_overwrite'
    || analysis.targetTableExists === false
    || normalizedCount(analysis.inserts) > 0
  );
  const update = canSync
    && mode === 'insert_update'
    && normalizedCount(analysis.updates) > 0;

  return {
    insert,
    update,
    delete: false,
    selectedInsertPks: [],
    selectedUpdatePks: [],
    selectedDeletePks: [],
  };
};

export const buildDataSyncAnalysisFingerprint = ({
  sourceConnectionId,
  targetConnectionId,
  sourceDatabase,
  targetDatabase,
  targetSchema,
  selectedTables,
  sourceDatasetMode,
  sourceQuery,
  syncContent,
  syncMode,
  autoAddColumns,
  targetTableStrategy,
  createIndexes,
  mongoCollectionName,
  programmableObjects,
}: BuildDataSyncAnalysisFingerprintParams): string => JSON.stringify([
  'v1',
  normalizedText(sourceConnectionId),
  normalizedText(targetConnectionId),
  normalizedText(sourceDatabase),
  normalizedText(targetDatabase),
  normalizedText(targetSchema),
  selectedTables.map(normalizedText).filter(Boolean).sort(),
  sourceDatasetMode,
  sourceDatasetMode === 'query' ? normalizedText(sourceQuery) : '',
  syncContent,
  normalizedText(syncMode),
  autoAddColumns,
  targetTableStrategy,
  createIndexes,
  normalizedText(mongoCollectionName),
  hasDataSyncProgrammableObjectsEnabled(programmableObjects)
    ? {
        v: Boolean(programmableObjects?.includeViews),
        f: Boolean(programmableObjects?.includeFunctions),
        p: Boolean(programmableObjects?.includeProcedures),
        t: Boolean(programmableObjects?.includeTriggers),
        c: programmableObjects?.conflictPolicy || 'replace',
        d: programmableObjects?.stripDefiner !== false,
      }
    : null,
]);

export const validateDataSyncExecutionReadiness = ({
  requiresAnalysis,
  syncContent,
  syncMode,
  currentFingerprint,
  analyzedFingerprint,
  selectedTables,
  analyzedTables,
  tableOptions,
  programmableObjects,
}: ValidateDataSyncExecutionReadinessParams): DataSyncExecutionReadiness => {
  if (!requiresAnalysis) {
    return { ready: true };
  }
  if (!analyzedFingerprint || analyzedFingerprint !== currentFingerprint) {
    return { ready: false, reason: 'analysis_required' };
  }

  const analyzedByTable = new Map(
    analyzedTables
      .map((table) => [normalizedText(table.table), table] as const)
      .filter(([table]) => table !== ''),
  );
  const mode = normalizedSyncMode(syncMode);
  let hasEffectiveWork =
    syncContent !== 'data' && hasDataSyncProgrammableObjectsEnabled(programmableObjects);
  for (const table of selectedTables.map(normalizedText).filter(Boolean)) {
    const analysis = analyzedByTable.get(table);
    if (!analysis) {
      return { ready: false, reason: 'table_not_analyzed', table };
    }
    if (analysis.canSync !== true) {
      return {
        ready: false,
        reason: 'table_not_syncable',
        table,
        message: normalizedText(analysis.message),
      };
    }

    const options = tableOptions[table];
    if (mode === 'full_overwrite' && options?.insert !== true) {
      return {
        ready: false,
        reason: 'full_overwrite_insert_required',
        table,
      };
    }
    if (mode === 'insert_only' && options?.insert !== true) {
      return {
        ready: false,
        reason: 'insert_required',
        table,
      };
    }

    const schemaChangesAllowed = syncContent !== 'data';
    const targetNeedsCreation = schemaChangesAllowed
      && analysis.targetTableExists === false;
    const hasSchemaWork = schemaChangesAllowed
      && normalizedCount(analysis.schemaDiffCount) > 0;
    let hasDataWork = false;
    if (mode === 'full_overwrite') {
      // 全量覆盖即使源表为空，也需要清空已有目标表。
      hasDataWork = options?.insert === true;
    } else if (mode === 'insert_only') {
      hasDataWork = options?.insert === true
        && normalizedCount(analysis.inserts) > 0;
    } else {
      hasDataWork = (
        options?.insert === true
        && normalizedCount(analysis.inserts) > 0
      ) || (
        options?.update === true
        && normalizedCount(analysis.updates) > 0
      ) || (
        options?.delete === true
        && normalizedCount(analysis.deletes) > 0
      );
    }
    hasEffectiveWork = hasEffectiveWork
      || targetNeedsCreation
      || hasSchemaWork
      || hasDataWork;
  }
  if (!hasEffectiveWork) {
    return { ready: false, reason: 'no_effective_operations' };
  }
  return { ready: true };
};
