import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  resetDataGridDdlViewSharedStateForTests,
  useDataGridDdlView,
} from './useDataGridDdlView';

const backendApp = vi.hoisted(() => ({
  DBShowCreateTable: vi.fn(),
}));

vi.mock('../../wailsjs/go/app/App', () => backendApp);

type HookProps = Partial<Parameters<typeof useDataGridDdlView>[0]>;

describe('useDataGridDdlView initialViewMode handling', () => {
  let controller: ReturnType<typeof useDataGridDdlView> | null = null;
  let renderer: ReactTestRenderer | null = null;
  const messageApi = { error: vi.fn() };

  const Harness = (props: HookProps) => {
    controller = useDataGridDdlView({
      canViewDdl: true,
      currentConnConfig: { type: 'mysql', host: '127.0.0.1', port: 3306 },
      dbName: 'app',
      tableName: 'orders',
      dbType: 'mysql',
      isActive: true,
      cellEditMode: false,
      selectedRowKeys: [],
      mergedDisplayDataRef: { current: [] },
      rowKeyStr: (key) => String(key),
      closeCellEditModeRef: { current: vi.fn() },
      setTextRecordIndex: vi.fn(),
      messageApi,
      ...props,
    });
    return null;
  };

  const buildElement = (overrides: HookProps = {}) => <Harness {...overrides} />;

  const renderHook = async (overrides: HookProps = {}) => {
    await act(async () => {
      renderer = create(buildElement(overrides));
    });
  };

  const updateHook = async (overrides: HookProps = {}) => {
    await act(async () => {
      renderer?.update(buildElement(overrides));
    });
  };

  beforeEach(() => {
    controller = null;
    renderer = null;
    messageApi.error.mockReset();
    backendApp.DBShowCreateTable.mockReset();
    resetDataGridDdlViewSharedStateForTests();
  });

  afterEach(() => {
    act(() => {
      renderer?.unmount();
    });
    resetDataGridDdlViewSharedStateForTests();
  });

  it('opens DDL immediately on initial mount with initialViewMode="ddl" instead of toggling to table data', async () => {
    backendApp.DBShowCreateTable.mockResolvedValue({
      success: true,
      data: 'CREATE TABLE orders (id bigint primary key)',
    });

    await renderHook({
      initialViewMode: 'ddl',
      initialViewModeRequestId: 'single-click-1',
    });

    expect(controller?.viewMode).toBe('ddl');
    expect(backendApp.DBShowCreateTable).toHaveBeenCalledTimes(1);
    expect(controller?.ddlText).toContain('CREATE TABLE orders');
  });

  it('keeps DDL open on repeated initialViewMode="ddl" requests while still allowing toolbar toggle close', async () => {
    backendApp.DBShowCreateTable.mockResolvedValue({
      success: true,
      data: 'CREATE TABLE orders (id bigint primary key)',
    });

    await renderHook({
      initialViewMode: 'ddl',
      initialViewModeRequestId: 'req-1',
    });
    expect(controller?.viewMode).toBe('ddl');
    expect(backendApp.DBShowCreateTable).toHaveBeenCalledTimes(1);

    await updateHook({
      initialViewMode: 'ddl',
      initialViewModeRequestId: 'req-2',
    });
    expect(controller?.viewMode).toBe('ddl');
    expect(backendApp.DBShowCreateTable).toHaveBeenCalledTimes(1);

    await act(async () => {
      controller?.handleViewModeChange('ddl');
    });
    expect(controller?.viewMode).toBe('table');
  });

  it('switches from DDL to fields or local table view on explicit requests', async () => {
    backendApp.DBShowCreateTable.mockResolvedValue({
      success: true,
      data: 'CREATE TABLE orders (id bigint primary key)',
    });

    await renderHook({
      initialViewMode: 'ddl',
      initialViewModeRequestId: 'req-ddl',
    });
    expect(controller?.viewMode).toBe('ddl');

    await updateHook({
      initialViewMode: 'table',
      initialViewModeRequestId: 'req-local-data',
      initialViewModeScope: 'local',
    });
    expect(controller?.viewMode).toBe('table');

    await updateHook({
      initialViewMode: 'fields',
      initialViewModeRequestId: 'req-fields',
    });
    expect(controller?.viewMode).toBe('fields');
  });

  it('does not fetch DDL when mounting directly into fields even if shared DDL view was previously open', async () => {
    backendApp.DBShowCreateTable.mockResolvedValue({
      success: true,
      data: 'CREATE TABLE orders (id bigint primary key)',
    });

    await renderHook({
      tableName: 'orders',
      initialViewMode: 'ddl',
      initialViewModeRequestId: 'req-orders-ddl',
    });
    expect(controller?.viewMode).toBe('ddl');
    expect(backendApp.DBShowCreateTable).toHaveBeenCalledTimes(1);

    act(() => {
      renderer?.unmount();
      renderer = null;
    });
    backendApp.DBShowCreateTable.mockClear();

    await renderHook({
      tableName: 'users',
      initialViewMode: 'fields',
      initialViewModeRequestId: 'req-users-design',
    });

    expect(controller?.viewMode).toBe('fields');
    expect(backendApp.DBShowCreateTable).not.toHaveBeenCalled();
  });

  it('does not leak shared DDL state to subsequent tables when opened with local DDL scope', async () => {
    backendApp.DBShowCreateTable.mockResolvedValue({
      success: true,
      data: 'CREATE TABLE orders (id bigint primary key)',
    });

    await renderHook({
      tableName: 'orders',
      initialViewMode: 'ddl',
      initialViewModeRequestId: 'req-local-ddl-1',
      initialViewModeScope: 'local',
    });
    expect(controller?.viewMode).toBe('ddl');
    expect(backendApp.DBShowCreateTable).toHaveBeenCalledTimes(1);

    act(() => {
      renderer?.unmount();
      renderer = null;
    });
    backendApp.DBShowCreateTable.mockClear();

    await renderHook({
      tableName: 'users',
      initialViewMode: undefined,
      initialViewModeRequestId: undefined,
      initialViewModeScope: undefined,
    });

    expect(controller?.viewMode).toBe('table');
    expect(backendApp.DBShowCreateTable).not.toHaveBeenCalled();
  });
});
