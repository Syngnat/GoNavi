export const DATA_SYNC_TASK_SCHEMA_VERSION = 1 as const;

import { taskKindCanCreateTarget, type DataSyncTaskKind, type DataSyncTaskLifecycle, type DataSyncTaskStage, type DataSyncCompareMode, type DataSyncContent } from './modelTaskKinds';
export * from './modelTaskKinds';
export type DataSyncEndpointRef = {
  connectionId: string;
  connectionName: string;
  type: string;
  database: string;
  schema: string;
};

/**
 * Credential-free connection data that is safe to expose to the workbench.
 * Concrete gateways must never add usernames, passwords, DSNs, or SSH secrets.
 */
export type DataSyncSavedConnectionView = {
  id: string;
  name: string;
  type: string;
  readable: boolean;
  writable: boolean;
};

/**
 * Credential-free projection of the sidebar host tree. Connection details are
 * resolved from DataSyncSavedConnectionView so no saved config reaches the
 * workbench through this layout metadata.
 */
export type DataSyncConnectionTreeItem =
  | {
      kind: 'group';
      id: string;
      name: string;
      children: DataSyncConnectionTreeItem[];
    }
  | {
      kind: 'connection';
      connectionId: string;
    };

export type DataSyncDatabaseMetadata = {
  name: string;
};

export type DataSyncObjectMetadata = {
  name: string;
  kind: 'table' | 'view' | 'collection';
  rowCount?: number;
  dataBytes?: number;
  indexBytes?: number;
};

export type DataSyncFieldMetadata = {
  name: string;
  type: string;
  nullable: boolean;
  ordinal: number;
  key: boolean;
};

export type DataSyncFieldMapping = {
  id: string;
  sourceField: string;
  targetField: string;
  sourceType: string;
  targetType: string;
  transform: string;
  transformArgument?: string;
  nullable: boolean;
};

export type DataSyncTableMapping = {
  id: string;
  enabled: boolean;
  sourceObject: string;
  targetObject: string;
  targetMode: 'create_or_reuse' | 'existing_only';
  /** True when the user explicitly required an existing target table. */
  targetModeExplicit?: boolean;
  keyColumns: string[];
  watermark?: {
    column: string;
    tieBreaker: string;
  };
  fields: DataSyncFieldMapping[];
};

export type DataSyncDeliveryPolicy = {
  writeMode: 'none' | 'append' | 'upsert' | 'overwrite';
  errorPolicy: 'stop' | 'skip' | 'quarantine';
  batchSize: number;
  commitEvery: number;
  retryLimit: number;
  retryBackoffMs: number;
  propagateDeletes: boolean; dropTargetBeforeSync?: boolean;
  autoAddColumns: boolean;
  createIndexes: boolean;
  captureErrorPayload: boolean;
};

export type DataSyncTriggerPolicy =
  | { mode: 'manual' }
  | { mode: 'once'; runAt: string; timezone: string }
  | { mode: 'interval'; intervalSeconds: number; timezone: string }
  | {
      mode: 'cron';
      expression: string;
      timezone: string;
      overlap: 'skip' | 'queue';
    }
  | { mode: 'continuous' };

export type DataSyncIncrementalPolicy =
  | { mode: 'snapshot' }
  | {
      mode: 'watermark';
      column: string;
      tieBreaker: string;
      overlapWindowMs: number;
    }
  | {
      mode: 'cdc';
      initialSnapshot: boolean;
      startPosition: 'latest' | 'earliest' | 'checkpoint';
      adapter: string;
      slotName: string;
      publicationName: string;
    };

export type DataSyncTaskDefinition = {
  schemaVersion: typeof DATA_SYNC_TASK_SCHEMA_VERSION;
  id: string;
  /** Server-owned optimistic-lock value from the last successful save. */
  revision: number;
  /** Local-only edit counter used to invalidate preflight evidence. */
  editEpoch: number;
  name: string;
  kind: DataSyncTaskKind;
  lifecycle: DataSyncTaskLifecycle;
  compareMode?: DataSyncCompareMode;
  content?: DataSyncContent;
  backup?: { directory: string; content: DataSyncContent };
  sourceMode: 'tables' | 'query';
  sourceQuery: string;
  source: DataSyncEndpointRef;
  target: DataSyncEndpointRef;
  mappings: DataSyncTableMapping[];
  delivery: DataSyncDeliveryPolicy;
  trigger: DataSyncTriggerPolicy;
  incremental: DataSyncIncrementalPolicy;
  concurrencyPolicy: 'forbid' | 'queue';
  resumePolicy: 'never' | 'manual' | 'auto';
  createdAt: string;
  updatedAt: string;
};

export type DataSyncValidationSeverity = 'blocker' | 'warning' | 'info';

export type DataSyncValidationCode =
  | 'backup_directory_required'
  | 'definition_invalid'
  | 'definition_hash_failed'
  | 'task_name_required'
  | 'source_connection_required'
  | 'target_connection_required'
  | 'source_connection_failed'
  | 'target_connection_failed'
  | 'source_connect_failed'
  | 'source_ping_failed'
  | 'target_connect_failed'
  | 'target_ping_failed'
  | 'same_endpoint'
  | 'same_object'
  | 'route_unsupported'
  | 'source_query_required'
  | 'source_query_not_read_only'
  | 'mapping_required'
  | 'source_object_required'
  | 'target_object_required'
  | 'duplicate_source_object'
  | 'duplicate_target_object'
  | 'mapping_compile_failed'
  | 'source_columns_failed'
  | 'target_columns_failed'
  | 'source_column_missing'
  | 'target_column_missing'
  | 'key_column_missing'
  | 'watermark_column_missing'
  | 'target_table_check_failed'
  | 'target_table_missing'
  | 'target_table_will_be_created' | 'target_table_will_be_dropped_and_recreated' | 'drop_target_before_sync_unsupported'
  | 'target_columns_missing_for_sync'
  | 'target_columns_will_be_added'
  | 'key_columns_required'
  | 'source_primary_key_required'
  | 'existing_target_no_key_append'
  | 'structure_migration_primary_key_required'
  | 'mapping_key_unmapped'
  | 'mapping_key_target_missing'
  | 'batch_size_invalid'
  | 'commit_every_invalid'
  | 'write_mode_required'
  | 'target_protection_blocked'
  | 'row_error_isolation_unsupported'
  | 'append_retry_unsupported'
  | 'append_retry_unsafe'
  | 'append_resume_unsafe'
  | 'full_overwrite_non_atomic'
  | 'watermark_append_unsupported'
  | 'watermark_tie_breaker_required'
  | 'watermark_initial_value_unsupported'
  | 'watermark_runtime_unsupported'
  | 'watermark_overwrite_unsupported'
  | 'watermark_delete_unsupported'
  | 'query_sink_single_mapping_required'
  | 'query_key_required'
  | 'query_key_unmapped'
  | 'query_key_target_missing'
  | 'query_key_target_non_unique'
  | 'query_target_pk_mismatch'
  | 'schema_unsupported_difference'
  | 'query_schema_probe_failed'
  | 'query_source_column_missing'
  | 'watermark_column_required'
  | 'cron_expression_required'
  | 'cron_expression_field_count'
  | 'cron_expression_invalid'
  | 'timezone_required'
  | 'interval_invalid'
  | 'cdc_incremental_required'
  | 'cdc_trigger_required'
  | 'cdc_adapter_unavailable'
  | 'cdc_initial_snapshot_unsupported'
  | 'cdc_initial_snapshot_handoff_unsupported'
  | 'cdc_earliest_unsupported'
  | 'cdc_probe_failed'
  | 'cdc_adapter_not_ready'
  | 'cdc_existing_target_required'
  | 'cdc_upsert_required'
  | 'cdc_target_non_atomic'
  | 'cdc_authoritative_columns_required'
  | 'cdc_checkpoint_unavailable'
  | 'cdc_checkpoint_required'
  | 'cdc_checkpoint_incompatible'
  | 'compare_route_unsupported'
  | 'index_inspection_failed'
  | 'unmigrated_index'
  | 'capability_unverified';

export type DataSyncIndexColumn = {
  name: string;
  prefixLength?: number;
};

export type DataSyncUnmigratedIndex = {
  name: string;
  columns: DataSyncIndexColumn[];
  unique: boolean;
  indexType: string;
  reasonCode?: string;
  reason: string;
  remediationStatements?: string[];
};

export type DataSyncValidationIssue = {
  id: string;
  severity: DataSyncValidationSeverity;
  code: DataSyncValidationCode;
  stage: DataSyncTaskStage;
  mappingId?: string;
  message?: string;
  detail?: {
    unmigratedIndex?: DataSyncUnmigratedIndex;
    preflightProgress?: DataSyncPreflightProgress;
  };
};

/**
 * 预检被中止时的映射校验进度。后端在超时问题里回传，用于说明「已检查几张、
 * 卡在哪一张」；mappingKey 与前端 mappingKeyFor 算出的是同一个值。
 */
export type DataSyncPreflightProgress = {
  checked: number;
  total: number;
  mappingKey?: string;
  mappingLabel?: string;
};

export type DataSyncPreflightStatus =
  | 'stale'
  | 'running'
  | 'blocked'
  | 'warning'
  | 'passed';

export type DataSyncPreflightSnapshot = {
  taskId: string;
  taskRevision: number;
  /** Local edit counter captured when this preflight was requested. */
  taskEditEpoch: number;
  status: Exclude<DataSyncPreflightStatus, 'stale' | 'running'>;
  issues: DataSyncValidationIssue[];
  /** Backend-owned hash of the exact definition that was checked. */
  definitionHash: string;
  /** Production writes remain disabled until an explicit approval grants a token. */
  approvalRequired: boolean;
  /** True only when the exact enriched definition already carries a valid approval. */
  approvalSatisfied: boolean;
  checkedAt: string;
};

export type DataSyncApprovalChallenge = {
  definitionHash: string;
  notBefore: string;
  expiresAt: string;
};

export type DataSyncApprovalGrant = {
  definitionHash: string;
  expiresAt: string;
};

export type DataSyncRouteCapability = {
  level: 'full' | 'partial' | 'unsupported' | 'unknown';
  canExecute: boolean;
  supportsAutoCreate: boolean;
  supportsAutoAddColumns?: boolean;
  requiresExistingTarget?: boolean;
  supportsMutations?: boolean;
  supportsCdc: boolean;
  /** Set after probing the selected CDC adapter against the current source. */
  cdcProbeReady?: boolean;
  /** Safe-to-display readiness explanation returned by the CDC adapter. */
  cdcProbeReason?: string;
  /** Adapter resolved by the backend from the source type. */
  cdcAdapter?: string;
};

export type DataSyncRunStatus =
  | 'queued'
  | 'running'
  | 'cancelling'
  | 'preflighting'
  | 'snapshotting'
  | 'catching_up'
  | 'streaming'
  | 'paused'
  | 'succeeded'
  | 'partial'
  | 'failed'
  | 'canceled'
  | 'cancelled'
  | 'interrupted';

export type DataSyncRunRecord = {
  id: string;
  taskId: string;
  taskName: string;
  /** Compare mode captured from the run's definition snapshot (compare tasks only). */
  compareMode?: DataSyncCompareMode;
  status: DataSyncRunStatus;
  trigger: 'manual' | 'schedule' | 'resume' | 'retry' | 'once' | 'cron' | 'continuous';
  attempt: number;
  resumable: boolean;
  message: string;
  startedAt: string;
  finishedAt: string;
  rowsRead: number;
  rowsWritten: number;
  rowsFailed: number;
  throughput: number;
  checkpoint: string;
  rollbackReady?: boolean;
};

export type DataSyncRunCursor = {
  createdAt: number;
  id: string;
};

export const DATA_SYNC_RUN_PAGE_SIZES = [10, 50, 100] as const;

export type DataSyncRunPageSize = (typeof DATA_SYNC_RUN_PAGE_SIZES)[number];

export type DataSyncRunPage = {
  runs: DataSyncRunRecord[];
  nextCursor: DataSyncRunCursor | null;
  total: number;
};

export type DataSyncRunEvent = {
  runId: string;
  sequence: number;
  type:
    | 'queued'
    | 'started'
    | 'progress'
    | 'checkpoint'
    | 'error_row'
    | 'log'
    | 'cancelling'
    | 'canceled'
    | 'succeeded'
    | 'partial'
    | 'failed'
    | 'interrupted';
  message: string;
  table?: string;
  stage?: string;
  payload?: unknown;
  createdAt: string;
};

/**
 * Structured column definition carried alongside a column diff.
 *
 * The text payload (source/target) drops DEFAULT and COMMENT, so repairing a
 * column from that text alone would lose them. Never re-parse the text.
 */
export type DataSyncColumnDefinitionView = {
  name: string;
  type: string;
  nullable: boolean;
  hasDefault: boolean;
  default?: string;
  extra?: string;
  comment?: string;
};

/** One column-level structural difference reported by the compare backend. */
export type DataSyncColumnStructureDiff = {
  column: string;
  kind:
    | 'missing_in_target'
    | 'extra_in_target'
    | 'type'
    | 'nullable'
    | 'renamed'
    | 'capacity_degraded';
  source?: string;
  target?: string;
  sourceDefinition?: DataSyncColumnDefinitionView;
  targetDefinition?: DataSyncColumnDefinitionView;
};

/**
 * One index-level structural difference. Absent when either endpoint's index
 * metadata could not be read — "read failed" and "no indexes" are
 * indistinguishable, and reporting every source index as missing would be
 * worse than reporting nothing.
 */
export type DataSyncIndexStructureDiff = {
  name: string;
  kind: 'missing_in_target' | 'extra_in_target' | 'changed' | 'renamed';
  source?: string;
  target?: string;
  columns?: string[];
  unique?: boolean;
  indexType?: string;
};

/** One column attribute difference that cannot block a sync (default/comment). */
export type DataSyncColumnAttributeDiff = {
  column: string;
  kind: 'default' | 'comment';
  source?: string;
  target?: string;
};

/** Per-dimension diff counts the compare dashboard renders directly. */
export type DataSyncCompareDiffStats = {
  columns: {
    missingInTarget: number;
    extraInTarget: number;
    typeChanged: number;
    nullableChanged: number;
    renamed: number;
    capacityDegraded: number;
  };
  indexes: {
    missingInTarget: number;
    extraInTarget: number;
    changed: number;
    renamed: number;
  };
  /** Set when the whole target table is missing, so rows read as one diff. */
  targetTableMissing?: boolean;
};

/** One table's row in a read-only compare result (data or schema). */
export type DataSyncTableDiffSummary = {
  table: string;
  sourceObject?: string;
  targetObject?: string;
  pkColumn?: string;
  canSync: boolean;
  inserts: number;
  updates: number;
  deletes: number;
  same: number;
  schemaDiffCount?: number;
  missingColumns?: string[];
  /**
   * Every column-level structural difference, both directions, including
   * type/nullability drift. Populated whenever the target table exists.
   */
  columnDiffs?: DataSyncColumnStructureDiff[];
  /** Index-level differences; empty whenever index metadata could not be read. */
  indexDiffs?: DataSyncIndexStructureDiff[];
  /** Default/comment drift; shown in its own appendix table. */
  attributeDiffs?: DataSyncColumnAttributeDiff[];
  /** Pre-aggregated counts for the compare dashboard. */
  diffStats?: DataSyncCompareDiffStats;
  /** True when the backend compared schema (schema/both content), not just data. */
  hasSchema?: boolean;
  message?: string;
  targetTableExists?: boolean;
  plannedAction?: string;
  warnings?: string[];
};

/** Decoded read-only compare payload emitted by the backend Analyze path. */
export type DataSyncCompareResult = {
  success: boolean;
  message: string;
  /**
   * The content mode the backend used. Narrowed at decode time, so an
   * unrecognized backend value arrives as undefined rather than a mode that
   * matches neither data nor schema.
   */
  content?: DataSyncCompareMode;
  tables: DataSyncTableDiffSummary[];
};

export type DataSyncErrorRow = {
  id: string;
  runId: string;
  taskId: string;
  mappingId: string;
  sourceObject: string;
  reason: string;
  payloadPreview: string;
  retryable: boolean;
  status: 'pending' | 'resolved' | 'discarded' | 'unknown';
  operation: string;
};

// Schedule rows live in modelSchedule.ts; re-exported here so gateway and
// workbench modules keep a single type source.
export type {
  DataSyncScheduleRunSummary,
  DataSyncScheduleSummary,
} from './modelSchedule';

export type DataSyncCdcSourceStatus = {
  taskId: string;
  connectionId: string;
  connectionName: string;
  type: string;
  adapter: string;
  status: 'ready' | 'probing' | 'lagging' | 'offline' | 'unsupported' | 'unknown';
  lagMs: number | null;
  checkpoint: string;
  reason: string;
};

export type DataSyncCheckpointSummary = {
  taskId: string;
  runId: string;
  kind: string;
  phase: string;
  cursorPreview: string;
  updatedAt: string;
};

type CreateDataSyncTaskInput = {
  id: string;
  kind: DataSyncTaskKind;
  name?: string;
  now?: string;
  compareMode?: DataSyncCompareMode;
  content?: DataSyncContent;
  sourceConnectionId?: string;
};

const emptyEndpoint = (connectionId = ''): DataSyncEndpointRef => ({
  connectionId,
  connectionName: '',
  type: '',
  database: '',
  schema: '',
});

export const createDataSyncTableMapping = (
  id: string,
  sourceObject = '',
  targetObject = '',
): DataSyncTableMapping => ({
  id,
  enabled: true,
  sourceObject,
  targetObject,
  targetMode: 'existing_only',
  keyColumns: [],
  fields: [],
});

/**
 * 选表时的建表许可。能力快照未就绪（加载中或解析失败）时必须返回 undefined，
 * 回落到任务类型的默认许可；后端预检会用真实连接重新判定，不会放走不支持的组合。
 */
export const migrationAllowTargetCreate = (
  taskKind: DataSyncTaskKind,
  capability: DataSyncRouteCapability,
): boolean | undefined => {
  if (!taskKindCanCreateTarget(taskKind)) return false;
  if (capability.level === 'unknown') return undefined;
  return (
    capability.canExecute &&
    capability.supportsAutoCreate &&
    capability.requiresExistingTarget !== true
  );
};

/**
 * 按能力快照自修复迁移映射的 targetMode。目标表元数据就绪且确认缺失时，
 * 支持自动建表的迁移映射升为 create_or_reuse；能力不支持时收回该模式。
 */
export const repairMigrationTargetModes = (
  mappings: DataSyncTableMapping[],
  taskKind: DataSyncTaskKind,
  capability: DataSyncRouteCapability,
  targetObjects: DataSyncObjectMetadata[],
  targetObjectsReady: boolean,
  userSelectedTargetModeIds: ReadonlySet<string> = new Set(),
): DataSyncTableMapping[] => {
  // 数据同步的建表模式由用户决定，只修复旧版迁移任务。
  if (taskKind !== 'migration' || capability.level === 'unknown') {
    return mappings;
  }
  const supportsAutoCreate =
    capability.canExecute &&
    capability.supportsAutoCreate &&
    capability.requiresExistingTarget !== true;
  const existingTargetNames = new Set<string>();
  const targetBaseNameCounts = new Map<string, number>();
  const unqualifiedTargetBaseNameCounts = new Map<string, number>();
  targetObjects
    .filter((object) => object.kind !== 'view')
    .forEach((object) => {
      const fullName = normalizeMetadataName(object.name);
      const baseName = normalizeMetadataName(metadataObjectBaseName(object.name));
      if (fullName) existingTargetNames.add(fullName);
      if (baseName) {
        targetBaseNameCounts.set(
          baseName,
          (targetBaseNameCounts.get(baseName) || 0) + 1,
        );
        if (!object.name.trim().includes('.')) {
          unqualifiedTargetBaseNameCounts.set(
            baseName,
            (unqualifiedTargetBaseNameCounts.get(baseName) || 0) + 1,
          );
        }
      }
    });
  let changed = false;
  const next = mappings.map((mapping) => {
    if (mapping.targetMode === 'create_or_reuse' && !supportsAutoCreate) {
      changed = true;
      return {
        ...mapping,
        targetMode: 'existing_only' as const,
        targetModeExplicit: undefined,
      };
    }
    if (
      mapping.targetMode === 'existing_only' &&
      supportsAutoCreate &&
      mapping.targetModeExplicit !== true &&
      !userSelectedTargetModeIds.has(mapping.id) &&
      mapping.targetObject.trim() !== '' &&
      targetObjectsReady &&
      !existingTargetNames.has(normalizeMetadataName(mapping.targetObject)) &&
      (() => {
        const baseName = normalizeMetadataName(
          metadataObjectBaseName(mapping.targetObject),
        );
        const mappingIsQualified = mapping.targetObject.includes('.');
        const matchingCount = mappingIsQualified
          ? unqualifiedTargetBaseNameCounts.get(baseName) || 0
          : targetBaseNameCounts.get(baseName) || 0;
        return Boolean(baseName) && matchingCount === 0;
      })()
    ) {
      changed = true;
      return { ...mapping, targetMode: 'create_or_reuse' as const };
    }
    return mapping;
  });
  return changed ? next : mappings;
};

/** Clears target-mode choices that belonged to a previous endpoint route. */
export const clearDataSyncTargetModeExplicitMarks = (
  mappings: DataSyncTableMapping[],
): DataSyncTableMapping[] => {
  let changed = false;
  const next = mappings.map((mapping) => {
    if (mapping.targetModeExplicit !== true) return mapping;
    changed = true;
    return { ...mapping, targetModeExplicit: undefined };
  });
  return changed ? next : mappings;
};

const normalizeMetadataName = (value: string): string =>
  value.trim().toLowerCase();

export const metadataObjectBaseName = (value: string): string => {
  const parts = value.trim().split('.');
  return (parts[parts.length - 1] || '')
    .trim()
    .replace(/^[`"\[]/, '')
    .replace(/[`"\]]$/, '');
};

const pristineDataSyncMapping = (mapping: DataSyncTableMapping): boolean =>
  !mapping.sourceObject.trim() &&
  !mapping.targetObject.trim() &&
  mapping.keyColumns.length === 0 &&
  mapping.fields.length === 0;

type BuildDataSyncMappingsInput = {
  taskId: string;
  taskKind: DataSyncTaskKind;
  sourceNames: string[];
  targetObjects: DataSyncObjectMetadata[];
  existingMappings: DataSyncTableMapping[];
  keyColumnsBySource?: Record<string, string[]>;
  allowTargetCreate?: boolean;
};

/**
 * Turns a user's object selection into safe, editable mappings. Existing work is
 * retained, duplicate sources are ignored, and only one unconfigured starter row
 * is replaced. Missing targets are auto-created only for one-time migrations.
 */
export const buildDataSyncMappingsFromSelection = ({
  taskId,
  taskKind,
  sourceNames,
  targetObjects,
  existingMappings,
  keyColumnsBySource = {},
  allowTargetCreate,
}: BuildDataSyncMappingsInput): DataSyncTableMapping[] => {
  const retained = existingMappings.filter((mapping) => !pristineDataSyncMapping(mapping));
  const seenSources = new Set(
    retained
      .map((mapping) => normalizeMetadataName(mapping.sourceObject))
      .filter(Boolean),
  );
  const usedMappingIds = new Set(retained.map((mapping) => mapping.id));
  const targetCandidates = targetObjects.filter((object) => object.kind !== 'view');

  const matchTarget = (sourceName: string): string => {
    const sourceFull = normalizeMetadataName(sourceName);
    const sourceBase = normalizeMetadataName(metadataObjectBaseName(sourceName));
    const exact = targetCandidates.find(
      (candidate) => normalizeMetadataName(candidate.name) === sourceFull,
    );
    if (exact) return exact.name;
    const baseMatches = targetCandidates.filter(
      (candidate) =>
        normalizeMetadataName(metadataObjectBaseName(candidate.name)) === sourceBase,
    );
    return baseMatches.length === 1 ? baseMatches[0].name : '';
  };

  const additions = sourceNames.flatMap((rawName, selectionIndex) => {
    const sourceObject = rawName.trim();
    const sourceKey = normalizeMetadataName(sourceObject);
    if (!sourceKey || seenSources.has(sourceKey)) return [];
    seenSources.add(sourceKey);

    const matchedTarget = matchTarget(sourceObject);
    const canCreateTarget =
      (allowTargetCreate ?? taskKindCanCreateTarget(taskKind)) && !matchedTarget;
    const idStem = sourceKey.replace(/[^a-z0-9_-]+/g, '-').replace(/^-|-$/g, '');
    let mappingId = `${taskId}:mapping:${idStem || selectionIndex + 1}`;
    let suffix = 2;
    while (usedMappingIds.has(mappingId)) {
      mappingId = `${taskId}:mapping:${idStem || selectionIndex + 1}:${suffix}`;
      suffix += 1;
    }
    usedMappingIds.add(mappingId);
    const mapping = createDataSyncTableMapping(
      mappingId,
      sourceObject,
      matchedTarget || (canCreateTarget ? metadataObjectBaseName(sourceObject) : ''),
    );
    mapping.targetMode = canCreateTarget ? 'create_or_reuse' : 'existing_only';
    mapping.keyColumns = [
      ...(keyColumnsBySource[sourceKey] ||
        keyColumnsBySource[normalizeMetadataName(metadataObjectBaseName(sourceObject))] ||
        []),
    ];
    return [mapping];
  });

  return [...retained, ...additions];
};

/**
 * Produces a deterministic, editable mapping for fields that share a name.
 * Existing transforms are retained so refreshing metadata never discards work.
 */
export const autoMatchDataSyncFields = (
  mappingId: string,
  sourceFields: DataSyncFieldMetadata[],
  targetFields: DataSyncFieldMetadata[],
  existing: DataSyncFieldMapping[] = [],
): DataSyncFieldMapping[] => {
  const targetByName = new Map(
    targetFields.map((field) => [normalizeMetadataName(field.name), field] as const),
  );
  const existingByPair = new Map<string, DataSyncFieldMapping>(
    existing.map((field) => [
      `${normalizeMetadataName(field.sourceField)}\u0000${normalizeMetadataName(
        field.targetField,
      )}`,
      field,
    ] as const),
  );

  return sourceFields.flatMap((sourceField, index) => {
    const targetField = targetByName.get(normalizeMetadataName(sourceField.name));
    if (!targetField) return [];
    const pairKey = `${normalizeMetadataName(sourceField.name)}\u0000${normalizeMetadataName(
      targetField.name,
    )}`;
    const previous = existingByPair.get(pairKey);
    return [
      {
        id: previous?.id || `${mappingId}:field:${index + 1}`,
        sourceField: sourceField.name,
        targetField: targetField.name,
        sourceType: sourceField.type,
        targetType: targetField.type,
        transform: previous?.transform || '',
        transformArgument: previous?.transformArgument || '',
        nullable: targetField.nullable,
      },
    ];
  });
};

const defaultWriteMode = (
  kind: DataSyncTaskKind,
): DataSyncDeliveryPolicy['writeMode'] => {
  if (kind === 'compare' || kind === 'backup') return 'none';
  if (kind === 'querySink') return 'append';
  return 'upsert';
};

export const createDataSyncTaskDraft = ({
  id,
  kind,
  name = '',
  now = new Date().toISOString(),
  compareMode,
  content,
  sourceConnectionId = '',
}: CreateDataSyncTaskInput): DataSyncTaskDefinition => ({
  schemaVersion: DATA_SYNC_TASK_SCHEMA_VERSION,
  id,
  revision: 1,
  editEpoch: 0,
  name,
  kind,
  lifecycle: 'draft',
  compareMode: kind === 'compare' ? compareMode || 'data' : undefined,
  content: kind === 'migration' ? content || 'both' : undefined,
  backup: kind === 'backup' ? { directory: '', content: 'both' } : undefined,
  sourceMode: kind === 'querySink' ? 'query' : 'tables',
  sourceQuery: '',
  source: emptyEndpoint(sourceConnectionId),
  target: emptyEndpoint(),
  mappings:
    kind === 'querySink'
      ? [createDataSyncTableMapping(`${id}:mapping:1`)]
      : [],
  delivery: {
    writeMode: defaultWriteMode(kind),
    errorPolicy: 'stop',
    batchSize: 1_000,
    commitEvery: 1_000,
    retryLimit: kind === 'querySink' ? 0 : 3,
    retryBackoffMs: 500,
    propagateDeletes: false, dropTargetBeforeSync: false,
    // 迁移任务默认开启自动补字段（与一次性迁移弹窗一致），目标表缺列时
    // 才能补齐并回填；不支持的库对由交付阶段根据能力探测自动关闭。
    autoAddColumns: kind === 'migration',
    createIndexes: kind === 'migration',
    captureErrorPayload: false,
  },
  trigger: kind === 'cdc' ? { mode: 'continuous' } : { mode: 'manual' },
  incremental:
    kind === 'cdc'
      ? {
          mode: 'cdc',
          initialSnapshot: false,
          startPosition: 'latest',
          adapter: '',
          slotName: '',
          publicationName: '',
        }
      : { mode: 'snapshot' },
  concurrencyPolicy: 'forbid',
  // Append cannot replay partially committed batches. Query sinks start in
  // append mode, so their only safe default is no recovery.
  resumePolicy: kind === 'querySink' ? 'never' : 'manual',
  createdAt: now,
  updatedAt: now,
});

export const reviseDataSyncTask = (
  task: DataSyncTaskDefinition,
  patch: Partial<
    Omit<
      DataSyncTaskDefinition,
      'id' | 'schemaVersion' | 'revision' | 'editEpoch' | 'createdAt'
    >
  >,
  now = new Date().toISOString(),
): DataSyncTaskDefinition => ({
  ...task,
  ...patch,
  editEpoch: task.editEpoch + 1,
  updatedAt: now,
});

// Task validation lives in dataSyncTaskValidation.ts; re-exported here so
// gateway, editor, and preflight modules keep a single import source.
export {
  canUseDataSyncRowErrorIsolation,
  validateDataSyncTask,
} from './dataSyncTaskValidation';

export const resolveDataSyncPreflightStatus = (
  issues: DataSyncValidationIssue[],
): DataSyncPreflightSnapshot['status'] => {
  if (issues.some((item) => item.severity === 'blocker')) return 'blocked';
  if (issues.some((item) => item.severity === 'warning')) return 'warning';
  return 'passed';
};

export const isDataSyncPreflightCurrent = (
  task: DataSyncTaskDefinition,
  preflight: DataSyncPreflightSnapshot | null,
): boolean =>
  Boolean(
    preflight &&
      preflight.taskId === task.id &&
      preflight.taskRevision === task.revision &&
      preflight.taskEditEpoch === task.editEpoch,
  );

export const canStartDataSyncTask = (
  task: DataSyncTaskDefinition,
  preflight: DataSyncPreflightSnapshot | null,
  approval: DataSyncApprovalGrant | null = null,
  now = Date.now(),
): boolean =>
  (task.lifecycle === 'ready' || task.lifecycle === 'enabled') &&
  isDataSyncPreflightCurrent(task, preflight) &&
  (preflight?.approvalRequired === false ||
    preflight?.approvalSatisfied === true ||
    Boolean(
      approval &&
        approval.definitionHash === preflight?.definitionHash &&
        Date.parse(approval.expiresAt) > now,
    )) &&
  (preflight?.status === 'passed' || preflight?.status === 'warning');
