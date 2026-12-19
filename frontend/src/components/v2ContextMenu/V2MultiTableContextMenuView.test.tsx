/** @vitest-environment jsdom */
import React from 'react';
import { create, act } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

import { t } from '../../i18n';
import { V2MultiTableContextMenuView } from './V2MultiTableContextMenuView';

// 多表菜单保留批量语义的复制/维护/批量动作：设计表、DDL 等单对象能力不应出现，
// 重命名则走批量弹窗。action 挂在按钮的
// onClick 闭包里，用逐项点击 + mock 回调断言动作序列。

const findMenuButtons = (renderer: any) => renderer.root.findAll(
  (node: any) => typeof node.props?.className === 'string'
    && node.props.className.split(' ').includes('gn-v2-context-menu-item'),
);

const findSectionTitles = (renderer: any) => renderer.root.findAll(
  (node: any) => typeof node.props?.className === 'string'
    && node.props.className.split(' ').includes('gn-v2-context-menu-section-title'),
).map((node: any) => node.children.join(''));

const clickAll = (renderer: any) => {
  findMenuButtons(renderer).forEach((button: any) => {
    act(() => { button.props.onClick({ preventDefault: () => {}, stopPropagation: () => {} }); });
  });
};

describe('V2MultiTableContextMenuView', () => {
  it('显示复制和维护分组，并保留批量动作和危险动作', () => {
    const onAction = vi.fn();
    const renderer = create(
      <V2MultiTableContextMenuView tableNames={['a', 'b', 'c']} onAction={onAction} />,
    );
    const buttons0 = findMenuButtons(renderer);
    expect(buttons0.length).toBe(10);
    expect(findSectionTitles(renderer)).toEqual([
      t('sidebar.v2_table_menu.copy_section'),
      t('sidebar.v2_table_menu.maintenance_section'),
      t('sidebar.menu.export_table_data'),
      t('sidebar.menu.danger_operations'),
    ]);
    clickAll(renderer);
    const actions = onAction.mock.calls.map(([action]) => action);
    expect(actions).toEqual([
      'open-data',
      'copy-table-name',
      'copy-structure',
      'copy-insert',
      'rename-table',
      'backup-table',
      'refresh-stats',
      'batch-tables',
      'truncate-table',
      'drop-table',
    ]);
    expect(actions).not.toContain('design-table');
  });

  it('支持复制表结构和数据时在复制分组中显示该项', () => {
    const onAction = vi.fn();
    const renderer = create(
      <V2MultiTableContextMenuView
        tableNames={['a', 'b']}
        supportsCopyTable
        onAction={onAction}
      />,
    );
    clickAll(renderer);
    const actions = onAction.mock.calls.map(([action]) => action);
    expect(actions).toEqual([
      'open-data',
      'copy-table-name',
      'copy-structure',
      'copy-table',
      'copy-insert',
      'rename-table',
      'backup-table',
      'refresh-stats',
      'batch-tables',
      'truncate-table',
      'drop-table',
    ]);
  });

  it('能力开关关闭时隐藏对应的复制、维护和批量入口', () => {
    const onAction = vi.fn();
    const renderer = create(
      <V2MultiTableContextMenuView
        tableNames={['a', 'b']}
        supportsTruncate={false}
        supportsBatchTables={false}
        supportsCopyStructure={false}
        supportsSqlExport={false}
        supportsRefreshStats={false}
        onAction={onAction}
      />,
    );
    const buttons0 = findMenuButtons(renderer);
    expect(buttons0.length).toBe(4);
    clickAll(renderer);
    const actions = onAction.mock.calls.map(([action]) => action);
    expect(actions).toEqual(['open-data', 'copy-table-name', 'rename-table', 'drop-table']);
  });

  it('支持批量清空，并可隐藏表概览不支持的单项动作', () => {
    const onAction = vi.fn();
    const renderer = create(
      <V2MultiTableContextMenuView
        tableNames={['a', 'b']}
        supportsOpenData={false}
        supportsCopyTableName={false}
        supportsCopyStructure={false}
        supportsSqlExport={false}
        supportsRename={false}
        supportsRefreshStats={false}
        supportsBatchTables={false}
        supportsClear
        onAction={onAction}
      />,
    );
    clickAll(renderer);
    const actions = onAction.mock.calls.map(([action]) => action);
    expect(actions).toEqual(['truncate-table', 'clear-table', 'drop-table']);
  });
});
