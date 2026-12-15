import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

import { DataSyncStudioStrategyPopover } from './studio/DataSyncStudioStrategyPopover';
import {
  createDataSyncTableMapping,
  createDataSyncTaskDraft,
  reviseDataSyncTask,
  validateDataSyncTask,
} from './model';
import { createDataSyncWorkbenchTranslate } from './text';
import { decodeDataSyncJobDefinition, encodeDataSyncJobDefinition } from './wailsDto';

const configuredTask = () => {
  const draft = createDataSyncTaskDraft({
    id: 'table-concurrency-task',
    kind: 'reconcile',
    name: 'table concurrency task',
    now: '2026-12-15T00:00:00.000Z',
  });
  return reviseDataSyncTask(draft, {
    lifecycle: 'ready',
    source: {
      connectionId: 'source-id',
      connectionName: 'Source',
      type: 'mysql',
      database: 'sales',
      schema: '',
    },
    target: {
      connectionId: 'target-id',
      connectionName: 'Target',
      type: 'postgresql',
      database: 'warehouse',
      schema: 'public',
    },
    mappings: [
      {
        ...createDataSyncTableMapping('map-1', 'orders', 'orders'),
        targetMode: 'existing_only',
        keyColumns: ['id'],
      },
    ],
  });
};

describe('data sync table concurrency', () => {
  it('defaults to auto and validates the 0-64 range', () => {
    const task = configuredTask();
    expect(task.delivery.tableConcurrency).toBe(0);
    expect(
      validateDataSyncTask({
        ...task,
        delivery: { ...task.delivery, tableConcurrency: 65 },
      }).map((item) => item.code),
    ).toContain('table_concurrency_invalid');
    expect(
      validateDataSyncTask({
        ...task,
        delivery: { ...task.delivery, tableConcurrency: 64 },
      }).map((item) => item.code),
    ).not.toContain('table_concurrency_invalid');
  });

  it('round-trips the configured value and defaults legacy payloads to 4', () => {
    const base = configuredTask();
    const task = reviseDataSyncTask(base, {
      delivery: { ...base.delivery, tableConcurrency: 8 },
    });
    const wire = encodeDataSyncJobDefinition(task);
    expect(wire).toMatchObject({ options: { tableConcurrency: 8 } });
    expect(decodeDataSyncJobDefinition(wire).delivery.tableConcurrency).toBe(8);

    const legacy = {
      ...wire,
      options: { ...(wire.options as Record<string, unknown>) },
    };
    delete legacy.options.tableConcurrency;
    expect(decodeDataSyncJobDefinition(legacy).delivery.tableConcurrency).toBe(0);
  });

  it('edits table concurrency in the strategy popover', () => {
    const onPatchDelivery = vi.fn();
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(
        <DataSyncStudioStrategyPopover
          task={configuredTask()}
          t={createDataSyncWorkbenchTranslate('zh-CN')}
          onPatch={() => undefined}
          onPatchDelivery={onPatchDelivery}
          onPatchTrigger={() => undefined}
        />,
      );
    });
    const input = renderer.root.findByProps({
      'data-strategy-control': 'table-concurrency',
    });
    expect(input.props.value).toBe(0);
    act(() => input.props.onChange({ target: { value: '64' } }));
    expect(onPatchDelivery).toHaveBeenCalledWith({ tableConcurrency: 64 });
  });
});
