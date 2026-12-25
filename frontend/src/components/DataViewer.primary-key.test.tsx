import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { TabData } from '../types';
import { DUCKDB_ROWID_LOCATOR_COLUMN, ORACLE_ROWID_LOCATOR_COLUMN } from '../utils/rowLocator';
import { resetTableMetadataRequestCacheForTests } from '../utils/tableMetadataRequestCache';
import DataViewer from './DataViewer';

const storeState = vi.hoisted(() => ({
  connections: [
    {
      id: 'conn-1',
      name: 'oracle',
      config: {
        type: 'oracle',
        host: '127.0.0.1',
        port: 1521,
        user: 'scott',
        password: '',
        database: 'ORCLPDB1',
      },
    },
  ],
  languagePreference: 'zh-CN',
  addSqlLog: vi.fn(),
}));

const backendApp = vi.hoisted(() => ({
  DBQuery: vi.fn(),
  DBQueryApplicationWithCancel: vi.fn(),
  DBQueryWithCancel: vi.fn(),
  CancelQuery: vi.fn(),
  DBGetColumns: vi.fn(),
  DBGetIndexes: vi.fn(),
}));

const messageApi = vi.hoisted(() => ({
  error: vi.fn(),
  warning: vi.fn(),
  info: vi.fn(),
}));

const modalApi = vi.hoisted(() => ({
  confirm: vi.fn(),
}));

const dataGridState = vi.hoisted(() => ({
  latestProps: null as any,
  renderedProps: [] as any[],
}));

vi.mock('../store', () => {
  const useStore = Object.assign(
    (selector: (state: typeof storeState) => any) => selector(storeState),
    { getState: () => storeState },
  );
  return { useStore };
});

vi.mock('../../wailsjs/go/app/App', () => backendApp);

vi.mock('antd', () => ({
  message: messageApi,
}));

vi.mock('./common/ResizableDraggableModal', () => ({
  default: {
    confirm: modalApi.confirm,
  },
}));

vi.mock('./DataGrid', () => ({
  default: (props: any) => {
    dataGridState.latestProps = props;
    dataGridState.renderedProps.push(props);
    return <div data-grid="true" />;
  },
  GONAVI_ROW_KEY: '__gonavi_row_key__',
}));

const createTab = (overrides: Partial<TabData> = {}): TabData => ({
  id: 'tab-1',
  title: 'EDC_LOG',
  type: 'table',
  connectionId: 'conn-1',
  dbName: 'MYCIMLED',
  tableName: 'EDC_LOG',
  ...overrides,
});

const flushPromises = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

const createRows = (count: number) => Array.from({ length: count }, (_, i) => ({
  ID: i + 1,
  NAME: `row-${i + 1}`,
}));

describe('DataViewer safe editing locator', () => {

  it('persists only the latest table scroll snapshot after scrolling becomes idle', async () => {
    vi.useFakeTimers();
    const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        clearTimeout: globalThis.clearTimeout,
        setTimeout: globalThis.setTimeout,
      },
    });
    const tab = createTab({ id: 'tab-scroll-snapshot-idle', initialViewMode: 'fields' });
    let firstRenderer: ReactTestRenderer | null = null;
    let beforeIdleRenderer: ReactTestRenderer | null = null;
    let afterIdleRenderer: ReactTestRenderer | null = null;

    try {
      await act(async () => {
        firstRenderer = create(<DataViewer tab={tab} />);
        await Promise.resolve();
      });
      const onScrollSnapshotChange = dataGridState.latestProps.onScrollSnapshotChange;

      act(() => {
        onScrollSnapshotChange({ top: 40, left: 4 });
        vi.advanceTimersByTime(100);
        onScrollSnapshotChange({ top: 120, left: 12 });
        vi.advanceTimersByTime(61);
      });

      await act(async () => {
        beforeIdleRenderer = create(<DataViewer tab={tab} />);
        await Promise.resolve();
      });
      expect(dataGridState.latestProps.scrollSnapshot).toEqual({ top: 0, left: 0 });

      act(() => {
        vi.advanceTimersByTime(99);
      });
      await act(async () => {
        afterIdleRenderer = create(<DataViewer tab={tab} />);
        await Promise.resolve();
      });
      expect(dataGridState.latestProps.scrollSnapshot).toEqual({ top: 120, left: 12 });
    } finally {
      act(() => {
        firstRenderer?.unmount();
        beforeIdleRenderer?.unmount();
        afterIdleRenderer?.unmount();
      });
      if (windowDescriptor) {
        Object.defineProperty(globalThis, 'window', windowDescriptor);
      } else {
        Reflect.deleteProperty(globalThis, 'window');
      }
      vi.useRealTimers();
    }
  });

  const renderAndReload = async (tab: TabData = createTab()) => {
    let renderer: ReactTestRenderer;
    await act(async () => {
      renderer = create(<DataViewer tab={tab} />);
    });

    await act(async () => {
      await dataGridState.latestProps.onReload();
    });
    await flushPromises();
    return renderer!;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    backendApp.DBQueryWithCancel.mockImplementation((config, dbName, sql) => backendApp.DBQuery(config, dbName, sql));
    backendApp.DBQueryApplicationWithCancel.mockImplementation((config, dbName, sql) => backendApp.DBQuery(config, dbName, sql));
    backendApp.CancelQuery.mockResolvedValue({ success: true });
    resetTableMetadataRequestCacheForTests();
    dataGridState.latestProps = null;
    dataGridState.renderedProps = [];
    storeState.connections = [
      {
        id: 'conn-1',
        name: 'oracle',
        config: {
          type: 'oracle',
          host: '127.0.0.1',
          port: 1521,
          user: 'scott',
          password: '',
          database: 'ORCLPDB1',
        },
      },
    ];
    storeState.languagePreference = 'zh-CN';
    storeState.connections[0].config.type = 'oracle';
    storeState.connections[0].config.database = 'ORCLPDB1';
    backendApp.DBQuery.mockResolvedValue({
      success: true,
      fields: ['ID', 'NAME'],
      data: [{ ID: 7, NAME: 'old-name' }],
    });
    backendApp.DBGetIndexes.mockResolvedValue({ success: true, data: [] });
  });

  it('localizes the missing connection message through DataViewer catalog keys', async () => {
    storeState.connections = [];

    let renderer: ReactTestRenderer;
    await act(async () => {
      renderer = create(<DataViewer tab={createTab({ connectionId: 'missing-conn' })} />);
      await Promise.resolve();
    });
    await flushPromises();

    expect(messageApi.error).toHaveBeenCalledWith('未找到连接');
    renderer!.unmount();
  });

  it('asks before reading RabbitMQ queue messages and allows cancelling the preview', async () => {
    storeState.connections = [{
      id: 'conn-rabbitmq',
      name: 'rabbitmq',
      config: {
        type: 'rabbitmq',
        host: '127.0.0.1',
        port: 15672,
        user: 'guest',
        password: '',
        database: '/',
      },
    }];

    let modalOptions: any;
    modalApi.confirm.mockImplementation((options: any) => {
      modalOptions = options;
      return { destroy: vi.fn() };
    });

    let renderer: ReactTestRenderer;
    await act(async () => {
      renderer = create(<DataViewer tab={createTab({
        id: 'tab-rabbitmq-cancel',
        connectionId: 'conn-rabbitmq',
        dbName: '/',
        tableName: 'orders.events',
        title: 'orders.events',
      })} />);
      await Promise.resolve();
    });
    await flushPromises();

    let reloadPromise!: Promise<unknown>;
    await act(async () => {
      reloadPromise = dataGridState.latestProps.onReload();
      await Promise.resolve();
    });
    await flushPromises();

    expect(modalApi.confirm).toHaveBeenCalledTimes(1);
    expect(modalOptions.title).toBe('RabbitMQ 预览可能重新入队消息');
    expect(modalOptions.content).toContain('ack_requeue_true');
    expect(modalOptions.content).toContain('orders.events');
    expect(modalOptions.okText).toBe('继续');
    expect(modalOptions.cancelText).toBe('取消');
    expect(backendApp.DBQuery).not.toHaveBeenCalled();

    await act(async () => {
      modalOptions.onCancel();
      await reloadPromise;
    });

    expect(backendApp.DBQuery).not.toHaveBeenCalled();
    renderer!.unmount();
  });

  it('continues RabbitMQ preview after confirmation without prompting on reload', async () => {
    storeState.connections = [{
      id: 'conn-rabbitmq',
      name: 'rabbitmq',
      config: {
        type: 'rabbitmq',
        host: '127.0.0.1',
        port: 15672,
        user: 'guest',
        password: '',
        database: '/',
      },
    }];
    backendApp.DBQuery.mockResolvedValue({
      success: true,
      fields: ['payload'],
      data: [{ payload: 'hello' }],
    });

    let modalOptions: any;
    modalApi.confirm.mockImplementation((options: any) => {
      modalOptions = options;
      return { destroy: vi.fn() };
    });

    let renderer: ReactTestRenderer;
    await act(async () => {
      renderer = create(<DataViewer tab={createTab({
        id: 'tab-rabbitmq-confirm',
        connectionId: 'conn-rabbitmq',
        dbName: '/',
        tableName: 'orders.events',
        title: 'orders.events',
      })} />);
      await Promise.resolve();
    });
    await flushPromises();

    let reloadPromise!: Promise<unknown>;
    await act(async () => {
      reloadPromise = dataGridState.latestProps.onReload();
      await Promise.resolve();
    });
    await flushPromises();

    expect(modalApi.confirm).toHaveBeenCalledTimes(1);
    await act(async () => {
      modalOptions.onOk();
      await reloadPromise;
    });
    await flushPromises();

    expect(backendApp.DBQuery).toHaveBeenCalled();
    expect(backendApp.DBQuery.mock.calls.some((call: any[]) => (
      /select\s+\*\s+from\s+"orders\.events"/i.test(String(call[2] || ''))
    ))).toBe(true);

    const queryCountAfterConfirmation = backendApp.DBQuery.mock.calls.length;
    await act(async () => {
      await dataGridState.latestProps.onReload();
    });
    expect(backendApp.DBQuery.mock.calls.length).toBeGreaterThan(queryCountAfterConfirmation);
    expect(modalApi.confirm).toHaveBeenCalledTimes(1);
    renderer!.unmount();
  });

  it('prevents RocketMQ TAG total-count and last-page requests before COUNT execution', async () => {
    storeState.connections = [{
      id: 'conn-rocketmq',
      name: 'rocketmq',
      config: {
        type: 'rocketmq',
        host: '127.0.0.1',
        port: 9876,
        user: '',
        password: '',
        database: 'orders.events',
        connectionParams: 'tag=paid',
      } as any,
    }];
    backendApp.DBQuery.mockResolvedValue({
      success: true,
      fields: ['tags', 'body'],
      data: [{ tags: 'paid', body: 'hello' }],
    });

    const renderer = await renderAndReload(createTab({
      id: 'tab-rocketmq-tag',
      connectionId: 'conn-rocketmq',
      dbName: 'topics',
      tableName: 'orders.events',
      title: 'orders.events',
    }));
    const props = dataGridState.latestProps;

    expect(props.pagination).toMatchObject({
      totalKnown: false,
      totalCountUnavailableLabel: 'TAG 总量不可用',
    });
    expect(props.pagination.totalCountUnavailableReason).toContain('DESCRIBE TOPIC');

    backendApp.DBQuery.mockClear();
    await act(async () => {
      await props.onRequestTotalCount();
      await props.onLastPage(100);
    });

    expect(backendApp.DBQuery).not.toHaveBeenCalled();
    expect(messageApi.warning).toHaveBeenCalledTimes(2);
    renderer.unmount();
  });

  it('defers the initial table query when the table opens in embedded object design', async () => {
    backendApp.DBGetColumns.mockResolvedValue({
      success: true,
      data: [{ name: 'ID', key: 'PRI' }, { name: 'NAME', key: '' }],
    });

    let renderer: ReactTestRenderer;
    await act(async () => {
      renderer = create(<DataViewer tab={createTab({ initialViewMode: 'fields', initialViewModeRequestId: 'open-design-1' })} />);
    });
    await flushPromises();

    expect(backendApp.DBQuery).not.toHaveBeenCalled();

    await act(async () => {
      dataGridState.latestProps?.onDataViewActivate?.();
    });
    await flushPromises();

    expect(backendApp.DBQuery).toHaveBeenCalled();
    renderer!.unmount();
  });

  it('forwards initialViewModeScope and defers initial table query when opening directly in DDL mode', async () => {
    let renderer: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <DataViewer
          tab={createTab({
            initialViewMode: 'ddl',
            initialViewModeRequestId: 'open-ddl-1',
            initialViewModeScope: 'local',
          })}
        />,
      );
    });
    await flushPromises();

    expect(dataGridState.latestProps?.initialViewMode).toBe('ddl');
    expect(dataGridState.latestProps?.initialViewModeScope).toBe('local');
    expect(backendApp.DBQuery).not.toHaveBeenCalled();
    renderer!.unmount();
  });

  it('keeps the IoTDB root node bare in the initial device preview query', async () => {
    storeState.connections = [{
      id: 'conn-iotdb',
      name: 'iotdb',
      config: {
        type: 'iotdb',
        host: '127.0.0.1',
        port: 6667,
        user: 'root',
        password: '',
        database: 'root.gonavi_iotdb',
      },
    }];
    backendApp.DBQuery.mockImplementation(async (_config: any, _dbName: string, sql: string) => {
      const normalizedSql = String(sql || '');
      if (/count\s*\(/i.test(normalizedSql)) {
        return { success: true, fields: ['total'], data: [{ total: 200 }] };
      }
      const limit = Number(normalizedSql.match(/\bLIMIT\s+(\d+)/i)?.[1] || 101);
      return { success: true, fields: ['Time', 'temperature'], data: createRows(limit) };
    });

    let renderer: ReactTestRenderer;
    await act(async () => {
      renderer = create(<DataViewer tab={createTab({
        id: 'tab-iotdb-preview',
        connectionId: 'conn-iotdb',
        dbName: 'root.gonavi_iotdb',
        tableName: 'root.gonavi_iotdb.smoke',
        title: 'root.gonavi_iotdb.smoke',
      })} />);
    });
    await flushPromises();

    const executedSql = backendApp.DBQuery.mock.calls.map((call: any[]) => String(call[2] || ''));
    expect(executedSql).toContain('SELECT * FROM root.`gonavi_iotdb`.`smoke` LIMIT 101 OFFSET 0');
    expect(executedSql.some((sql) => sql.includes('FROM `root`'))).toBe(false);

    await act(async () => {
      await dataGridState.latestProps.onPageChange(2, 10);
    });
    await flushPromises();

    const pagedSql = backendApp.DBQuery.mock.calls.map((call: any[]) => String(call[2] || ''));
    expect(pagedSql).toContain('SELECT * FROM root.`gonavi_iotdb`.`smoke` LIMIT 11 OFFSET 10');
    expect(pagedSql.some((sql) => sql.includes('FROM `root`'))).toBe(false);
    renderer!.unmount();
  });

  it('does not block the initial Kingbase table query on edit-locator metadata', async () => {
    storeState.connections[0].config.type = 'kingbase';
    storeState.connections[0].config.database = 'ldf_server_dbs_dev';

    let resolveColumns!: (value: any) => void;
    let resolveIndexes!: (value: any) => void;
    backendApp.DBGetColumns.mockReturnValue(new Promise((resolve) => {
      resolveColumns = resolve;
    }));
    backendApp.DBGetIndexes.mockReturnValue(new Promise((resolve) => {
      resolveIndexes = resolve;
    }));

    let renderer: ReactTestRenderer;
    await act(async () => {
      renderer = create(<DataViewer tab={createTab({
        id: 'tab-kingbase-fast-open',
        dbName: 'ldf_server_dbs_dev',
        tableName: 'ldf_server.andon_dash_events',
        title: 'andon_dash_events',
      })} />);
    });
    await flushPromises();

    expect(backendApp.DBQuery).toHaveBeenCalled();
    expect(dataGridState.renderedProps[0]?.loading).toBe(true);
    expect(backendApp.DBQuery.mock.invocationCallOrder[0]).toBeLessThan(
      backendApp.DBGetColumns.mock.invocationCallOrder[0],
    );
    expect(backendApp.DBQuery.mock.invocationCallOrder[0]).toBeLessThan(
      backendApp.DBGetIndexes.mock.invocationCallOrder[0],
    );
    expect(dataGridState.latestProps?.data).toEqual([
      expect.objectContaining({ ID: 7, NAME: 'old-name' }),
    ]);

    await act(async () => {
      resolveColumns({
        success: true,
        data: [{ name: 'ID', key: 'PRI' }, { name: 'NAME', key: '' }],
      });
      resolveIndexes({ success: true, data: [] });
    });
    await flushPromises();

    expect(dataGridState.latestProps?.editLocator).toMatchObject({
      strategy: 'primary-key',
      columns: ['ID'],
      readOnly: false,
    });
    renderer!.unmount();
  });

  it('enables table preview editing after primary keys are loaded', async () => {
    backendApp.DBGetColumns.mockResolvedValue({
      success: true,
      data: [{ Name: 'ID', Key: 'PRI' }, { Name: 'NAME', Key: '' }],
    });

    const renderer = await renderAndReload();

    expect(dataGridState.latestProps?.pkColumns).toEqual(['ID']);
    expect(dataGridState.latestProps?.editLocator).toMatchObject({
      strategy: 'primary-key',
      columns: ['ID'],
      valueColumns: ['ID'],
      readOnly: false,
    });
    expect(dataGridState.latestProps?.readOnly).toBe(false);
    expect(messageApi.warning).not.toHaveBeenCalled();
    renderer.unmount();
  });

  it('enables table preview editing when primary key metadata uses boolean aliases', async () => {
    backendApp.DBGetColumns.mockResolvedValue({
      success: true,
      data: [{ column_name: 'ID', isPrimary: true }, { column_name: 'NAME' }],
    });

    const renderer = await renderAndReload();

    expect(dataGridState.latestProps?.pkColumns).toEqual(['ID']);
    expect(dataGridState.latestProps?.editLocator).toMatchObject({
      strategy: 'primary-key',
      columns: ['ID'],
      valueColumns: ['ID'],
      readOnly: false,
    });
    expect(dataGridState.latestProps?.readOnly).toBe(false);
    expect(messageApi.warning).not.toHaveBeenCalled();
    renderer.unmount();
  });

  it('uses a unique index when the table has no primary key', async () => {
    backendApp.DBGetColumns.mockResolvedValue({
      success: true,
      data: [{ name: 'EMAIL', key: '' }, { name: 'NAME', key: '' }],
    });
    backendApp.DBGetIndexes.mockResolvedValue({
      success: true,
      data: [{ name: 'UK_EMAIL', columnName: 'EMAIL', nonUnique: 0, seqInIndex: 1, indexType: 'BTREE' }],
    });

    const renderer = await renderAndReload();

    expect(dataGridState.latestProps?.pkColumns).toEqual([]);
    expect(dataGridState.latestProps?.editLocator).toMatchObject({
      strategy: 'unique-key',
      columns: ['EMAIL'],
      valueColumns: ['EMAIL'],
      readOnly: false,
    });
    expect(dataGridState.latestProps?.readOnly).toBe(false);
    expect(messageApi.warning).not.toHaveBeenCalled();
    renderer.unmount();
  });

  it('keeps DuckDB table preview writable when unique index metadata arrives as a safe locator', async () => {
    storeState.connections[0].config.type = 'duckdb';
    storeState.connections[0].config.database = 'main';
    backendApp.DBGetColumns.mockResolvedValue({
      success: true,
      data: [{ name: 'slug', key: '' }, { name: 'name', key: '' }],
    });
    backendApp.DBGetIndexes.mockResolvedValue({
      success: true,
      data: [{ name: 'events_slug_key', columnName: 'slug', nonUnique: 0, seqInIndex: 1, indexType: 'UNIQUE' }],
    });

    const renderer = await renderAndReload(createTab({ id: 'tab-duckdb-unique', dbName: 'main', tableName: 'main.events', title: 'events' }));

    expect(dataGridState.latestProps?.pkColumns).toEqual([]);
    expect(dataGridState.latestProps?.editLocator).toMatchObject({
      strategy: 'unique-key',
      columns: ['slug'],
      valueColumns: ['slug'],
      readOnly: false,
    });
    expect(dataGridState.latestProps?.readOnly).toBe(false);
    expect(messageApi.warning).not.toHaveBeenCalled();
    renderer.unmount();
  });

  it('uses hidden DuckDB rowid when no primary or unique key is available', async () => {
    storeState.connections[0].config.type = 'duckdb';
    storeState.connections[0].config.database = 'main';
    backendApp.DBGetColumns.mockResolvedValue({
      success: true,
      data: [{ name: 'name', key: '' }],
    });
    backendApp.DBGetIndexes.mockResolvedValue({
      success: true,
      data: [],
    });
    backendApp.DBQuery.mockResolvedValue({
      success: true,
      fields: ['name', DUCKDB_ROWID_LOCATOR_COLUMN],
      data: [{ name: 'launch', [DUCKDB_ROWID_LOCATOR_COLUMN]: 17 }],
    });

    const renderer = await renderAndReload(createTab({ id: 'tab-duckdb-rowid', dbName: 'main', tableName: 'main.events', title: 'events' }));

    expect(dataGridState.latestProps?.pkColumns).toEqual([]);
    expect(dataGridState.latestProps?.editLocator).toMatchObject({
      strategy: 'duckdb-rowid',
      columns: ['rowid'],
      valueColumns: [DUCKDB_ROWID_LOCATOR_COLUMN],
      hiddenColumns: [DUCKDB_ROWID_LOCATOR_COLUMN],
      readOnly: false,
    });
    expect(dataGridState.latestProps?.readOnly).toBe(false);
    expect(messageApi.warning).not.toHaveBeenCalled();
    expect(backendApp.DBQuery.mock.calls.some((call: any[]) => String(call[2]).includes(`rowid AS "${DUCKDB_ROWID_LOCATOR_COLUMN}"`))).toBe(true);
    renderer.unmount();
  });

  it('enables MongoDB table preview editing through the _id locator', async () => {
    storeState.connections[0].config.type = 'mongodb';
    storeState.connections[0].config.database = 'app';
    backendApp.DBQuery.mockResolvedValue({
      success: true,
      fields: ['_id', '__gonavi_mongodb_id_locator__', 'name', 'age'],
      data: [{
        _id: '507f1f77bcf86cd799439011',
        __gonavi_mongodb_id_locator__: { $oid: '507f1f77bcf86cd799439011' },
        name: 'old-name',
        age: 18,
      }],
    });

    const renderer = await renderAndReload(createTab({ id: 'tab-mongo', dbName: 'app', tableName: 'users', title: 'users' }));

    expect(backendApp.DBGetColumns).not.toHaveBeenCalled();
    expect(backendApp.DBGetIndexes).not.toHaveBeenCalled();
    expect(dataGridState.latestProps?.pkColumns).toEqual(['_id']);
    expect(dataGridState.latestProps?.editLocator).toMatchObject({
      strategy: 'primary-key',
      columns: ['_id'],
      valueColumns: ['__gonavi_mongodb_id_locator__'],
      hiddenColumns: ['__gonavi_mongodb_id_locator__'],
      writableColumns: {
        name: 'name',
        age: 'age',
      },
      readOnly: false,
    });
    expect(dataGridState.latestProps?.readOnly).toBe(false);
    expect(messageApi.warning).not.toHaveBeenCalled();
    const mongoFindCall = backendApp.DBQuery.mock.calls.find((call: any[]) => String(call[2] || '').includes('"find":"users"'));
    expect(mongoFindCall).toBeTruthy();
    expect(JSON.parse(String(mongoFindCall?.[2] || '{}'))).toMatchObject({
      find: 'users',
      sort: { _id: 1 },
      __gonaviIncludeObjectIDLocator: true,
    });
    renderer.unmount();
  });

  it('opens an Elasticsearch index without implicitly sorting on _id', async () => {
    storeState.connections[0].config.type = 'elasticsearch';
    storeState.connections[0].config.database = 'my-index';
    storeState.connections[0].config.port = 9200;
    backendApp.DBGetColumns.mockResolvedValue({
      success: true,
      data: [{ name: '_id', key: 'PRI', type: 'keyword' }],
    });
    backendApp.DBGetIndexes.mockResolvedValue({
      success: true,
      data: [{ name: 'PRIMARY', columnName: '_id', nonUnique: 0, seqInIndex: 1, indexType: 'PRIMARY' }],
    });

    const renderer = await renderAndReload(createTab({
      id: 'tab-elasticsearch-index',
      dbName: 'my-index',
      tableName: 'my-index',
      title: 'my-index',
    }));

    const indexQueries = backendApp.DBQuery.mock.calls
      .map((call: any[]) => String(call[2] || ''))
      .filter((sql: string) => /FROM\s+"my-index"/i.test(sql));
    expect(indexQueries.length).toBeGreaterThan(0);
    expect(indexQueries.every((sql: string) => !/ORDER\s+BY\s+"?_id"?/i.test(sql))).toBe(true);
    expect(indexQueries[indexQueries.length - 1]).toContain('LIMIT 101 OFFSET 0');
    renderer.unmount();
  });

  it('keeps MongoDB results read-only when _id is missing', async () => {
    storeState.languagePreference = 'en-US';
    storeState.connections[0].config.type = 'mongodb';
    storeState.connections[0].config.database = 'app';
    backendApp.DBQuery.mockResolvedValue({
      success: true,
      fields: ['name'],
      data: [{ name: 'orphan-doc' }],
    });

    const renderer = await renderAndReload(createTab({ id: 'tab-mongo-no-id', dbName: 'app', tableName: 'users', title: 'users' }));

    expect(dataGridState.latestProps?.pkColumns).toEqual([]);
    expect(dataGridState.latestProps?.editLocator).toMatchObject({
      strategy: 'none',
      readOnly: true,
      reason: 'MongoDB result set is missing _id, so changes cannot be submitted safely.',
    });
    expect(dataGridState.latestProps?.readOnly).toBe(true);
    expect(messageApi.warning).toHaveBeenCalledWith('Collection app.users remains read-only: MongoDB result set is missing _id, so changes cannot be submitted safely.');
    renderer.unmount();
  });

  it('uses hidden Oracle ROWID when no primary or unique key is available', async () => {
    backendApp.DBGetColumns.mockResolvedValue({
      success: true,
      data: [{ name: 'ID', key: '' }, { name: 'NAME', key: '' }],
    });
    backendApp.DBQuery.mockResolvedValue({
      success: true,
      fields: ['ID', 'NAME', ORACLE_ROWID_LOCATOR_COLUMN],
      data: [{ ID: 7, NAME: 'old-name', [ORACLE_ROWID_LOCATOR_COLUMN]: 'AAAA' }],
    });

    const renderer = await renderAndReload();

    expect(dataGridState.latestProps?.pkColumns).toEqual([]);
    expect(dataGridState.latestProps?.editLocator).toMatchObject({
      strategy: 'oracle-rowid',
      columns: ['ROWID'],
      valueColumns: [ORACLE_ROWID_LOCATOR_COLUMN],
      hiddenColumns: [ORACLE_ROWID_LOCATOR_COLUMN],
      readOnly: false,
    });
    expect(dataGridState.latestProps?.readOnly).toBe(false);
    expect(messageApi.warning).not.toHaveBeenCalled();
    expect(backendApp.DBQuery.mock.calls.some((call: any[]) => String(call[2]).includes(`ROWID AS "${ORACLE_ROWID_LOCATOR_COLUMN}"`))).toBe(true);
    renderer.unmount();
  });

  it('uses hidden OceanBase Oracle ROWID when no primary or unique key is available', async () => {
    storeState.connections[0].config.type = 'oceanbase';
    (storeState.connections[0].config as any).oceanBaseProtocol = 'oracle';
    storeState.connections[0].config.user = 'dev';
    storeState.connections[0].config.database = 'ORCLPDB1';
    backendApp.DBGetColumns.mockResolvedValue({
      success: true,
      data: [{ name: 'ID', key: '' }, { name: 'NAME', key: '' }],
    });
    backendApp.DBQuery.mockResolvedValue({
      success: true,
      fields: ['ID', 'NAME', ORACLE_ROWID_LOCATOR_COLUMN],
      data: [{ ID: 7, NAME: 'old-name', [ORACLE_ROWID_LOCATOR_COLUMN]: 'AAAA' }],
    });

    const renderer = await renderAndReload(createTab({ id: 'tab-ob-oracle-rowid', dbName: 'ORCLPDB1', tableName: 'EDC_LOG', title: 'EDC_LOG' }));

    expect(dataGridState.latestProps?.pkColumns).toEqual([]);
    expect(dataGridState.latestProps?.editLocator).toMatchObject({
      strategy: 'oracle-rowid',
      columns: ['ROWID'],
      valueColumns: [ORACLE_ROWID_LOCATOR_COLUMN],
      hiddenColumns: [ORACLE_ROWID_LOCATOR_COLUMN],
      readOnly: false,
    });
    expect(dataGridState.latestProps?.readOnly).toBe(false);
    // 行号改由 appearance.showDataTableRowNumber 控制，不再按数据源硬编码传入
    expect(dataGridState.latestProps?.showRowNumberColumn).toBeUndefined();
    expect(messageApi.warning).not.toHaveBeenCalled();
    expect(backendApp.DBQuery.mock.calls.some((call: any[]) => String(call[2]).includes(`ROWID AS "${ORACLE_ROWID_LOCATOR_COLUMN}"`))).toBe(true);
    renderer.unmount();
  });

  it('queries Oracle views without injecting ROWID and keeps the result read-only', async () => {
    backendApp.DBGetColumns.mockResolvedValue({
      success: true,
      data: [{ name: 'ID', key: '' }, { name: 'NAME', key: '' }],
    });
    backendApp.DBQuery.mockResolvedValue({
      success: true,
      fields: ['ID', 'NAME'],
      data: [{ ID: 7, NAME: 'view-row' }],
    });

    const renderer = await renderAndReload(createTab({
      id: 'tab-oracle-view-rowid',
      tableName: 'PERSON_VIEW',
      title: 'PERSON_VIEW',
      objectType: 'view',
    }));

    const viewQueries = backendApp.DBQuery.mock.calls
      .map((call: any[]) => String(call[2] || ''))
      .filter((sql: string) => sql.includes('PERSON_VIEW'));
    expect(viewQueries.length).toBeGreaterThan(0);
    expect(viewQueries.every((sql: string) => !/\bROWID\b/i.test(sql))).toBe(true);
    expect(dataGridState.latestProps?.readOnly).toBe(true);
    renderer.unmount();
  });

  it('does not add fallback ORDER BY for DuckDB table preview when a primary key is available', async () => {
    storeState.connections[0].config.type = 'duckdb';
    storeState.connections[0].config.database = 'main';
    backendApp.DBGetColumns.mockResolvedValue({
      success: true,
      data: [{ name: 'ID', key: 'PRI' }, { name: 'NAME', key: '' }],
    });

    const renderer = await renderAndReload(createTab({ id: 'tab-duckdb-order', dbName: 'main', tableName: 'events', title: 'events' }));

    const tableQueries = backendApp.DBQuery.mock.calls
      .map((call: any[]) => String(call[2] || ''))
      .filter((sql: string) => sql.includes('FROM "events"'));
    expect(tableQueries.length).toBeGreaterThan(0);
    expect(tableQueries.every((sql: string) => !/\border\s+by\b/i.test(sql))).toBe(true);
    expect(tableQueries[tableQueries.length - 1]).toContain('LIMIT 101 OFFSET 0');
    renderer.unmount();
  });

  it('requeries table preview when a column header filter is applied', async () => {
    storeState.connections[0].config.type = 'mysql';
    storeState.connections[0].config.database = 'missav_bot';
    backendApp.DBGetColumns.mockResolvedValue({
      success: true,
      data: [{ name: 'id', key: 'PRI' }, { name: 'code', key: '' }],
    });
    backendApp.DBQuery.mockResolvedValue({
      success: true,
      fields: ['id', 'code'],
      data: [{ id: 2, code: 'EROFV-3551' }],
    });

    let renderer: ReactTestRenderer;
    await act(async () => {
      renderer = create(<DataViewer tab={createTab({ dbName: 'missav_bot', tableName: 'videos', title: 'videos' })} />);
    });
    await flushPromises();

    backendApp.DBQuery.mockClear();
    await act(async () => {
      dataGridState.latestProps?.onApplyFilter([{
        id: 1,
        enabled: true,
        logic: 'AND',
        column: 'code',
        op: 'CONTAINS',
        value: '3551',
        value2: '',
      }]);
      await Promise.resolve();
      await Promise.resolve();
    });
    await flushPromises();

    const filteredSelectSql = backendApp.DBQuery.mock.calls
      .map((call: any[]) => String(call[2] || ''))
      .find((sql: string) => /select\s+\*\s+from\s+`videos`/i.test(sql) && /where/i.test(sql));
    expect(filteredSelectSql).toContain("`code` LIKE '%3551%'");
    renderer!.unmount();
  });

  it('keeps DuckDB table preview writable when primary key metadata arrives for a qualified table name', async () => {
    storeState.connections[0].config.type = 'duckdb';
    storeState.connections[0].config.database = 'main';
    backendApp.DBGetColumns.mockResolvedValue({
      success: true,
      data: [{ name: 'id', key: 'PRI' }, { name: 'name', key: '' }],
    });

    const renderer = await renderAndReload(createTab({ id: 'tab-duckdb-pri', dbName: 'main', tableName: 'main.events', title: 'events' }));

    expect(dataGridState.latestProps?.pkColumns).toEqual(['id']);
    expect(dataGridState.latestProps?.editLocator).toMatchObject({
      strategy: 'primary-key',
      columns: ['id'],
      valueColumns: ['id'],
      readOnly: false,
    });
    expect(dataGridState.latestProps?.readOnly).toBe(false);
    expect(messageApi.warning).not.toHaveBeenCalled();
    renderer.unmount();
  });

  it('invalidates a stale known total when table data grows after a manual refresh', async () => {
    storeState.connections[0].config.type = 'postgres';
    storeState.connections[0].config.database = 'main';
    backendApp.DBGetColumns.mockResolvedValue({
      success: true,
      data: [{ name: 'ID', key: 'PRI' }, { name: 'NAME', key: '' }],
    });

    let pageQueryCount = 0;
    backendApp.DBQuery.mockImplementation(async (_config: any, _dbName: string, sql: string) => {
      if (/count\s*\(/i.test(String(sql))) {
        return {
          success: true,
          fields: ['total'],
          data: [{ total: 500 }],
        };
      }
      pageQueryCount += 1;
      return {
        success: true,
        fields: ['ID', 'NAME'],
        data: pageQueryCount === 1 ? createRows(100) : createRows(101),
      };
    });

    let renderer: ReactTestRenderer;
    await act(async () => {
      renderer = create(<DataViewer tab={createTab({ dbName: 'main', tableName: 'users', title: 'users' })} />);
    });
    await flushPromises();

    expect(dataGridState.latestProps?.pagination).toMatchObject({
      total: 100,
      totalKnown: true,
    });

    await act(async () => {
      dataGridState.latestProps?.onReload();
      await Promise.resolve();
      await Promise.resolve();
    });
    await flushPromises();

    const countCalls = backendApp.DBQuery.mock.calls.filter((call: any[]) => /count\s*\(/i.test(String(call[2] || '')));
    expect(countCalls.length).toBeGreaterThan(0);
    expect(countCalls.every((call: any[]) => Number(call[0]?.queryTimeout) > 0)).toBe(true);
    expect(dataGridState.latestProps?.pagination).toMatchObject({
      total: 500,
      totalKnown: true,
    });
    expect(dataGridState.latestProps?.data).toHaveLength(100);
    renderer!.unmount();
  });

  it('recounts the known total when table data shrinks after a manual refresh', async () => {
    storeState.connections[0].config.type = 'postgres';
    storeState.connections[0].config.database = 'main';
    backendApp.DBGetColumns.mockResolvedValue({
      success: true,
      data: [{ name: 'ID', key: 'PRI' }, { name: 'NAME', key: '' }],
    });

    let countQueryCount = 0;
    backendApp.DBQuery.mockImplementation(async (_config: any, _dbName: string, sql: string) => {
      if (/count\s*\(/i.test(String(sql))) {
        countQueryCount += 1;
        return {
          success: true,
          fields: ['total'],
          data: [{ total: countQueryCount === 1 ? 500 : 430 }],
        };
      }
      return {
        success: true,
        fields: ['ID', 'NAME'],
        data: createRows(101),
      };
    });

    let renderer: ReactTestRenderer;
    await act(async () => {
      renderer = create(<DataViewer tab={createTab({ dbName: 'main', tableName: 'users', title: 'users' })} />);
    });
    await flushPromises();

    expect(dataGridState.latestProps?.pagination).toMatchObject({
      total: 500,
      totalKnown: true,
    });

    await act(async () => {
      dataGridState.latestProps?.onReload();
      await Promise.resolve();
      await Promise.resolve();
    });
    await flushPromises();

    expect(countQueryCount).toBe(2);
    expect(dataGridState.latestProps?.pagination).toMatchObject({
      total: 430,
      totalKnown: true,
    });
    expect(dataGridState.latestProps?.data).toHaveLength(100);
    renderer!.unmount();
  });

  it.each([
    { label: 'shrinks', nextTotal: 51, expectedPage: 6, expectedOffset: 50 },
    { label: 'grows', nextTotal: 151, expectedPage: 16, expectedOffset: 150 },
  ])('recounts and navigates to the current last page when table data $label', async ({
    nextTotal,
    expectedPage,
    expectedOffset,
  }) => {
    storeState.connections[0].config.type = 'postgres';
    storeState.connections[0].config.database = 'main';
    backendApp.DBGetColumns.mockResolvedValue({
      success: true,
      data: [{ name: 'ID', key: 'PRI' }, { name: 'NAME', key: '' }],
    });

    let databaseTotal = 101;
    backendApp.DBQuery.mockImplementation(async (_config: any, _dbName: string, sql: string) => {
      const normalizedSql = String(sql || '');
      if (/count\s*\(/i.test(normalizedSql)) {
        return {
          success: true,
          fields: ['total'],
          data: [{ total: databaseTotal }],
        };
      }
      const limit = Number(normalizedSql.match(/\bLIMIT\s+(\d+)/i)?.[1] || 101);
      const offset = Number(normalizedSql.match(/\bOFFSET\s+(\d+)/i)?.[1] || 0);
      const rowCount = Math.max(0, Math.min(limit, databaseTotal - offset));
      return {
        success: true,
        fields: ['ID', 'NAME'],
        data: createRows(rowCount),
      };
    });

    let renderer: ReactTestRenderer;
    await act(async () => {
      renderer = create(<DataViewer tab={createTab({
        id: `tab-last-page-${nextTotal}`,
        dbName: 'main',
        tableName: 'users',
        title: 'users',
      })} />);
    });
    await flushPromises();

    expect(dataGridState.latestProps?.pagination).toMatchObject({ total: 101, totalKnown: true });

    await act(async () => {
      await dataGridState.latestProps.onPageChange(11, 10);
    });
    await flushPromises();
    expect(dataGridState.latestProps?.pagination).toMatchObject({ current: 11, pageSize: 10, total: 101 });

    databaseTotal = nextTotal;
    const callsBeforeLastPage = backendApp.DBQuery.mock.calls.length;
    expect(dataGridState.latestProps?.onLastPage).toEqual(expect.any(Function));
    await act(async () => {
      await dataGridState.latestProps.onLastPage(10);
    });
    await flushPromises();

    const lastPageSql = backendApp.DBQuery.mock.calls
      .slice(callsBeforeLastPage)
      .map((call: any[]) => String(call[2] || ''));
    expect(lastPageSql[0]).toMatch(/count\s*\(/i);
    expect(lastPageSql.some((sql: string) => new RegExp(`\\bOFFSET\\s+${expectedOffset}\\b`, 'i').test(sql))).toBe(true);
    expect(dataGridState.latestProps?.pagination).toMatchObject({
      current: expectedPage,
      pageSize: 10,
      total: nextTotal,
      totalKnown: true,
    });
    expect(dataGridState.latestProps?.data).toHaveLength(1);
    renderer!.unmount();
  });

  it('ignores a stale last-page count after a newer page navigation starts', async () => {
    storeState.connections[0].config.type = 'postgres';
    storeState.connections[0].config.database = 'main';
    backendApp.DBGetColumns.mockResolvedValue({
      success: true,
      data: [{ name: 'ID', key: 'PRI' }, { name: 'NAME', key: '' }],
    });

    let deferNextCount = false;
    let resolveDeferredCount: ((value: any) => void) | undefined;
    backendApp.DBQuery.mockImplementation(async (_config: any, _dbName: string, sql: string) => {
      const normalizedSql = String(sql || '');
      if (/count\s*\(/i.test(normalizedSql)) {
        if (deferNextCount) {
          deferNextCount = false;
          return new Promise((resolve) => {
            resolveDeferredCount = resolve;
          });
        }
        return { success: true, fields: ['total'], data: [{ total: 101 }] };
      }
      const limit = Number(normalizedSql.match(/\bLIMIT\s+(\d+)/i)?.[1] || 101);
      const offset = Number(normalizedSql.match(/\bOFFSET\s+(\d+)/i)?.[1] || 0);
      return {
        success: true,
        fields: ['ID', 'NAME'],
        data: createRows(Math.max(0, Math.min(limit, 101 - offset))),
      };
    });

    let renderer: ReactTestRenderer;
    await act(async () => {
      renderer = create(<DataViewer tab={createTab({
        id: 'tab-last-page-race',
        dbName: 'main',
        tableName: 'users',
        title: 'users',
      })} />);
    });
    await flushPromises();

    deferNextCount = true;
    let staleLastPageRequest!: Promise<void>;
    act(() => {
      staleLastPageRequest = dataGridState.latestProps.onLastPage(10);
    });
    await flushPromises();
    expect(resolveDeferredCount).toEqual(expect.any(Function));

    await act(async () => {
      await dataGridState.latestProps.onPageChange(2, 10);
    });
    await flushPromises();

    await act(async () => {
      resolveDeferredCount?.({ success: true, fields: ['total'], data: [{ total: 151 }] });
      await staleLastPageRequest;
    });
    await flushPromises();

    expect(dataGridState.latestProps?.pagination).toMatchObject({
      current: 2,
      pageSize: 10,
      total: 101,
      totalKnown: true,
    });
    expect(backendApp.DBQuery.mock.calls
      .map((call: any[]) => String(call[2] || ''))
      .some((sql: string) => /\bOFFSET\s+150\b/i.test(sql))).toBe(false);
    renderer!.unmount();
  });

  it('reports a fresh last-page count failure without querying the cached tail', async () => {
    storeState.connections[0].config.type = 'postgres';
    storeState.connections[0].config.database = 'main';
    backendApp.DBGetColumns.mockResolvedValue({
      success: true,
      data: [{ name: 'ID', key: 'PRI' }, { name: 'NAME', key: '' }],
    });

    let failNextCount = false;
    backendApp.DBQuery.mockImplementation(async (_config: any, _dbName: string, sql: string) => {
      const normalizedSql = String(sql || '');
      if (/count\s*\(/i.test(normalizedSql)) {
        if (failNextCount) {
          failNextCount = false;
          return { success: false, message: '', data: [] };
        }
        return { success: true, fields: ['total'], data: [{ total: 101 }] };
      }
      return { success: true, fields: ['ID', 'NAME'], data: createRows(101) };
    });

    let renderer: ReactTestRenderer;
    await act(async () => {
      renderer = create(<DataViewer tab={createTab({
        id: 'tab-last-page-count-failure',
        dbName: 'main',
        tableName: 'users',
        title: 'users',
      })} />);
    });
    await flushPromises();

    failNextCount = true;
    const callsBeforeLastPage = backendApp.DBQuery.mock.calls.length;
    await act(async () => {
      await dataGridState.latestProps.onLastPage(10);
    });
    await flushPromises();

    const lastPageSql = backendApp.DBQuery.mock.calls
      .slice(callsBeforeLastPage)
      .map((call: any[]) => String(call[2] || ''));
    expect(lastPageSql).toHaveLength(1);
    expect(lastPageSql[0]).toMatch(/count\s*\(/i);
    expect(messageApi.error).toHaveBeenCalledWith('统计总数失败');
    renderer!.unmount();
  });

  it('shows an actionable message for DuckDB timeout interruption errors', async () => {
    storeState.languagePreference = 'en-US';
    storeState.connections[0].config.type = 'duckdb';
    storeState.connections[0].config.database = 'main';
    backendApp.DBGetColumns.mockResolvedValue({
      success: true,
      data: [{ name: 'ID', key: '' }, { name: 'NAME', key: '' }],
    });
    backendApp.DBQuery.mockResolvedValue({
      success: false,
      message: 'context deadline exceeded INTERRUPT Error: Interrupted!',
      fields: [],
      data: [],
    });

    const renderer = await renderAndReload(createTab({ id: 'tab-duckdb-timeout', dbName: 'main', tableName: 'events', title: 'events' }));

    expect(messageApi.error).toHaveBeenCalledWith('DuckDB query exceeded the connection timeout and was interrupted. Increase the connection timeout, or reduce the sort/filter scope and retry.');
    expect(storeState.addSqlLog.mock.calls.some((call: any[]) => String(call[0]?.message || '').includes('context deadline exceeded'))).toBe(true);
    renderer.unmount();
  });

  it.each([
    [
      'zh-TW',
      '資料庫連線逾時：mysql 127.0.0.1:3306/crm：網路逾時',
      '查詢超過連線逾時時間，已中斷。請調高連線逾時時間，或縮小查詢範圍後再試。',
    ],
    [
      'ja-JP',
      'データベース接続がタイムアウトしました: mysql 127.0.0.1:3306/crm: ネットワークタイムアウト',
      'クエリが接続タイムアウトを超えたため中断されました。接続タイムアウトを延長するか、クエリ範囲を絞って再試行してください。',
    ],
    [
      'de-DE',
      'Zeitüberschreitung bei der Datenbankverbindung: mysql 127.0.0.1:3306/crm: Netzwerk-Timeout',
      'Die Abfrage hat das Verbindungstimeout überschritten und wurde unterbrochen. Erhöhen Sie das Verbindungstimeout oder verkleinern Sie den Abfragebereich und versuchen Sie es erneut.',
    ],
    [
      'ru-RU',
      'Тайм-аут подключения к базе данных: mysql 127.0.0.1:3306/crm: тайм-аут сети',
      'Запрос превысил тайм-аут подключения и был прерван. Увеличьте тайм-аут подключения или сократите область запроса и повторите попытку.',
    ],
  ])('maps localized connection-timeout wrappers to viewer timeout copy for %s', async (locale, backendMessage, expectedMessage) => {
    storeState.languagePreference = locale;
    storeState.connections[0].config.type = 'mysql';
    storeState.connections[0].config.database = 'crm';
    backendApp.DBGetColumns.mockResolvedValue({
      success: true,
      data: [{ name: 'ID', key: '' }, { name: 'NAME', key: '' }],
    });
    backendApp.DBQuery.mockResolvedValue({
      success: false,
      message: backendMessage,
      fields: [],
      data: [],
    });

    const renderer = await renderAndReload(createTab({ id: `tab-timeout-${locale}`, dbName: 'crm', tableName: 'orders', title: 'orders' }));

    expect(messageApi.error).toHaveBeenCalledWith(expectedMessage);
    expect(storeState.addSqlLog.mock.calls.some((call: any[]) => String(call[0]?.message || '').includes(backendMessage))).toBe(true);
    renderer.unmount();
  });

  it('falls back to all-columns editing when no safe locator exists', async () => {
    storeState.languagePreference = 'en-US';
    storeState.connections[0].config.type = 'mysql';
    storeState.connections[0].config.database = 'main';
    backendApp.DBGetColumns.mockResolvedValue({
      success: true,
      data: [{ name: 'ID', key: '' }, { name: 'NAME', key: '' }],
    });

    const renderer = await renderAndReload(createTab({ dbName: 'main', tableName: 'users', title: 'users' }));

    expect(dataGridState.latestProps?.pkColumns).toEqual([]);
    expect(dataGridState.latestProps?.editLocator).toMatchObject({
      strategy: 'all-columns',
      columns: ['ID', 'NAME'],
      readOnly: false,
      reason: 'No primary key or unique index was detected, so rows will be located by matching all columns. Edit with care.',
    });
    expect(dataGridState.latestProps?.readOnly).toBe(false);
    expect(messageApi.info).toHaveBeenCalledWith('No primary key or unique index was detected, so rows will be located by matching all columns. Edit with care.');
    renderer.unmount();
  });
});
