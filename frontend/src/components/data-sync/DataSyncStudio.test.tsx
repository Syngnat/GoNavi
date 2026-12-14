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
import {
  buildStudioTableDdlPreview,
  engineUsesSingleSchemaNamespace,
  engineUsesTwoLevelSchema,
} from './studio/studioDialectHelpers';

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
});
