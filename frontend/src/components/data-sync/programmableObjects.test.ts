import { describe, expect, it } from 'vitest';

import { buildCompareAiPrompt, buildCompareRepairSQL } from './compareRepairSql';
import { buildCompareHtmlReport } from './dataSyncCompareHtmlReport';
import {
  createSchemaSyncTaskFromCompare,
  createSyncTaskFromCompare,
} from './dataSyncCompareTaskFactory';
import {
  createDataSyncTaskDraft,
  validateDataSyncTask,
  type DataSyncCompareResult,
} from './model';
import { createDataSyncWorkbenchTranslate } from './text';
import { decodeDataSyncJobDefinition } from './wailsDtoJobDecode';
import { encodeDataSyncJobDefinition } from './wailsDtoJobEncode';
import { decodeRouteCapability } from './wailsDtoPreflight';
import { decodeCompareResult } from './wailsDtoRuns';
import { renderCompareMigrationSqlForTask } from './workbenchShell/hooks/useDataSyncWorkbenchDiffActions';

describe('programmable objects sync frontend contract', () => {
  it('round-trips programmableObjects through job encode/decode and omits when disabled', () => {
    const draft = createDataSyncTaskDraft({ id: 'job-prog-1', kind: 'migration', name: 'Prog Sync' });
    draft.source.connectionId = 'src';
    draft.target.connectionId = 'tgt';
    draft.content = 'schema';

    const wireEmpty = encodeDataSyncJobDefinition(draft);
    expect((wireEmpty.options as Record<string, unknown>).programmableObjects).toBeUndefined();

    draft.delivery.programmableObjects = {
      includeViews: true,
      includeFunctions: true,
      includeProcedures: true,
      includeTriggers: true,
      conflictPolicy: 'drop_recreate',
      stripDefiner: true,
    };
    const wire = encodeDataSyncJobDefinition(draft);
    const decoded = decodeDataSyncJobDefinition(wire);
    expect(decoded.delivery.programmableObjects).toEqual({
      includeViews: true,
      includeFunctions: true,
      includeProcedures: true,
      includeTriggers: true,
      conflictPolicy: 'drop_recreate',
      stripDefiner: true,
    });
  });

  it('allows zero table mappings in validation when programmable objects are enabled on schema migration', () => {
    const draft = createDataSyncTaskDraft({ id: 'job-prog-only', kind: 'migration', name: 'Views Only' });
    draft.source.connectionId = 'src';
    draft.source.database = 'db_src';
    draft.target.connectionId = 'tgt';
    draft.target.database = 'db_tgt';
    draft.content = 'schema';
    draft.mappings = [];
    draft.delivery.programmableObjects = { includeViews: true, includeTriggers: true };

    const issues = validateDataSyncTask(draft);
    expect(issues.some((item) => item.code === 'mapping_required')).toBe(false);
    expect(issues.filter((item) => item.severity === 'blocker')).toHaveLength(0);
  });

  it('validates incompatible task modes when programmable objects are enabled', () => {
    const dataOnly = createDataSyncTaskDraft({ id: 'job-data-only', kind: 'migration', name: 'Data Only' });
    dataOnly.source.connectionId = 'src';
    dataOnly.target.connectionId = 'tgt';
    dataOnly.content = 'data';
    dataOnly.delivery.programmableObjects = { includeViews: true };
    expect(validateDataSyncTask(dataOnly).map((item) => item.code)).toContain(
      'programmable_objects_require_schema_content',
    );

    const compareData = createDataSyncTaskDraft({
      id: 'job-cmp-data',
      kind: 'compare',
      compareMode: 'data',
      name: 'Compare Data',
    });
    compareData.source.connectionId = 'src';
    compareData.target.connectionId = 'tgt';
    compareData.delivery.programmableObjects = { includeViews: true };
    expect(validateDataSyncTask(compareData).map((item) => item.code)).toContain(
      'programmable_objects_require_schema_content',
    );

    const watermarkTask = createDataSyncTaskDraft({ id: 'job-wm', kind: 'reconcile', name: 'Watermark' });
    watermarkTask.source.connectionId = 'src';
    watermarkTask.target.connectionId = 'tgt';
    watermarkTask.content = 'both';
    watermarkTask.incremental = { mode: 'watermark', column: 'updated_at', tieBreaker: 'id', overlapWindowMs: 0 };
    watermarkTask.delivery.programmableObjects = { includeFunctions: true };
    expect(validateDataSyncTask(watermarkTask).map((item) => item.code)).toContain(
      'programmable_objects_require_snapshot',
    );

    const querySinkTask = createDataSyncTaskDraft({ id: 'job-qs', kind: 'querySink', name: 'Query Sink' });
    querySinkTask.source.connectionId = 'src';
    querySinkTask.target.connectionId = 'tgt';
    querySinkTask.delivery.programmableObjects = { includeProcedures: true };
    expect(validateDataSyncTask(querySinkTask).map((item) => item.code)).toContain(
      'programmable_objects_kind_unsupported',
    );
  });

  it('decodes programmable capability and compare results and formats dialect-specific repair SQL', () => {
    const cap = decodeRouteCapability({
      supportLevel: 'full',
      canExecute: true,
      supportsAutoCreate: true,
      supportsAutoAddColumns: true,
      requiresExistingTarget: false,
      supportsMutations: true,
      programmableObjects: {
        views: true,
        materializedViews: true,
        functions: true,
        procedures: true,
        triggers: true,
        supportsStripDefiner: true,
      },
    });
    expect(cap.programmableObjects?.views).toBe(true);
    expect(cap.programmableObjects?.triggers).toBe(true);
    expect(cap.programmableObjects?.supportsStripDefiner).toBe(true);

    const compare: DataSyncCompareResult = decodeCompareResult(
      {
        success: true,
        message: 'ok',
        content: 'schema',
        tables: [],
        programmableObjects: [
          {
            kind: 'view',
            name: 'src.v_users',
            targetObject: 'tgt.v_users',
            status: 'missing_in_target',
            canSync: true,
            targetExists: false,
            statements: ['CREATE OR REPLACE VIEW `tgt`.`v_users` AS SELECT 1'],
          },
          {
            kind: 'procedure',
            name: 'src.sp_sync',
            targetObject: 'tgt.sp_sync',
            status: 'changed',
            canSync: true,
            targetExists: true,
            statements: [
              'DROP PROCEDURE IF EXISTS `tgt`.`sp_sync`',
              'CREATE PROCEDURE `tgt`.`sp_sync`() BEGIN SELECT 1; END',
            ],
          },
        ],
      },
      'compare',
    );
    expect(compare.programmableObjects).toHaveLength(2);
    const mysqlSql = buildCompareRepairSQL(compare, { dialect: 'mysql', schema: 'tgt' });
    expect(mysqlSql).toContain('-- [view] tgt.v_users');
    expect(mysqlSql).toContain('CREATE OR REPLACE VIEW `tgt`.`v_users` AS SELECT 1;');
    expect(mysqlSql).toContain('DELIMITER $$');
    expect(mysqlSql).toContain('DELIMITER ;');

    const mssqlCompare: DataSyncCompareResult = {
      success: true,
      message: 'ok',
      content: 'schema',
      tables: [],
      programmableObjects: [
        {
          kind: 'procedure',
          name: 'dbo.sp_orders',
          targetObject: 'dbo.sp_orders',
          status: 'changed',
          canSync: true,
          targetExists: true,
          statements: [
            "IF OBJECT_ID(N'[dbo].[sp_orders]', N'P') IS NOT NULL DROP PROCEDURE [dbo].[sp_orders]",
            'CREATE PROCEDURE [dbo].[sp_orders] AS BEGIN SELECT 1; END',
          ],
        },
      ],
    };
    const mssqlSql = buildCompareRepairSQL(mssqlCompare, { dialect: 'sqlserver', schema: 'dbo' });
    expect(mssqlSql).toContain('\nGO\nCREATE PROCEDURE [dbo].[sp_orders]');
    expect(mssqlSql.trimEnd().endsWith('\nGO')).toBe(true);

    const oracleCompare: DataSyncCompareResult = {
      success: true,
      message: 'ok',
      content: 'schema',
      tables: [],
      programmableObjects: [
        {
          kind: 'trigger',
          name: 'TGT.TRG_AUDIT',
          targetObject: 'TGT.TRG_AUDIT',
          status: 'missing_in_target',
          canSync: true,
          targetExists: false,
          statements: ['CREATE OR REPLACE TRIGGER "TGT"."TRG_AUDIT" AFTER INSERT ON "TGT"."ORDERS" FOR EACH ROW BEGIN NULL; END;'],
        },
      ],
    };
    const oracleSql = buildCompareRepairSQL(oracleCompare, { dialect: 'oracle', schema: 'TGT' });
    expect(oracleSql).toContain('END;\n/');
  });

  it('inherits programmableObjects when creating sync tasks from compare tasks', () => {
    const schemaCompare = createDataSyncTaskDraft({
      id: 'cmp-schema',
      kind: 'compare',
      compareMode: 'schema',
      name: 'Schema Compare',
    });
    schemaCompare.source = { connectionId: 'src', connectionName: 'Src', type: 'mysql', database: 'db1', schema: '' };
    schemaCompare.target = { connectionId: 'tgt', connectionName: 'Tgt', type: 'mysql', database: 'db2', schema: '' };
    schemaCompare.delivery.programmableObjects = {
      includeViews: true,
      includeFunctions: true,
      conflictPolicy: 'replace',
    };

    const schemaSync = createSchemaSyncTaskFromCompare({
      compareTask: schemaCompare,
      id: 'mig-from-cmp',
      name: 'Schema Sync',
    });
    expect(schemaSync?.delivery.programmableObjects).toEqual({
      includeViews: true,
      includeFunctions: true,
      conflictPolicy: 'replace',
    });

    const bothCompare = createDataSyncTaskDraft({
      id: 'cmp-both',
      kind: 'compare',
      compareMode: 'both',
      name: 'Both Compare',
    });
    bothCompare.source = schemaCompare.source;
    bothCompare.target = schemaCompare.target;
    bothCompare.delivery.programmableObjects = { includeViews: true, includeTriggers: true };

    const reconcileFromBoth = createSyncTaskFromCompare({
      compareTask: bothCompare,
      id: 'rec-from-both',
      name: 'Sync Both',
    });
    expect(reconcileFromBoth?.content).toBe('both');
    expect(reconcileFromBoth?.delivery.programmableObjects).toEqual({
      includeViews: true,
      includeTriggers: true,
    });

    const dataCompare = createDataSyncTaskDraft({
      id: 'cmp-data',
      kind: 'compare',
      compareMode: 'data',
      name: 'Data Compare',
    });
    dataCompare.delivery.programmableObjects = { includeViews: true };
    const reconcileFromData = createSyncTaskFromCompare({
      compareTask: dataCompare,
      id: 'rec-from-data',
      name: 'Sync Data',
    });
    expect(reconcileFromData?.delivery.programmableObjects).toBeUndefined();

    // Explicit empty tables array ([]) must filter out unchanged table mappings instead of copying all.
    schemaCompare.mappings = [
      {
        id: 'm1',
        enabled: true,
        sourceObject: 'unchanged_tbl',
        targetObject: 'unchanged_tbl',
        targetMode: 'existing_only',
        keyColumns: ['id'],
        fields: [],
      },
    ];
    const progOnlyFromCompare = createSyncTaskFromCompare({
      compareTask: schemaCompare,
      id: 'mig-prog-only',
      name: 'Prog Only Sync',
      tables: [],
    });
    expect(progOnlyFromCompare?.mappings).toHaveLength(0);
    expect(progOnlyFromCompare?.delivery.programmableObjects?.includeViews).toBe(true);
  });

  it('wires programmableObjects into real renderCompareMigrationSqlForTask, HTML report, AI prompt, and fixes default-value drift SQL', () => {
    const compareTask = createDataSyncTaskDraft({
      id: 'cmp-real-hook',
      kind: 'compare',
      compareMode: 'schema',
      name: 'Prog Compare',
    });
    compareTask.target.type = 'mysql';
    compareTask.target.schema = 'tgt';

    const progOnlyCompare: DataSyncCompareResult = {
      success: true,
      message: '',
      content: 'schema',
      tables: [],
      programmableObjects: [
        {
          kind: 'view',
          name: 'src.v_sales',
          targetObject: 'tgt.v_sales',
          status: 'missing_in_target',
          canSync: true,
          targetExists: false,
          statements: ['CREATE OR REPLACE VIEW `tgt`.`v_sales` AS SELECT 1'],
        },
      ],
    };

    const migrationSql = renderCompareMigrationSqlForTask(compareTask, progOnlyCompare, []);
    expect(migrationSql).toContain('-- [view] tgt.v_sales');
    expect(migrationSql).toContain('CREATE OR REPLACE VIEW `tgt`.`v_sales` AS SELECT 1;');

    const aiPrompt = buildCompareAiPrompt(progOnlyCompare, {
      dialect: 'mysql',
      sourceName: 'src',
      targetName: 'tgt',
    });
    expect(aiPrompt).toContain('"programmableObjects"');
    expect(aiPrompt).toContain('src.v_sales');

    const html = buildCompareHtmlReport(progOnlyCompare, {
      compareMode: 'schema',
      meta: { taskName: 'Prog Compare', sourceLabel: 'src', targetLabel: 'tgt', generatedAt: '2026-12-30 22:00:00' },
      t: createDataSyncWorkbenchTranslate('zh-CN'),
    });
    expect(html).toContain('src.v_sales');
    expect(html).toContain('CREATE OR REPLACE VIEW');

    // Default-value drift must repair target to match source and never emit SET DROP DEFAULT.
    const defaultDriftCompare: DataSyncCompareResult = {
      success: true,
      message: '',
      content: 'schema',
      tables: [
        {
          table: 'users',
          targetObject: 'users',
          canSync: true,
          inserts: 0,
          updates: 0,
          deletes: 0,
          same: 0,
          hasSchema: true,
          attributeDiffs: [
            { column: 'status', kind: 'default', source: 'active', target: '' },
            { column: 'legacy_flag', kind: 'default', source: '', target: '1' },
          ],
        },
      ],
    };
    const driftSql = buildCompareRepairSQL(defaultDriftCompare, { dialect: 'postgres', schema: 'public' });
    expect(driftSql).toContain('ALTER COLUMN "status" SET DEFAULT \'active\';');
    expect(driftSql).toContain('ALTER COLUMN "legacy_flag" DROP DEFAULT;');
    expect(driftSql).not.toContain('SET DROP DEFAULT');

    // Migration with undefined content and 0 mappings still allows programmable-only sync.
    const undefContentMig = createDataSyncTaskDraft({ id: 'mig-undef', kind: 'migration', name: 'Undef Content' });
    undefContentMig.source.connectionId = 'src';
    undefContentMig.target.connectionId = 'tgt';
    undefContentMig.content = undefined;
    undefContentMig.mappings = [];
    undefContentMig.delivery.programmableObjects = { includeViews: true };
    expect(validateDataSyncTask(undefContentMig).some((item) => item.code === 'mapping_required')).toBe(false);
  });
});
