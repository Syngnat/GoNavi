import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DataGrid, { GONAVI_ROW_KEY } from './DataGrid';
import type { DataGridColumnFilterConfig } from './DataGridColumnTitle';
import DataGridToolbarFrame from './DataGridToolbarFrame';
import { t } from '../i18n';
import { backendApp, messageApi, storeState, testRenderState } from './dataGridDdlTestState';
import { createRenderedCellTarget, findButton, waitForEffects } from './dataGridDdlTestHelpers';
import { setUpDataGridDdlTest, tearDownDataGridDdlTest } from './dataGridDdlTestHooks';

vi.mock('../store', async () => (await import('./dataGridDdlTestState')).mockModule1());
vi.mock('../../wailsjs/go/app/App', async () => (await import('./dataGridDdlTestState')).mockModule2());
vi.mock('../../wailsjs/runtime/runtime', async () => (await import('./dataGridDdlTestState')).mockModule3());
vi.mock('react-dom', async () => (await import('./dataGridDdlTestState')).mockModule4());
vi.mock('@monaco-editor/react', async () => (await import('./dataGridDdlTestState')).mockModule5());
vi.mock('./ImportPreviewModal', async () => (await import('./dataGridDdlTestState')).mockModule6());
vi.mock('./TableDesigner', async () => (await import('./dataGridDdlTestState')).mockModule7());
vi.mock('@ant-design/icons', async () => (await import('./dataGridDdlTestState')).mockModule8());
vi.mock('@dnd-kit/core', async () => (await import('./dataGridDdlTestState')).mockModule9());
vi.mock('@dnd-kit/sortable', async () => (await import('./dataGridDdlTestState')).mockModule10());
vi.mock('@dnd-kit/utilities', async () => (await import('./dataGridDdlTestState')).mockModule11());
vi.mock('antd', async () => (await import('./dataGridDdlTestState')).mockModule12());

describe('DataGrid context-menu NULL on columns with surrounding spaces', () => {
  let renderer: ReactTestRenderer;
  const toolbar = () => renderer.root.findByType(DataGridToolbarFrame).props;

  beforeEach(() => {
    setUpDataGridDdlTest();
    messageApi.error.mockClear();
  });

  const renderGrid = async (
    type = 'sqlite',
    exportScope: 'table' | 'queryResult' = 'table',
    objectType: 'table' | 'view' = 'table',
    onlyPadded = false,
  ) => {
    storeState.connections[0].config.type = type;
    const columns = [
      { name: 'id', type: 'INTEGER', key: 'PRI' },
      ...(onlyPadded ? [] : [{ name: 'code', type: 'INTEGER' }]),
      { name: ' code ', type: 'TEXT' },
    ];
    backendApp.DBGetColumns.mockResolvedValue({ success: true, data: columns });
    backendApp.PreviewChanges.mockResolvedValue({ success: true, data: { inserts: [], updates: [], deletes: [] } });
    backendApp.ApplyChanges.mockResolvedValue({ success: true, data: { inserts: [], updates: [], deletes: [] } });
    const rows = [
      { [GONAVI_ROW_KEY]: 'row-1', id: 1, ...(onlyPadded ? {} : { code: 'A123' }), ' code ': 'B456' },
      { [GONAVI_ROW_KEY]: 'row-2', id: 2, ...(onlyPadded ? {} : { code: 'A789' }), ' code ': 'B012' },
    ];
    const onApplyFilter = vi.fn();
    await act(async () => {
      renderer = create(
        <DataGrid
          data={rows}
          columnNames={columns.map(({ name }) => name)}
          loading={false}
          tableName="demo"
          exportScope={exportScope}
          objectType={objectType}
          dbName="main"
          connectionId="conn-1"
          pkColumns={['id']}
          onApplyFilter={onApplyFilter}
        />,
      );
    });
    await waitForEffects();
    return onApplyFilter;
  };

  afterEach(() => {
    act(() => { renderer?.unmount(); });
    tearDownDataGridDdlTest();
  });

  const column = (name: string) => testRenderState.latestColumns.find((item) => item.key === name);
  const clickAction = async (name: string, selected: boolean, label: string, selection = name) => {
    if (selected) {
      messageApi.info.mockResolvedValueOnce(undefined);
      await act(async () => { toolbar().onToggleCellEditMode(); });
      await act(async () => {
        const header = column(selection);
        header.onHeaderCell(header).onClickCapture({
          target: { closest: () => null }, preventDefault: vi.fn(), stopPropagation: vi.fn(),
        });
      });
    }
    expect(toolbar().selectedCellsSize).toBe(selected ? 2 : 0);
    const row = testRenderState.latestTableProps.dataSource[0];
    const target = createRenderedCellTarget(row[GONAVI_ROW_KEY], name);
    await act(async () => {
      column(name).onCell(row).onContextMenu({
        currentTarget: target, target, clientX: 120, clientY: 88,
        preventDefault: vi.fn(), stopPropagation: vi.fn(),
      });
    });
    await act(async () => {
      findButton(renderer, label).props.onClick({
        preventDefault: vi.fn(), stopPropagation: vi.fn(),
      });
    });
  };

  const setNull = (name: string) => clickAction(name, false, t('data_grid.batch_fill.set_null'));

  it.each([
    { selected: false, action: 'set_null', clicked: ' code ' },
    { selected: true, action: 'set_null', clicked: ' code ' },
    { selected: true, action: 'set_null_selected', clicked: 'code' },
  ] as const)('previews and saves the exact SQLite column via $action (selected=$selected)', async ({ selected, action, clicked }) => {
    await renderGrid();
    await clickAction(clicked, selected, t(`data_grid.batch_fill.${action}`), ' code ');
    expect.soft(testRenderState.latestTableProps.dataSource).toMatchObject([
      { code: 'A123', ' code ': null },
      { code: 'A789', ' code ': selected ? null : 'B012' },
    ]);
    const updates = [{ keys: { id: 1 }, values: { ' code ': null }, previousValues: { ' code ': 'B456' } }];
    if (selected) updates.push({ keys: { id: 2 }, values: { ' code ': null }, previousValues: { ' code ': 'B012' } });
    await act(async () => { await toolbar().onPreviewChanges(); });
    expect.soft(backendApp.PreviewChanges.mock.calls[0]?.[3].updates).toEqual(updates);
    await act(async () => { await toolbar().onCommit(); });
    expect(backendApp.ApplyChanges).toHaveBeenCalledTimes(1);
    expect(backendApp.ApplyChanges.mock.calls[0][3].updates).toEqual(updates);
  });

  it('keeps both changes and both original values in the same row', async () => {
    await renderGrid();
    await setNull('code');
    await setNull(' code ');
    await act(async () => { await toolbar().onCommit(); });
    expect(backendApp.ApplyChanges.mock.calls[0]?.[3].updates).toEqual([{
      keys: { id: 1 }, values: { code: null, ' code ': null }, previousValues: { code: 'A123', ' code ': 'B456' },
    }]);
  });

  it('undoes just the padded column before saving the other pending edit', async () => {
    await renderGrid();
    await setNull('code');
    await setNull(' code ');
    await clickAction(' code ', false, t('data_grid.context_menu.undo_cell_change'));
    expect(testRenderState.latestTableProps.dataSource[0]).toMatchObject({ code: null, ' code ': 'B456' });
    await act(async () => { await toolbar().onCommit(); });
    expect(backendApp.ApplyChanges.mock.calls[0]?.[3].updates).toEqual([
      { keys: { id: 1 }, values: { code: null }, previousValues: { code: 'A123' } },
    ]);
  });

  it('uses the exact type when normalizing a text edit next to a numeric column', async () => {
    await renderGrid();
    for (const [key, value] of [['code', '42'], [' code ', '0042']]) {
      await clickAction(key, false, t('data_grid.context_menu.edit_cell_in_editor'));
      const editor = renderer.root.findByProps({ 'data-monaco-editor': 'true' });
      await act(async () => { editor.parent!.props.onChange(value); });
      await act(async () => { findButton(renderer, t('common.save')).props.onClick(); });
    }
    await act(async () => { await toolbar().onCommit(); });
    expect(backendApp.ApplyChanges.mock.calls[0]?.[3].updates).toEqual([{
      keys: { id: 1 }, values: { code: 42, ' code ': '0042' }, previousValues: { code: 'A123', ' code ': 'B456' },
    }]);
  });

  const filter = (name: string): DataGridColumnFilterConfig => column(name).title.props.columnFilter;

  it.each([true, false])('applies and clears the exact text filter (only padded = %s)', async (onlyPadded) => {
    const onApplyFilter = await renderGrid('sqlite', 'table', 'table', onlyPadded);
    expect(filter(' code ').defaultOperator).toBe('CONTAINS');
    await act(async () => { filter(' code ').onApply({ op: 'CONTAINS', value: 'B456' }); });
    expect(onApplyFilter).toHaveBeenLastCalledWith([expect.objectContaining({ column: ' code ', value: 'B456' })]);
    expect(filter(' code ')).toMatchObject({ active: true, initialValue: 'B456' });
    if (!onlyPadded) expect(filter('code').active).toBe(false);
    await act(async () => { filter(' code ').onClear(); });
    expect(onApplyFilter).toHaveBeenLastCalledWith([]);
    expect(filter(' code ').active).toBe(false);
  });

  it('keeps the ordinary filter when applying and clearing the padded filter', async () => {
    const onApplyFilter = await renderGrid();
    await act(async () => { filter('code').onApply({ op: '=', value: '42' }); });
    expect(filter(' code ')).toMatchObject({ active: false, initialValue: '' });
    await act(async () => { filter(' code ').onApply({ op: 'CONTAINS', value: 'B' }); });
    expect(filter('code')).toMatchObject({ active: true, initialValue: '42' });
    expect(filter(' code ')).toMatchObject({ active: true, initialValue: 'B' });
    await act(async () => { filter(' code ').onClear(); });
    expect(onApplyFilter).toHaveBeenLastCalledWith([expect.objectContaining({ column: 'code', value: '42' })]);
    expect(filter('code').active).toBe(true);
    expect(filter(' code ').active).toBe(false);
  });

  it.each([
    ['postgres', 'table', 'table'],
    ['sqlite', 'queryResult', 'table'],
    ['sqlite', 'table', 'view'],
  ] as const)('keeps the save guard for %s %s %s', async (type, scope, objectType) => {
    await renderGrid(type, scope, objectType);
    await setNull(' code ');
    await act(async () => { await toolbar().onCommit(); });
    expect(backendApp.ApplyChanges).not.toHaveBeenCalled();
    expect(messageApi.error).toHaveBeenCalledWith(expect.stringContaining('" code "'));
  });

  it.each([false, true])('submits only the clicked ordinary cell (padded column selected = %s)', async (selected) => {
    await renderGrid();
    await clickAction('code', selected, t('data_grid.batch_fill.set_null'), ' code ');
    expect(testRenderState.latestTableProps.dataSource[0]).toMatchObject({ code: null, ' code ': 'B456' });
    await act(async () => { await toolbar().onCommit(); });
    expect(backendApp.ApplyChanges).toHaveBeenCalledTimes(1);
    expect(backendApp.ApplyChanges.mock.calls[0][3].updates).toEqual([
      { keys: { id: 1 }, values: { code: null }, previousValues: { code: 'A123' } },
    ]);
  });
});
