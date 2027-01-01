import { describe, expect, it } from 'vitest';

import {
  createDataSyncTableMapping,
  createDataSyncTaskDraft,
  reviseDataSyncTask,
} from './model';
import {
  DataSyncGatewayProtocolError,
  decodeDataSyncJobDefinition,
  decodeObjectMetadata,
  decodeDataSyncPreflightQuery,
  decodeRouteCapability,
  decodeRunEvent,
  decodeRunRecord,
  encodeDataSyncJobDefinition,
  requireWailsQueryData,
} from './wailsDto';

const configuredTask = (
  kind: 'migration' | 'reconcile' | 'querySink' | 'compare' | 'cdc' = 'reconcile',
) => {
  const draft = createDataSyncTaskDraft({
    id: `persisted-${kind}`,
    kind,
    name: `${kind} task`,
    now: '2026-08-08T00:00:00.000Z',
  });
  return reviseDataSyncTask(
    draft,
    {
      lifecycle: 'ready',
      source: {
        connectionId: 'source-id',
        connectionName: 'Source',
        type: 'mysql',
        database: 'sales',
        schema: 'public',
      },
      target: {
        connectionId: 'target-id',
        connectionName: 'Target',
        type: 'postgresql',
        database: 'warehouse',
        schema: 'ods',
      },
      mappings: [
        {
          ...createDataSyncTableMapping('map-1', 'public.orders', 'ods.orders'),
          targetMode: 'create_or_reuse',
          keyColumns: ['id'],
          fields: [
            {
              id: 'field-1',
              sourceField: 'name',
              targetField: 'name',
              sourceType: 'varchar',
              targetType: 'text',
              transform: 'trim',
              transformArgument: '{"unicode":true}',
              nullable: false,
            },
          ],
        },
      ],
    },
    '2026-08-08T00:01:00.000Z',
  );
};

describe('data sync Wails DTO boundary', () => {
  it('decodes optional object size metadata without inventing missing values', () => {
    expect(
      decodeObjectMetadata(
        [
          {
            Table: 'orders',
            Rows: '1250',
            Data_length: '65536',
            Index_length: '16384',
          },
          { Table: 'empty_table', Rows: '0' },
          { Table: 'unknown_size' },
        ],
        'mysql',
      ),
    ).toEqual([
      {
        name: 'orders',
        kind: 'table',
        rowCount: 1250,
        dataBytes: 65536,
        indexBytes: 16384,
      },
      { name: 'empty_table', kind: 'table', rowCount: 0 },
      { name: 'unknown_size', kind: 'table' },
    ]);
  });

  it('decodes route target capabilities and defaults absent flags to false', () => {
    expect(
      decodeRouteCapability({
        supportLevel: 'full',
        canExecute: true,
        supportsAutoCreate: true,
        supportsAutoAddColumns: true,
        requiresExistingTarget: true,
        supportsMutations: true,
      }),
    ).toMatchObject({
      level: 'full',
      canExecute: true,
      supportsAutoCreate: true,
      supportsAutoAddColumns: true,
      requiresExistingTarget: true,
      supportsMutations: true,
    });
    expect(
      decodeRouteCapability({
        supportLevel: 'partial',
        canExecute: true,
        supportsAutoCreate: false,
      }),
    ).toMatchObject({
      supportsAutoAddColumns: false,
      requiresExistingTarget: false,
      supportsMutations: false,
    });
  });

  it('round-trips versioned delivery, mapping, schedule, and target strategy fields', () => {
    const task = reviseDataSyncTask(configuredTask(), {
      delivery: {
        ...configuredTask().delivery,
        writeMode: 'upsert',
        errorPolicy: 'stop',
        batchSize: 250,
        tableConcurrency: 8,
        commitEvery: 250,
        retryLimit: 4,
        retryBackoffMs: 750,
        autoAddColumns: true,
        createIndexes: true,
        propagateDeletes: true,
        captureErrorPayload: false,
      },
      trigger: {
        mode: 'cron',
        expression: '0 */5 * * * *',
        timezone: 'Asia/Shanghai',
        overlap: 'queue',
      },
      concurrencyPolicy: 'queue',
      resumePolicy: 'auto',
    });
    const wire = encodeDataSyncJobDefinition(task, {
      approval: { definitionHash: 'untrusted' },
    });

    expect(wire).not.toHaveProperty('approval');
    expect(wire).toMatchObject({
      kind: 'reconcile',
      incrementalMode: 'snapshot',
      concurrencyPolicy: 'queue',
      resumePolicy: 'auto',
      options: {
        syncMode: 'insert_update',
        targetTableStrategy: 'smart',
        batchSize: 250,
        tableConcurrency: 8,
        maxRetries: 4,
        retryBackoffMillis: 750,
      },
      schedule: { kind: 'cron', cronExpression: '0 */5 * * * *' },
    });
    expect(decodeDataSyncJobDefinition(wire)).toMatchObject({
      kind: 'reconcile',
      delivery: {
        writeMode: 'upsert',
        batchSize: 250,
        tableConcurrency: 8,
        retryLimit: 4,
        retryBackoffMs: 750,
      },
      trigger: { mode: 'cron', overlap: 'queue' },
      concurrencyPolicy: 'queue',
      resumePolicy: 'auto',
    });
  });

  it('defaults missing tableConcurrency on legacy wire payloads', () => {
    const wire = encodeDataSyncJobDefinition(configuredTask());
    const legacy = {
      ...wire,
      options: { ...(wire.options as Record<string, unknown>) },
    };
    delete legacy.options.tableConcurrency;
    expect(decodeDataSyncJobDefinition(legacy).delivery.tableConcurrency).toBe(0);
  });

  it('persists an explicitly selected existing-only mapping strategy', () => {
    const task = reviseDataSyncTask(configuredTask('migration'), {
      content: 'both',
      mappings: [
        {
          ...createDataSyncTableMapping('map-explicit', 'orders', 'orders'),
          targetMode: 'existing_only',
          targetModeExplicit: true,
        },
      ],
    });
    const wire = encodeDataSyncJobDefinition(task);
    expect(wire.mappings).toMatchObject([
      {
        targetTableStrategy: 'existing_only',
        targetTableStrategyExplicit: true,
      },
    ]);
    expect(decodeDataSyncJobDefinition(wire).mappings[0]).toMatchObject({
      targetMode: 'existing_only',
      targetModeExplicit: true,
    });
  });

  it('maps query sink, compare content, and CDC into backend wire values', () => {
    const querySink = reviseDataSyncTask(configuredTask('querySink'), {
      sourceQuery: 'SELECT id FROM orders',
    });
    const compare = configuredTask('compare');
    const schemaMigrationBase = configuredTask('migration');
    const schemaMigration = reviseDataSyncTask(schemaMigrationBase, {
      content: 'schema',
      delivery: {
        ...schemaMigrationBase.delivery,
        autoAddColumns: true,
      },
    });
    const cdcBase = configuredTask('cdc');
    const cdc = reviseDataSyncTask(cdcBase, {
      incremental: {
        mode: 'cdc',
        initialSnapshot: false,
        startPosition: 'latest',
        adapter: 'mongodb-change-stream',
        slotName: '',
        publicationName: '',
      },
      trigger: { mode: 'continuous' },
    });

    expect(encodeDataSyncJobDefinition(querySink)).toMatchObject({
      kind: 'query_sink',
      sourceQuery: 'SELECT id FROM orders',
      options: { syncMode: 'insert_only', maxRetries: 0 },
    });
    expect(encodeDataSyncJobDefinition(compare)).toMatchObject({
      kind: 'compare',
      options: { content: 'data' },
    });
    const schemaMigrationWire = encodeDataSyncJobDefinition(schemaMigration);
    expect(schemaMigrationWire).toMatchObject({
      kind: 'migration',
      options: { content: 'schema', autoAddColumns: true },
    });
    expect(decodeDataSyncJobDefinition(schemaMigrationWire)).toMatchObject({
      kind: 'migration',
      content: 'schema',
      delivery: { autoAddColumns: true },
    });
    const schemaReconcile = reviseDataSyncTask(configuredTask('reconcile'), {
      content: 'schema',
    });
    const schemaReconcileWire = encodeDataSyncJobDefinition(schemaReconcile);
    expect(schemaReconcileWire).toMatchObject({
      kind: 'reconcile',
      options: { content: 'schema' },
    });
    expect(decodeDataSyncJobDefinition(schemaReconcileWire)).toMatchObject({
      kind: 'reconcile',
      content: 'schema',
    });
    const bothReconcileWire = encodeDataSyncJobDefinition(
      reviseDataSyncTask(configuredTask('reconcile'), { content: 'both' }),
    );
    expect(bothReconcileWire).toMatchObject({
      kind: 'reconcile',
      options: { content: 'both' },
    });
    expect(decodeDataSyncJobDefinition(bothReconcileWire)).toMatchObject({
      kind: 'reconcile',
      content: 'both',
    });
    expect(encodeDataSyncJobDefinition(cdc)).toMatchObject({
      kind: 'reconcile',
      incrementalMode: 'cdc',
      cdc: {
        adapter: 'mongodb-change-stream',
        initialSnapshot: false,
        startPosition: 'latest',
      },
    });
  });

  it('defaults omitted CDC fields for legacy or un-preflighted draft jobs', () => {
    const cdc = reviseDataSyncTask(configuredTask('cdc'), {
      incremental: {
        mode: 'cdc',
        initialSnapshot: false,
        startPosition: 'latest',
        adapter: 'mongodb-change-stream',
        slotName: '',
        publicationName: '',
      },
      trigger: { mode: 'continuous' },
    });
    const legacyWire = JSON.parse(JSON.stringify(encodeDataSyncJobDefinition(cdc))) as {
      cdc: Record<string, unknown>;
    };
    delete legacyWire.cdc.initialSnapshot;
    delete legacyWire.cdc.adapter;

    expect(decodeDataSyncJobDefinition(legacyWire)).toMatchObject({
      incremental: {
        mode: 'cdc',
        initialSnapshot: false,
        adapter: '',
      },
    });
  });

  it('round-trips schema-only migration content and column repair settings', () => {
    const base = createDataSyncTaskDraft({
      id: 'schema-migration',
      kind: 'migration',
      content: 'schema',
    });
    const task = reviseDataSyncTask(base, {
      name: 'Schema migration',
      source: {
        ...base.source,
        connectionId: 'source-id',
        type: 'mysql',
        database: 'source',
        schema: 'source_schema',
      },
      target: {
        ...base.target,
        connectionId: 'target-id',
        type: 'postgresql',
        database: 'target',
        schema: 'target_schema',
      },
      mappings: [
        createDataSyncTableMapping('schema-map', 'orders', 'orders'),
      ],
    });

    const wire = encodeDataSyncJobDefinition(task);
    expect(wire).toMatchObject({
      kind: 'migration',
      options: {
        content: 'schema',
        autoAddColumns: true,
      },
      mappings: [
        {
          sourceSchema: 'source_schema',
          sourceTable: 'orders',
          targetSchema: 'target_schema',
          targetTable: 'orders',
        },
      ],
    });
    expect(decodeDataSyncJobDefinition(wire)).toMatchObject({
      kind: 'migration',
      content: 'schema',
      delivery: { autoAddColumns: true },
    });
  });

  it('preserves data-only defaults for legacy migrations without options', () => {
    const task = configuredTask('migration');
    const legacyWire = JSON.parse(JSON.stringify(encodeDataSyncJobDefinition(task))) as {
      options: Record<string, unknown>;
    };
    delete legacyWire.options.content;
    delete legacyWire.options.autoAddColumns;

    const decoded = decodeDataSyncJobDefinition(legacyWire);
    expect(decoded).toMatchObject({
      kind: 'migration',
      content: 'data',
      delivery: { autoAddColumns: false },
    });
    expect(encodeDataSyncJobDefinition(decoded)).toMatchObject({
      kind: 'migration',
      options: {
        content: 'data',
        autoAddColumns: false,
      },
    });
  });

  it('fails closed for malformed QueryResult and unsafe policies', () => {
    expect(() => requireWailsQueryData({ success: true }, 'Example')).toThrow(
      DataSyncGatewayProtocolError,
    );
    expect(() => requireWailsQueryData({ success: false, data: [] }, 'Example')).toThrow(
      DataSyncGatewayProtocolError,
    );

    const snapshot = configuredTask('migration');
    expect(() =>
      encodeDataSyncJobDefinition(
        reviseDataSyncTask(snapshot, {
          delivery: { ...snapshot.delivery, errorPolicy: 'skip' },
        }),
      ),
    ).toThrow('row isolation requires');

    const querySink = configuredTask('querySink');
    expect(() =>
      encodeDataSyncJobDefinition(
        reviseDataSyncTask(querySink, {
          delivery: { ...querySink.delivery, writeMode: 'none' },
        }),
      ),
    ).toThrow('requires an explicit delivery mode');
    expect(() =>
      encodeDataSyncJobDefinition(
        reviseDataSyncTask(querySink, {
          delivery: { ...querySink.delivery, retryLimit: 1 },
        }),
      ),
    ).toThrow('requires retryLimit 0');
  });

  it('requires a sequence for run events because pagination uses it as a cursor', () => {
    expect(() =>
      decodeRunEvent(
        {
          runId: 'run-1',
          type: 'log',
          createdAt: Date.parse('2026-08-08T00:00:00.000Z'),
        },
        'event',
      ),
    ).toThrow('event.sequence');
  });

  it('encodes safe snapshot row isolation and preserves per-mapping watermarks', () => {
    const base = configuredTask('reconcile');
    const safeIsolation = reviseDataSyncTask(base, {
      mappings: base.mappings.map((mapping) => ({
        ...mapping,
        targetMode: 'existing_only',
      })),
      delivery: {
        ...base.delivery,
        errorPolicy: 'quarantine',
        captureErrorPayload: true,
      },
    });
    expect(encodeDataSyncJobDefinition(safeIsolation)).toMatchObject({
      options: { errorPolicy: 'skip_row', captureErrorPayload: true },
    });

    const second = {
      ...createDataSyncTableMapping('map-2', 'public.customers', 'ods.customers'),
      keyColumns: ['customer_id'],
      watermark: { column: 'modified_at', tieBreaker: 'customer_id' },
    };
    const watermark = reviseDataSyncTask(base, {
      incremental: {
        mode: 'watermark',
        column: 'updated_at',
        tieBreaker: 'id',
        overlapWindowMs: 0,
      },
      mappings: [
        {
          ...base.mappings[0],
          watermark: { column: 'updated_at', tieBreaker: 'id' },
        },
        second,
      ],
    });
    const decoded = decodeDataSyncJobDefinition(
      encodeDataSyncJobDefinition(watermark),
    );
    expect(decoded.mappings.map((mapping) => mapping.watermark)).toEqual([
      { column: 'updated_at', tieBreaker: 'id' },
      { column: 'modified_at', tieBreaker: 'customer_id' },
    ]);
  });

  it('round-trips dropTargetBeforeSync and forces smart targetTableStrategy on wire', () => {
    const base = configuredTask();
    const task = reviseDataSyncTask(base, {
      mappings: [{ ...base.mappings[0], targetMode: 'existing_only' }],
      delivery: {
        ...base.delivery,
        dropTargetBeforeSync: true,
      },
    });
    const wire = encodeDataSyncJobDefinition(task);
    expect(wire.options).toMatchObject({
      dropTargetBeforeSync: true,
      targetTableStrategy: 'smart',
    });
    const decoded = decodeDataSyncJobDefinition(wire);
    expect(decoded.delivery.dropTargetBeforeSync).toBe(true);
  });

  it('defaults createRollbackSnapshot to false and round-trips explicit opt-in', () => {
    const base = configuredTask();
    const defaultWire = encodeDataSyncJobDefinition(base);
    expect(defaultWire.options).not.toHaveProperty('createRollbackSnapshot');
    expect(decodeDataSyncJobDefinition(defaultWire).delivery.createRollbackSnapshot).toBe(false);

    const enabled = reviseDataSyncTask(base, {
      delivery: {
        ...base.delivery,
        createRollbackSnapshot: true,
      },
    });
    const enabledWire = encodeDataSyncJobDefinition(enabled);
    expect(enabledWire.options).toMatchObject({ createRollbackSnapshot: true });
    expect(decodeDataSyncJobDefinition(enabledWire).delivery.createRollbackSnapshot).toBe(true);
  });

  it('accepts only a structured blocked payload when preflight success is false', () => {
    const task = configuredTask();
    const definition = encodeDataSyncJobDefinition(task);
    const blocked = decodeDataSyncPreflightQuery(
      {
        success: false,
        message: 'blocked',
        data: {
          status: 'blocked',
          definition,
          definitionHash: 'hash',
          approvalRequired: false,
          capability: {
            supportLevel: 'full',
            canExecute: true,
            supportsAutoCreate: true,
          },
          issues: [
            {
              code: 'route_unsupported',
              severity: 'blocker',
              stage: 'endpoints',
              message: 'unsupported route',
            },
            {
              code: 'unmigrated_index',
              severity: 'warning',
              stage: 'mappings',
              message: 'index requires review',
              detail: {
                unmigratedIndex: {
                  name: 'idx_name_prefix',
                  columns: [{ name: 'name', prefixLength: 12 }],
                  unique: false,
                  indexType: 'BTREE',
                  reasonCode: 'prefix_index_requires_review',
                  reason: 'index requires review',
                  remediationStatements: ['CREATE INDEX idx_name_prefix ON public.users (left(name, 12))'],
                },
              },
            },
          ],
          checkedAt: Date.parse('2026-08-08T00:02:00.000Z'),
        },
      },
      task,
    );

    expect(blocked.snapshot).toMatchObject({
      status: 'blocked',
      approvalSatisfied: false,
      issues: [
        { message: 'unsupported route' },
        {
          detail: {
            unmigratedIndex: {
              name: 'idx_name_prefix',
              reasonCode: 'prefix_index_requires_review',
              remediationStatements: ['CREATE INDEX idx_name_prefix ON public.users (left(name, 12))'],
            },
          },
        },
      ],
    });
    const earlyBlocked = decodeDataSyncPreflightQuery(
      {
        success: false,
        data: {
          status: 'blocked',
          definition,
          approvalRequired: false,
          issues: [
            {
              code: 'definition_invalid',
              severity: 'blocker',
              stage: 'endpoints',
              message: 'invalid definition',
            },
          ],
          checkedAt: Date.parse('2026-08-08T00:02:00.000Z'),
        },
      },
      task,
    );
    expect(earlyBlocked.capability).toMatchObject({
      level: 'unknown',
      canExecute: false,
    });
    expect(() =>
      decodeDataSyncPreflightQuery(
        { success: false, data: { ...blocked, status: 'passed' } },
        task,
      ),
    ).toThrow(DataSyncGatewayProtocolError);
  });

  it('decodes compareMode from a run definition snapshot', () => {
    const baseRun = {
      id: 'run-1',
      jobId: 'job-1',
      status: 'succeeded',
      trigger: 'manual',
      attempt: 1,
      resumable: false,
      queuedAt: 0,
      rowsInserted: 0,
      rowsUpdated: 0,
      rowsDeleted: 0,
      rowsFailed: 0,
    };
    const schemaRun = decodeRunRecord(
      {
        ...baseRun,
        definitionSnapshot: {
          kind: 'compare',
          options: { content: 'schema' },
        },
      },
      new Map(),
    );
    expect(schemaRun.compareMode).toBe('schema');

    const dataRun = decodeRunRecord(
      {
        ...baseRun,
        definitionSnapshot: {
          kind: 'compare',
          options: { content: 'data' },
        },
      },
      new Map(),
    );
    expect(dataRun.compareMode).toBe('data');

    const migrationRun = decodeRunRecord(
      {
        ...baseRun,
        definitionSnapshot: {
          kind: 'migration',
          options: { content: 'both' },
        },
      },
      new Map(),
    );
    expect(migrationRun.compareMode).toBeUndefined();

    const noSnapshotRun = decodeRunRecord(baseRun, new Map());
    expect(noSnapshotRun.compareMode).toBeUndefined();
  });

  it('renders the reported object progress instead of a hardcoded dash', () => {
    // 后端一直在上报 currentItem/totalItems（备份按表计、同步按映射计），
    // 但这一列曾被硬编码成空串，表格永远显示 —。
    const baseRun = {
      id: 'run-1',
      jobId: 'job-1',
      status: 'running',
      trigger: 'manual',
      attempt: 1,
      resumable: false,
      queuedAt: 0,
      rowsInserted: 0,
      rowsUpdated: 0,
      rowsDeleted: 0,
      rowsFailed: 0,
    };
    expect(
      decodeRunRecord({ ...baseRun, currentItem: 3, totalItems: 5 }, new Map()).checkpoint,
    ).toBe('3/5');

    // 备份任务已完成时 current 会等于 total。
    expect(
      decodeRunRecord(
        { ...baseRun, status: 'succeeded', currentItem: 5, totalItems: 5 },
        new Map(),
      ).checkpoint,
    ).toBe('5/5');

    // 进度未被上报时保持空串，调用方渲染为占位符而不是 0/0。
    expect(decodeRunRecord(baseRun, new Map()).checkpoint).toBe('');
    expect(
      decodeRunRecord({ ...baseRun, currentItem: 0, totalItems: 0 }, new Map()).checkpoint,
    ).toBe('');

    // 上报值不一致时按总数为准，避免出现 7/5 这类读数。
    expect(
      decodeRunRecord({ ...baseRun, currentItem: 7, totalItems: 5 }, new Map()).checkpoint,
    ).toBe('5/5');
  });
});
