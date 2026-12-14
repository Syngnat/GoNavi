import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { describe, expect, it } from 'vitest';

import {
  createStaticDataSyncWorkbenchGateway,
  dataSyncEndpointMetadataKey,
  dataSyncObjectMetadataKey,
  type DataSyncWorkbenchGateway,
} from './gateway';
import {
  createDataSyncTableMapping,
  createDataSyncTaskDraft,
  reviseDataSyncTask,
  type DataSyncFieldMetadata,
  type DataSyncObjectMetadata,
} from './model';
import { DataSyncWorkbenchShell } from './DataSyncWorkbenchShell';

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
};

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
};

const objectCheckbox = (
  renderer: TestRenderer.ReactTestRenderer,
  tableName: string,
) =>
  renderer.root
    .findByProps({ 'data-studio-object-list': 'true' })
    .findAllByType('input')
    .find((input) => input.props['aria-label'] === tableName)!;

const toggleStudioObject = (
  renderer: TestRenderer.ReactTestRenderer,
  name: string,
  checked: boolean,
) => {
  act(() => {
    objectCheckbox(renderer, name).props.onChange({ target: { checked } });
  });
};

describe('data sync multi-object selection', () => {
  it('adds all current source tables, matches targets, and detects keys in one action', async () => {
    const draft = createDataSyncTaskDraft({
      id: 'multi-table-task',
      kind: 'reconcile',
      name: 'Migrate selected tables',
    });
    const source = {
      connectionId: 'source',
      connectionName: 'Source',
      type: 'mysql',
      database: 'sales',
      schema: '',
    };
    const target = {
      connectionId: 'target',
      connectionName: 'Target',
      type: 'postgresql',
      database: 'warehouse',
      schema: '',
    };
    const task = reviseDataSyncTask(draft, { source, target });
    const names = ['admin_users', 'messages', 'push_records'];
    const fieldsByObject = Object.fromEntries(
      names.map((name) => [
        dataSyncObjectMetadataKey(source, name),
        [
          { name: 'id', type: 'bigint', nullable: false, ordinal: 1, key: true },
          { name: 'payload', type: 'text', nullable: true, ordinal: 2, key: false },
        ],
      ]),
    );
    const gateway = createStaticDataSyncWorkbenchGateway({
      tasks: [task],
      savedConnections: [
        { id: 'source', name: 'Source', type: 'mysql', readable: true, writable: true },
        { id: 'target', name: 'Target', type: 'postgresql', readable: true, writable: true },
      ],
      objectsByEndpoint: {
        [dataSyncEndpointMetadataKey(source)]: names.map((name) => ({
          name,
          kind: 'table' as const,
        })),
        [dataSyncEndpointMetadataKey(target)]: names.map((name) => ({
          name,
          kind: 'table' as const,
        })),
      },
      fieldsByObject,
      capabilities: {
        [task.id]: {
          level: 'full',
          canExecute: true,
          supportsAutoCreate: true,
          supportsAutoAddColumns: true,
          requiresExistingTarget: false,
          supportsCdc: false,
        },
      },
    });
    const renderer = TestRenderer.create(
      <DataSyncWorkbenchShell initialTasks={[task]} gateway={gateway} locale="zh-CN" />,
    );
    await flush();

    for (const name of names) {
      toggleStudioObject(renderer, name, true);
      await flush();
    }
    await flush();

    const checkedCards = renderer.root
      .findByProps({ 'data-studio-object-list': 'true' })
      .findAllByProps({ 'data-checked': 'true' });
    expect(checkedCards).toHaveLength(3);
  });

  it('updates target status once target metadata resolves', async () => {
    const draft = createDataSyncTaskDraft({
      id: 'wait-for-target-task',
      kind: 'reconcile',
    });
    const source = {
      connectionId: 'source',
      connectionName: 'Source',
      type: 'mysql',
      database: 'sales',
      schema: '',
    };
    const target = {
      connectionId: 'target',
      connectionName: 'Target',
      type: 'postgresql',
      database: 'warehouse',
      schema: '',
    };
    const task = reviseDataSyncTask(draft, { source, target });
    const targetObjects = deferred<DataSyncObjectMetadata[]>();
    const baseGateway = createStaticDataSyncWorkbenchGateway({
      tasks: [task],
      objectsByEndpoint: {
        [dataSyncEndpointMetadataKey(source)]: [{ name: 'orders', kind: 'table' }],
      },
    });
    const gateway: DataSyncWorkbenchGateway = {
      ...baseGateway,
      listObjects: (endpoint) =>
        endpoint.connectionId === 'target'
          ? targetObjects.promise
          : baseGateway.listObjects(endpoint),
    };
    const renderer = TestRenderer.create(
      <DataSyncWorkbenchShell initialTasks={[task]} gateway={gateway} locale="zh-CN" />,
    );
    await flush();

    await act(async () => {
      targetObjects.resolve([{ name: 'orders', kind: 'table' }]);
      await targetObjects.promise;
    });
    expect(objectCheckbox(renderer, 'orders').props.disabled).toBe(false);
  });

  it('preserves edits and deletions made while background key detection is running', async () => {
    const draft = createDataSyncTaskDraft({
      id: 'merge-late-metadata-task',
      kind: 'reconcile',
    });
    const source = {
      connectionId: 'source',
      connectionName: 'Source',
      type: 'mysql',
      database: 'sales',
      schema: '',
    };
    const target = {
      connectionId: 'target',
      connectionName: 'Target',
      type: 'postgresql',
      database: 'warehouse',
      schema: '',
    };
    const existing = {
      ...createDataSyncTableMapping('existing-map', 'customers', 'customers'),
      keyColumns: ['id'],
    };
    const task = reviseDataSyncTask(draft, {
      source,
      target,
      mappings: [existing],
    });
    const orderFields = deferred<DataSyncFieldMetadata[]>();
    const names = ['customers', 'orders'];
    const baseGateway = createStaticDataSyncWorkbenchGateway({
      tasks: [task],
      objectsByEndpoint: {
        [dataSyncEndpointMetadataKey(source)]: names.map((name) => ({
          name,
          kind: 'table' as const,
        })),
        [dataSyncEndpointMetadataKey(target)]: names.map((name) => ({
          name,
          kind: 'table' as const,
        })),
      },
    });
    const gateway: DataSyncWorkbenchGateway = {
      ...baseGateway,
      listFields: (endpoint, objectName) =>
        endpoint.connectionId === 'source' && objectName === 'orders'
          ? orderFields.promise
          : baseGateway.listFields(endpoint, objectName),
    };
    const renderer = TestRenderer.create(
      <DataSyncWorkbenchShell initialTasks={[task]} gateway={gateway} locale="zh-CN" />,
    );
    await flush();

    toggleStudioObject(renderer, 'orders', true);
    await flush();
    expect(objectCheckbox(renderer, 'orders').props.disabled).toBe(true);

    // Rename target table of existing mapping in the inline inspector while orders probe is running.
    const targetInput = renderer.root.findByProps({ 'data-inspector-target-table': 'true' });
    act(() => targetInput.props.onChange({ target: { value: 'customers_archive' } }));

    await act(async () => {
      orderFields.resolve([
        { name: 'id', type: 'bigint', nullable: false, ordinal: 1, key: true },
      ]);
      await orderFields.promise;
      await Promise.resolve();
    });

    expect(
      renderer.root.findByProps({ 'data-inspector-target-table': 'true' }).props.value,
    ).toBe('customers_archive');
  });

  it('keeps a second selection disabled until the active field probe finishes', async () => {
    const draft = createDataSyncTaskDraft({
      id: 'overlapping-probe-task',
      kind: 'reconcile',
    });
    const source = {
      connectionId: 'source',
      connectionName: 'Source',
      type: 'mysql',
      database: 'sales',
      schema: '',
    };
    const target = {
      connectionId: 'target',
      connectionName: 'Target',
      type: 'postgresql',
      database: 'warehouse',
      schema: '',
    };
    const task = reviseDataSyncTask(draft, { source, target });
    const alphaFields = deferred<DataSyncFieldMetadata[]>();
    const betaFields = deferred<DataSyncFieldMetadata[]>();
    const names = ['alpha', 'beta'];
    const baseGateway = createStaticDataSyncWorkbenchGateway({
      tasks: [task],
      objectsByEndpoint: {
        [dataSyncEndpointMetadataKey(source)]: names.map((name) => ({
          name,
          kind: 'table' as const,
        })),
        [dataSyncEndpointMetadataKey(target)]: names.map((name) => ({
          name,
          kind: 'table' as const,
        })),
      },
      capabilities: {
        [task.id]: {
          level: 'full',
          canExecute: true,
          supportsAutoCreate: true,
          supportsCdc: false,
        },
      },
    });
    const gateway: DataSyncWorkbenchGateway = {
      ...baseGateway,
      listFields: (endpoint, objectName) => {
        if (endpoint.connectionId !== 'source') {
          return baseGateway.listFields(endpoint, objectName);
        }
        return objectName === 'alpha' ? alphaFields.promise : betaFields.promise;
      },
    };
    const renderer = TestRenderer.create(
      <DataSyncWorkbenchShell initialTasks={[task]} gateway={gateway} locale="zh-CN" />,
    );
    await flush();

    toggleStudioObject(renderer, 'alpha', true);
    await flush();
    expect(objectCheckbox(renderer, 'beta').props.disabled).toBe(true);

    const detectedFields: DataSyncFieldMetadata[] = [
      { name: 'id', type: 'bigint', nullable: false, ordinal: 1, key: true },
    ];
    await act(async () => {
      alphaFields.resolve(detectedFields);
      await alphaFields.promise;
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(objectCheckbox(renderer, 'beta').props.disabled).toBe(false);

    toggleStudioObject(renderer, 'beta', true);
    await act(async () => {
      betaFields.resolve(detectedFields);
      await betaFields.promise;
      await Promise.resolve();
      await Promise.resolve();
    });

    const checkedCards = renderer.root
      .findByProps({ 'data-studio-object-list': 'true' })
      .findAllByProps({ 'data-checked': 'true' });
    expect(checkedCards).toHaveLength(2);
  });
});
