import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

import {
  createStaticDataSyncWorkbenchGateway,
  dataSyncEndpointMetadataKey,
  dataSyncObjectMetadataKey,
} from './gateway';
import {
  createDataSyncTableMapping,
  createDataSyncTaskDraft,
  reviseDataSyncTask,
} from './model';
import { DataSyncWorkbenchShell } from './DataSyncWorkbenchShell';
import { DataSyncStudioApprovalModal } from './studio/DataSyncStudioApprovalModal';
import { DataSyncStudioStrategyPopover } from './studio/DataSyncStudioStrategyPopover';
import { loadDataSyncRollbackSnapshotPreference } from './dataSyncRollbackPreference';
import {
  buildStudioTableDdlPreview,
  engineUsesSingleSchemaNamespace,
  engineUsesTwoLevelSchema,
} from './studio/studioDialectHelpers';
import { createDataSyncWorkbenchTranslate } from './text';

vi.mock('../common/ResizableDraggableModal', () => ({
  default: ({ open, children }: { open?: boolean; children?: React.ReactNode }) =>
    open === false ? null : <div role="dialog">{children}</div>,
}));

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
};

describe('DataSyncStudio redesign', () => {
  it('uses single Schema namespace for Dameng/Oracle and two-level DB+Schema for PostgreSQL', () => {
    expect(engineUsesSingleSchemaNamespace('dameng')).toBe(true);
    expect(engineUsesSingleSchemaNamespace('dm8')).toBe(true);
    expect(engineUsesSingleSchemaNamespace('oracle')).toBe(true);
    expect(engineUsesSingleSchemaNamespace('postgres')).toBe(false);
    expect(engineUsesTwoLevelSchema('postgres')).toBe(true);
    expect(engineUsesTwoLevelSchema('kingbase')).toBe(true);
    expect(engineUsesTwoLevelSchema('sqlserver')).toBe(true);
    expect(engineUsesTwoLevelSchema('dameng')).toBe(false);
  });

  it('generates native Dameng DM8 CREATE TABLE and ALTER TABLE ADD DDL previews', () => {
    const mapping = {
      ...createDataSyncTableMapping('m1', 'ORDERS', 'ORDERS'),
      targetMode: 'create_or_reuse' as const,
      keyColumns: ['ORDER_ID'],
    };
    const createSql = buildStudioTableDdlPreview({
      mapping,
      sourceType: 'dameng',
      targetType: 'dameng',
      targetSchema: 'APP_TEST',
      targetExists: false,
      sourceFields: [
        { name: 'ORDER_ID', type: 'BIGINT', nullable: false, key: true, ordinal: 1 },
        { name: 'REMARK', type: 'VARCHAR(5000)', nullable: true, key: false, ordinal: 2 },
      ],
      targetFields: [],
      autoAddColumns: true,
      createIndexes: true,
    });
    expect(createSql).toContain('CREATE TABLE "APP_TEST"."ORDERS"');
    expect(createSql).toContain('"ORDER_ID" BIGINT NOT NULL');
    expect(createSql).toContain('"REMARK" VARCHAR(5000)');
    expect(createSql).toContain('PRIMARY KEY ("ORDER_ID")');
    expect(createSql).not.toContain('`');

    const alterSql = buildStudioTableDdlPreview({
      mapping,
      sourceType: 'dameng',
      targetType: 'dameng',
      targetSchema: 'APP_TEST',
      targetExists: true,
      sourceFields: [
        { name: 'ORDER_ID', type: 'BIGINT', nullable: false, key: true, ordinal: 1 },
        { name: 'REMARK', type: 'VARCHAR(5000)', nullable: true, key: false, ordinal: 2 },
      ],
      targetFields: [
        { name: 'ORDER_ID', type: 'BIGINT', nullable: false, key: true, ordinal: 1 },
      ],
      autoAddColumns: true,
      createIndexes: true,
    });
    expect(alterSql).toContain('ALTER TABLE "APP_TEST"."ORDERS" ADD ("REMARK" VARCHAR(5000));');
  });

  it('renders a single command bar with one primary sync button, zero preflight ceremony, and single Schema for Dameng', async () => {
    const draft = createDataSyncTaskDraft({
      id: 'dm-sync-task',
      kind: 'reconcile',
      name: '达梦生产 → 达梦测试',
    });
    const source = {
      connectionId: 'dm-prod',
      connectionName: '达梦生产库',
      type: 'dameng',
      database: 'APP_PROD',
      schema: '',
    };
    const target = {
      connectionId: 'dm-test',
      connectionName: '达梦测试库',
      type: 'dameng',
      database: 'APP_TEST',
      schema: '',
    };
    const task = reviseDataSyncTask(draft, {
      source,
      target,
      mappings: [
        {
          ...createDataSyncTableMapping('dm-orders', 'ORDERS', 'ORDERS'),
          keyColumns: ['ORDER_ID'],
          targetMode: 'create_or_reuse',
        },
      ],
    });
    const gateway = createStaticDataSyncWorkbenchGateway({
      tasks: [task],
      savedConnections: [
        { id: 'dm-prod', name: '达梦生产库', type: 'dameng', readable: true, writable: true },
        { id: 'dm-test', name: '达梦测试库', type: 'dameng', readable: true, writable: true },
      ],
      databasesByConnection: {
        'dm-prod': [{ name: 'APP_PROD' }],
        'dm-test': [{ name: 'APP_TEST' }],
      },
      objectsByEndpoint: {
        [dataSyncEndpointMetadataKey(source)]: [
          { name: 'ORDERS', kind: 'table' },
          { name: 'CUSTOMERS', kind: 'table' },
        ],
        [dataSyncEndpointMetadataKey(target)]: [{ name: 'CUSTOMERS', kind: 'table' }],
      },
      fieldsByObject: {
        [dataSyncObjectMetadataKey(source, 'ORDERS')]: [
          { name: 'ORDER_ID', type: 'BIGINT', nullable: false, key: true, ordinal: 1 },
          { name: 'REMARK', type: 'VARCHAR(5000)', nullable: true, key: false, ordinal: 2 },
        ],
      },
    });

    const renderer = TestRenderer.create(
      <DataSyncWorkbenchShell initialTasks={[task]} gateway={gateway} locale="zh-CN" />,
    );
    await flush();

    // Strictly ONE top command bar and ONE primary sync button (no duplicates).
    expect(renderer.root.findAllByProps({ 'data-studio-command-bar': 'true' })).toHaveLength(1);
    expect(renderer.root.findAllByProps({ 'data-studio-primary-run': 'true' })).toHaveLength(1);

    // ZERO preflight button or preflight step anywhere in the UI.
    const allButtonLabels = renderer.root
      .findAllByType('button')
      .map((btn) => btn.children.join(''));
    expect(allButtonLabels.some((label) => label.includes('预检'))).toBe(false);

    // Dameng endpoints hide the redundant free-text Schema input and show single Schema selector.
    expect(renderer.root.findAllByProps({ 'data-endpoint-control': 'schema' })).toHaveLength(0);
    expect(renderer.root.findByProps({ 'data-dameng-native-note': 'true' })).toBeTruthy();

    // Clicking "预览 SQL" switches into the in-tab Execution View with Monaco SQL preview.
    await act(async () => {
      renderer.root.findByProps({ 'data-studio-preview-sql': 'true' }).props.onClick();
      await Promise.resolve();
    });
    expect(renderer.root.findByProps({ 'data-studio-execution-view': 'true' })).toBeTruthy();
    expect(renderer.root.findByProps({ 'data-studio-sql-viewer': 'true' })).toBeTruthy();

    // Returning to config works cleanly.
    await act(async () => {
      renderer.root.findByProps({ 'data-studio-back-config': 'true' }).props.onClick();
      await Promise.resolve();
    });
    expect(renderer.root.findByProps({ 'data-studio-config': 'true' })).toBeTruthy();

    act(() => renderer.unmount());
  });

  it('runs direct one-click sync without forcing a preflight stage and lands in Execution View', async () => {
    const draft = createDataSyncTaskDraft({
      id: 'direct-run-task',
      kind: 'reconcile',
      name: 'Direct Sync',
    });
    const source = {
      connectionId: 'dm-prod',
      connectionName: 'DM Prod',
      type: 'dameng',
      database: 'APP_PROD',
      schema: '',
    };
    const target = {
      connectionId: 'dm-test',
      connectionName: 'DM Test',
      type: 'dameng',
      database: 'APP_TEST',
      schema: '',
    };
    const task = reviseDataSyncTask(draft, {
      source,
      target,
      mappings: [
        {
          ...createDataSyncTableMapping('m-orders', 'ORDERS', 'ORDERS'),
          keyColumns: ['ID'],
          targetMode: 'create_or_reuse',
        },
      ],
    });
    const baseGateway = createStaticDataSyncWorkbenchGateway({
      tasks: [task],
      savedConnections: [
        { id: 'dm-prod', name: 'DM Prod', type: 'dameng', readable: true, writable: true },
        { id: 'dm-test', name: 'DM Test', type: 'dameng', readable: true, writable: true },
      ],
    });
    const startTaskSpy = vi.spyOn(baseGateway, 'startTask');
    const renderer = TestRenderer.create(
      <DataSyncWorkbenchShell initialTasks={[task]} gateway={baseGateway} locale="zh-CN" />,
    );
    await flush();

    await act(async () => {
      renderer.root.findByProps({ 'data-studio-primary-run': 'true' }).props.onClick();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(startTaskSpy).toHaveBeenCalledTimes(1);
    expect(renderer.root.findByProps({ 'data-studio-execution-view': 'true' })).toBeTruthy();

    // While the run is active, the primary button switches to running/disabled and prevents duplicate runs.
    const primaryBtn = renderer.root.findByProps({ 'data-studio-primary-run': 'true' });
    expect(primaryBtn.props.disabled).toBe(true);
    expect(primaryBtn.props['data-running']).toBe('true');
    expect(primaryBtn.children.join('')).toBe('同步执行中…');
    await act(async () => {
      primaryBtn.props.onClick();
      await Promise.resolve();
    });
    expect(startTaskSpy).toHaveBeenCalledTimes(1);
    act(() => renderer.unmount());
  });

  it('auto-polls run status and events in the in-tab Execution View', async () => {
    vi.useFakeTimers();
    const draft = createDataSyncTaskDraft({
      id: 'poll-exec-task',
      kind: 'reconcile',
      name: 'Poll Exec',
    });
    const task = reviseDataSyncTask(draft, {
      source: {
        connectionId: 'dm-prod',
        connectionName: 'DM Prod',
        type: 'dameng',
        database: 'APP_PROD',
        schema: '',
      },
      target: {
        connectionId: 'dm-test',
        connectionName: 'DM Test',
        type: 'dameng',
        database: 'APP_TEST',
        schema: '',
      },
      mappings: [
        {
          ...createDataSyncTableMapping('m-orders', 'ORDERS', 'ORDERS'),
          keyColumns: ['ID'],
          targetMode: 'create_or_reuse',
        },
      ],
    });
    const baseGateway = createStaticDataSyncWorkbenchGateway({
      tasks: [task],
      savedConnections: [
        { id: 'dm-prod', name: 'DM Prod', type: 'dameng', readable: true, writable: true },
        { id: 'dm-test', name: 'DM Test', type: 'dameng', readable: true, writable: true },
      ],
    });
    let pollCount = 0;
    const listRunEvents = vi.fn(async (runId: string) => {
      pollCount += 1;
      return pollCount === 1
        ? [{ runId, sequence: 1, type: 'started' as const, message: 'Started', createdAt: '' }]
        : [
            { runId, sequence: 1, type: 'started' as const, message: 'Started', createdAt: '' },
            { runId, sequence: 2, type: 'progress' as const, message: 'Committed 500 rows', createdAt: '' },
          ];
    });
    const gateway = { ...baseGateway, listRunEvents };
    const renderer = TestRenderer.create(
      <DataSyncWorkbenchShell initialTasks={[task]} gateway={gateway} locale="zh-CN" />,
    );
    await flush();

    await act(async () => {
      renderer.root.findByProps({ 'data-studio-primary-run': 'true' }).props.onClick();
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    });

    // Advance 1.5s: Execution View must actively poll run events without switching to the Runs tab.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_500);
      for (let i = 0; i < 4; i += 1) await Promise.resolve();
    });

    expect(listRunEvents).toHaveBeenCalledTimes(2);
    expect(renderer.root.findAllByProps({ children: 'Committed 500 rows' })).toHaveLength(1);
    act(() => renderer.unmount());
    vi.useRealTimers();
  });

  it('enforces the server approval countdown before enabling Approve & sync now', async () => {
    vi.useFakeTimers();
    try {
      const baseNow = Date.parse('2030-01-01T00:00:00.000Z');
      vi.setSystemTime(baseNow);
      const t = createDataSyncWorkbenchTranslate('zh-CN');
      const onApproveAndRun = vi.fn();

      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = TestRenderer.create(
          <DataSyncStudioApprovalModal
            guard={{ kind: 'approval', issues: [] }}
            challenge={{
              definitionHash: 'hash-1',
              notBefore: new Date(baseNow + 10_000).toISOString(),
              expiresAt: new Date(baseNow + 120_000).toISOString(),
            }}
            approving={false}
            approvalError=""
            t={t}
            onClose={() => undefined}
            onApproveAndRun={onApproveAndRun}
          />,
        );
      });

      const confirmBtn = () =>
        renderer.root.findByProps({ 'data-studio-approve-confirm': 'true' });
      expect(confirmBtn().props.disabled).toBe(true);
      expect(confirmBtn().children.join('')).toContain('10');

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_250);
      });
      expect(confirmBtn().props.disabled).toBe(false);
      expect(confirmBtn().children.join('')).toBe('确认并立即同步');
      act(() => confirmBtn().props.onClick());
      expect(onApproveAndRun).toHaveBeenCalledTimes(1);

      act(() => renderer.unmount());
    } finally {
      vi.useRealTimers();
    }
  });

  it('disables unsafe row error policies, exposes watermark config, and lazy-loads Execution SQL metadata', async () => {
    const draft = createDataSyncTaskDraft({
      id: 'cr-strategy-task',
      kind: 'reconcile',
      name: 'Strategy Guard',
    });
    const source = {
      connectionId: 'dm-prod',
      connectionName: 'DM Prod',
      type: 'dameng',
      database: 'APP_PROD',
      schema: '',
    };
    const target = {
      connectionId: 'dm-test',
      connectionName: 'DM Test',
      type: 'dameng',
      database: 'APP_TEST',
      schema: '',
    };
    const task = reviseDataSyncTask(draft, {
      source,
      target,
      mappings: [
        {
          ...createDataSyncTableMapping('m-orders', 'ORDERS', 'ORDERS'),
          targetMode: 'create_or_reuse',
          keyColumns: [],
        },
      ],
    });
    const baseGateway = createStaticDataSyncWorkbenchGateway({
      tasks: [task],
      savedConnections: [
        { id: 'dm-prod', name: 'DM Prod', type: 'dameng', readable: true, writable: true },
        { id: 'dm-test', name: 'DM Test', type: 'dameng', readable: true, writable: true },
      ],
      fieldsByObject: {
        [dataSyncObjectMetadataKey(source, 'ORDERS')]: [
          { name: 'ORDER_ID', type: 'BIGINT', nullable: false, key: true, ordinal: 1 },
          { name: 'UPDATED_AT', type: 'TIMESTAMP', nullable: true, key: false, ordinal: 2 },
        ],
      },
    });
    const listFieldsSpy = vi.spyOn(baseGateway, 'listFields');
    const renderer = TestRenderer.create(
      <DataSyncWorkbenchShell initialTasks={[task]} gateway={baseGateway} locale="zh-CN" />,
    );
    await flush();

    // Clicking an already-highlighted auto-detected PK column turns it OFF cleanly,
    // and picking another column replaces it without re-seeding the old PK.
    const pkBtn = (col: string) => renderer.root.findByProps({ 'data-pk-column': col });
    expect(pkBtn('ORDER_ID').props['data-active']).toBe('true');
    act(() => pkBtn('ORDER_ID').props.onClick());
    expect(pkBtn('ORDER_ID').props['data-active']).toBe('false');
    act(() => pkBtn('UPDATED_AT').props.onClick());
    expect(pkBtn('UPDATED_AT').props['data-active']).toBe('true');
    expect(pkBtn('ORDER_ID').props['data-active']).toBe('false');

    // Open More Strategy popover: select skip while snapshot allows it, then switch to watermark
    // and verify skip/quarantine become disabled, errorPolicy resets to stop, watermark input
    // appears, and write-mode toggle is locked to upsert.
    act(() => {
      renderer.root.findByProps({ 'data-studio-pill': 'more-strategy' }).props.onClick();
    });
    const errorSelect = () =>
      renderer.root.findByProps({ 'data-strategy-control': 'error-policy' });
    act(() => errorSelect().props.onChange({ target: { value: 'skip' } }));
    expect(errorSelect().props.value).toBe('skip');

    const incSelect = () =>
      renderer.root.findByProps({ 'data-strategy-control': 'incremental-mode' });
    act(() => incSelect().props.onChange({ target: { value: 'watermark' } }));
    await flush();
    const skipOption = errorSelect()
      .findAllByType('option')
      .find((opt) => opt.props.value === 'skip')!;
    expect(skipOption.props.disabled).toBe(true);
    expect(errorSelect().props.value).toBe('stop');
    expect(
      renderer.root.findByProps({ 'data-strategy-control': 'watermark-column' }),
    ).toBeTruthy();
    expect(
      renderer.root.findByProps({ 'data-studio-pill': 'write-mode' }).props.disabled,
    ).toBe(true);

    // Fill watermark column so direct sync passes validation and enters Execution View on logs tab
    // WITHOUT firing a listFields storm.
    act(() => {
      renderer.root
        .findByProps({ 'data-strategy-control': 'watermark-column' })
        .props.onChange({ target: { value: 'UPDATED_AT' } });
    });
    listFieldsSpy.mockClear();
    await act(async () => {
      renderer.root.findByProps({ 'data-studio-primary-run': 'true' }).props.onClick();
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    });
    expect(renderer.root.findByProps({ 'data-studio-execution-view': 'true' })).toBeTruthy();
    expect(listFieldsSpy).not.toHaveBeenCalled();

    // Switching to SQL tab lazily loads field metadata on demand.
    await act(async () => {
      renderer.root
        .findAllByType('button')
        .find((btn) => btn.children.includes('原生 SQL (DDL)'))!
        .props.onClick();
      for (let i = 0; i < 4; i += 1) await Promise.resolve();
    });
    expect(listFieldsSpy).toHaveBeenCalled();

    act(() => renderer.unmount());
  });

  it('aborts background PK probing during direct sync launch and avoids double schema prefix on Dameng', async () => {
    const draft = createDataSyncTaskDraft({
      id: 'dm-race-task',
      kind: 'reconcile',
      name: 'DM Race Guard',
    });
    const source = {
      connectionId: 'dm-src',
      connectionName: 'DM Src',
      type: 'dameng',
      database: 'XC_YTH',
      schema: 'XC_YTH',
    };
    const target = {
      connectionId: 'dm-tgt',
      connectionName: 'DM Tgt',
      type: 'dameng',
      database: 'YTH',
      schema: 'YTH',
    };
    const task = reviseDataSyncTask(draft, {
      source,
      target,
      mappings: [
        {
          ...createDataSyncTableMapping('m-smslog', 'XC_YTH.MX_USER_SMSLOG', 'YTH.MX_USER_SMSLOG'),
          targetMode: 'existing_only',
          keyColumns: [],
        },
      ],
    });
    const baseGateway = createStaticDataSyncWorkbenchGateway({
      tasks: [task],
      savedConnections: [
        { id: 'dm-src', name: 'DM Src', type: 'dameng', readable: true, writable: true },
        { id: 'dm-tgt', name: 'DM Tgt', type: 'dameng', readable: true, writable: true },
      ],
      objectsByEndpoint: {
        [dataSyncEndpointMetadataKey(source)]: [
          { name: 'XC_YTH.MX_USER_SMSLOG', kind: 'table' },
          { name: 'XC_YTH.BIZ_APPLICATION', kind: 'table' },
        ],
        [dataSyncEndpointMetadataKey(target)]: [
          { name: 'YTH.MX_USER_SMSLOG', kind: 'table' },
          { name: 'YTH.BIZ_APPLICATION', kind: 'table' },
        ],
      },
    });

    const pendingFieldResolvers: Array<() => void> = [];
    const listFields = vi.fn(
      (endpoint, objectName, options?: { signal?: AbortSignal }) =>
        new Promise<Awaited<ReturnType<typeof baseGateway.listFields>>>((resolve) => {
          const finish = () =>
            resolve([{ name: 'ID', type: 'INT', nullable: false, key: true, ordinal: 1 }]);
          if (objectName === 'XC_YTH.BIZ_APPLICATION' && options?.signal) {
            pendingFieldResolvers.push(finish);
            return;
          }
          finish();
        }),
    );

    let resolveFirstPreflight!: () => void;
    const preflightCalls: number[] = [];
    const preflightTask = vi.fn(async (candidate, options) => {
      preflightCalls.push(candidate.editEpoch);
      if (preflightCalls.length === 1) {
        await new Promise<void>((resolve) => {
          resolveFirstPreflight = resolve;
        });
      }
      return baseGateway.preflightTask(candidate, options);
    });
    const startTask = vi.fn(baseGateway.startTask.bind(baseGateway));

    const gateway = {
      ...baseGateway,
      listFields,
      preflightTask,
      startTask,
    };

    const renderer = TestRenderer.create(
      <DataSyncWorkbenchShell initialTasks={[task]} gateway={gateway} locale="zh-CN" />,
    );
    await flush();

    // Dameng tables that already include schema prefix must not render as XC_YTH.XC_YTH.TABLE.
    const routeHeader = renderer.root
      .findByProps({ 'data-studio-inspector-route': 'true' })
      .children.join('');
    expect(routeHeader).toBe('XC_YTH.MX_USER_SMSLOG → YTH.MX_USER_SMSLOG');

    // Check the second table: launches background PK probe (held pending for BIZ_APPLICATION).
    const secondTableCheckbox = renderer.root.findByProps({
      'aria-label': 'XC_YTH.BIZ_APPLICATION',
    });
    await act(async () => {
      secondTableCheckbox.props.onChange({ target: { checked: true } });
      await Promise.resolve();
    });
    expect(pendingFieldResolvers.length).toBeGreaterThan(0);

    // Click primary run while background PK probe is still pending.
    let runPromise!: Promise<void>;
    await act(async () => {
      runPromise = Promise.resolve(
        renderer.root.findByProps({ 'data-studio-primary-run': 'true' }).props.onClick(),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    // Resolve the stale background probe mid-preflight, then finish preflight.
    await act(async () => {
      pendingFieldResolvers.splice(0).forEach((resolve) => resolve());
      await Promise.resolve();
      await Promise.resolve();
      resolveFirstPreflight();
      await runPromise;
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    });

    expect(renderer.root.findAllByProps({ role: 'alert' })).toHaveLength(0);
    expect(startTask).toHaveBeenCalledTimes(1);
    expect(preflightTask.mock.calls.length).toBeLessThanOrEqual(2);
    expect(renderer.root.findByProps({ 'data-studio-execution-view': 'true' })).toBeTruthy();

    act(() => renderer.unmount());
  });

  it('shows rollback snapshot toggle in Studio strategy popover only for rollback-capable kinds and persists choice', async () => {
    const store = new Map<string, string>();
    const memoryStorage: Storage = {
      get length() { return store.size; },
      clear: () => store.clear(),
      getItem: (key: string) => store.get(key) ?? null,
      key: (index: number) => Array.from(store.keys())[index] ?? null,
      removeItem: (key: string) => store.delete(key),
      setItem: (key: string, value: string) => store.set(key, value),
    };
    const originalStorage = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: memoryStorage });
    try {
      const t = createDataSyncWorkbenchTranslate('zh-CN');
      const onPatchDelivery = vi.fn();
      const migration = createDataSyncTaskDraft({ id: 'studio-rb-1', kind: 'migration' });
      const renderer = TestRenderer.create(
        <DataSyncStudioStrategyPopover
          task={migration}
          t={t}
          onPatch={vi.fn()}
          onPatchDelivery={onPatchDelivery}
          onPatchTrigger={vi.fn()}
        />,
      );
      const label = renderer.root.findByProps({ 'data-studio-create-rollback-snapshot': 'true' });
      const checkbox = label.findByType('input');
      expect(checkbox.props.checked).toBe(false);

      await act(async () => {
        checkbox.props.onChange({ target: { checked: true } });
      });
      expect(onPatchDelivery).toHaveBeenCalledWith({ createRollbackSnapshot: true });
      expect(loadDataSyncRollbackSnapshotPreference(memoryStorage)).toBe(true);
      act(() => renderer.unmount());

      for (const unsupportedKind of ['cdc', 'compare', 'backup'] as const) {
        const task = createDataSyncTaskDraft({ id: `studio-rb-${unsupportedKind}`, kind: unsupportedKind });
        const hiddenRenderer = TestRenderer.create(
          <DataSyncStudioStrategyPopover
            task={task}
            t={t}
            onPatch={vi.fn()}
            onPatchDelivery={vi.fn()}
            onPatchTrigger={vi.fn()}
          />,
        );
        expect(
          hiddenRenderer.root.findAllByProps({ 'data-studio-create-rollback-snapshot': 'true' }),
        ).toHaveLength(0);
        act(() => hiddenRenderer.unmount());
      }
    } finally {
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: originalStorage });
    }
  });
});
