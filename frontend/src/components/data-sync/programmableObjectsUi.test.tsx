import { describe, expect, it, vi } from 'vitest';
import TestRenderer, { act } from 'react-test-renderer';

import { DataSyncCompareProgrammableSection } from './DataSyncCompareProgrammableSection';
import { DataSyncRunCompare } from './DataSyncRunCompare';
import {
  createDataSyncTaskDraft,
  type DataSyncCompareResult,
  type DataSyncRouteCapability,
  type DataSyncRunRecord,
} from './model';
import { DataSyncProgrammableObjectsSection } from './studio/DataSyncProgrammableObjectsSection';
import { createDataSyncWorkbenchTranslate } from './text';
import { renderCompareMigrationSqlForTask } from './workbenchShell/hooks/useDataSyncWorkbenchDiffActions';

const t = createDataSyncWorkbenchTranslate('zh-CN');

const runRecord: DataSyncRunRecord = {
  id: 'run-prog-1',
  taskId: 'task-prog-1',
  taskName: 'Programmable Compare',
  status: 'succeeded',
  trigger: 'manual',
  attempt: 1,
  resumable: false,
  message: '',
  startedAt: '2026-10-30T00:00:00.000Z',
  finishedAt: '2026-10-30T00:01:00.000Z',
  rowsRead: 0,
  rowsWritten: 0,
  rowsFailed: 0,
  throughput: 0,
  checkpoint: '',
};

describe('programmable objects UI regression tests', () => {
  it('renders CSS-matched badge classes (warning and success) for compare statuses', async () => {
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        <DataSyncCompareProgrammableSection
          items={[
            {
              kind: 'view',
              name: 'v_missing',
              status: 'missing_in_target',
              canSync: true,
              targetExists: false,
              statements: ['CREATE VIEW v_missing AS SELECT 1'],
            },
            {
              kind: 'function',
              name: 'fn_same',
              status: 'identical',
              canSync: true,
              targetExists: true,
            },
          ]}
          t={t}
        />,
      );
    });

    const missingBadge = renderer.root.findByProps({ 'data-programmable-status': 'missing_in_target' });
    const identicalBadge = renderer.root.findByProps({ 'data-programmable-status': 'identical' });
    expect(String(missingBadge.props.className)).toContain('gn-ds-badge--warning');
    expect(String(missingBadge.props.className)).not.toContain('gn-ds-badge--warn ');
    expect(String(identicalBadge.props.className)).toContain('gn-ds-badge--success');
    expect(String(identicalBadge.props.className)).not.toContain('gn-ds-badge--ok');
  });

  it('allows unchecking already-checked unsupported items, respects capKnown stripDefiner, and upgrades data compare to both', async () => {
    const task = createDataSyncTaskDraft({
      id: 'task-ob-oracle',
      kind: 'migration',
      name: 'OB Oracle',
      content: 'schema',
    });
    task.source.type = 'oceanbase';
    task.target.type = 'postgres';
    task.delivery.programmableObjects = {
      includeViews: true,
      includeFunctions: true,
    };

    const capability: DataSyncRouteCapability = {
      level: 'partial',
      canExecute: true,
      supportsAutoCreate: false,
      supportsAutoAddColumns: false,
      requiresExistingTarget: true,
      supportsMutations: true,
      supportsCdc: false,
      programmableObjects: {
        views: true,
        functions: false,
        procedures: false,
        triggers: false,
        crossDialect: true,
        sourceFamily: 'oracle',
        targetFamily: 'postgres',
        supportsStripDefiner: false,
        functionsReason: 'cross_dialect_unsupported',
      },
    };

    const onPatch = vi.fn();
    const onPatchDelivery = vi.fn();
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        <DataSyncProgrammableObjectsSection
          task={task}
          capability={capability}
          t={t}
          onPatch={onPatch}
          onPatchDelivery={onPatchDelivery}
        />,
      );
    });

    // Checked unsupported function toggle MUST stay enabled so the user can uncheck it.
    const fnCheckbox = renderer.root.findByProps({ 'data-programmable-toggle': 'includeFunctions' });
    expect(fnCheckbox.props.checked).toBe(true);
    expect(fnCheckbox.props.disabled).toBe(false);

    // Unchecked unsupported procedure toggle MUST be disabled.
    const procCheckbox = renderer.root.findByProps({ 'data-programmable-toggle': 'includeProcedures' });
    expect(procCheckbox.props.checked).toBe(false);
    expect(procCheckbox.props.disabled).toBe(true);

    // OceanBase Oracle mode (capKnown + supportsStripDefiner: false) MUST NOT render stripDefiner.
    expect(
      renderer.root.findAllByProps({ 'data-programmable-control': 'strip-definer' }),
    ).toHaveLength(0);

    // In compare mode with compareMode === 'data', enabling views upgrades to 'both' (preserving data compare).
    const compareTask = createDataSyncTaskDraft({
      id: 'cmp-data-upgrade',
      kind: 'compare',
      compareMode: 'data',
      name: 'Compare Upgrade',
    });
    const onComparePatch = vi.fn();
    let cmpRenderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      cmpRenderer = TestRenderer.create(
        <DataSyncProgrammableObjectsSection
          task={compareTask}
          capability={{
            ...capability,
            programmableObjects: {
              views: true,
              functions: true,
              procedures: true,
              triggers: true,
              sourceFamily: 'mysql',
              targetFamily: 'mysql',
              supportsStripDefiner: true,
            },
          }}
          t={t}
          onPatch={onComparePatch}
          onPatchDelivery={vi.fn()}
        />,
      );
    });

    const viewCheckbox = cmpRenderer.root.findByProps({ 'data-programmable-toggle': 'includeViews' });
    await act(async () => {
      viewCheckbox.props.onChange({ target: { checked: true } });
    });
    expect(onComparePatch).toHaveBeenCalledWith(
      expect.objectContaining({
        compareMode: 'both',
      }),
    );
  });

  it('keeps migration script tab visible via real renderCompareMigrationSqlForTask and resets stale tab across runs', async () => {
    const compareTask = createDataSyncTaskDraft({
      id: 'task-prog-1',
      kind: 'compare',
      compareMode: 'schema',
      name: 'Programmable Compare',
    });
    compareTask.target.type = 'mysql';
    compareTask.target.schema = 'tgt';

    const compareResult: DataSyncCompareResult = {
      success: true,
      message: '',
      content: 'schema',
      tables: [],
      programmableObjects: [
        {
          kind: 'view',
          name: 'src.v_only',
          targetObject: 'tgt.v_only',
          status: 'missing_in_target',
          canSync: true,
          targetExists: false,
          statements: ['CREATE OR REPLACE VIEW `tgt`.`v_only` AS SELECT 1;'],
        },
      ],
    };

    const renderWith = (runId: string, result: DataSyncCompareResult, includeMigration: boolean) => (
      <DataSyncRunCompare
        runs={[runRecord]}
        runPage={1}
        runPageSize={10}
        runTotal={1}
        hasPreviousRunPage={false}
        hasNextRunPage={false}
        selectedRunId={runId}
        runEvents={[]}
        errorRows={[]}
        compareResult={result}
        compareMode="schema"
        family="compare"
        t={t}
        checkpoint={null}
        busyAction=""
        onRefresh={() => undefined}
        onPreviousRunPage={() => undefined}
        onNextRunPage={() => undefined}
        onRunPageSizeChange={() => undefined}
        onDeleteRun={() => undefined}
        onClearTerminalRuns={() => undefined}
        onSelectRun={() => undefined}
        onCancel={() => undefined}
        onResume={() => undefined}
        onRetry={() => undefined}
        onDiscardErrorRow={() => undefined}
        errorRowRetryAvailable={false}
        onRetryErrorRow={() => undefined}
        checkpointResetEnabled={false}
        onResetCheckpoint={() => undefined}
        onRenderMigrationSql={
          includeMigration
            ? (tables) => renderCompareMigrationSqlForTask(compareTask, result, tables)
            : undefined
        }
      />
    );

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(renderWith(runRecord.id, compareResult, true));
    });

    const migrationTab = renderer.root.findByProps({ 'data-detail-tab': 'migration' });
    expect(migrationTab).toBeTruthy();

    await act(async () => {
      migrationTab.props.onClick();
    });
    const migrationSection = renderer.root.findByProps({ 'data-data-sync-compare-migration': 'true' });
    expect(migrationSection).toBeTruthy();
    expect(
      renderer.root.findAll(
        (node) => typeof node.props?.sql === 'string' && node.props.sql.includes('CREATE OR REPLACE VIEW'),
      ).length,
    ).toBeGreaterThan(0);

    // Switching to another run without migration SQL must fall back to main and NOT render a blank panel.
    await act(async () => {
      renderer.update(renderWith('run-prog-2', compareResult, false));
    });
    expect(
      renderer.root.findByProps({ 'data-compare-programmable-section': 'true' }),
    ).toBeTruthy();
  });
});
