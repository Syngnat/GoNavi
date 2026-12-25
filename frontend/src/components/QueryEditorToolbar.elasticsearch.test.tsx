import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import QueryEditorToolbar from './QueryEditorToolbar';

const antdState = vi.hoisted(() => ({
  buttonProps: [] as any[],
  dropdownProps: [] as any[],
  selectProps: [] as any[],
  treeSelectProps: [] as any[],
  transactionProps: [] as any[],
}));

vi.mock('antd', () => ({
  Button: (props: any) => {
    antdState.buttonProps.push(props);
    return (
      <button type="button" aria-label={props['aria-label']} onClick={props.onClick}>
        {props.children}
      </button>
    );
  },
  Dropdown: (props: any) => {
    antdState.dropdownProps.push(props);
    return <div data-dropdown>{props.children}</div>;
  },
  Select: (props: any) => {
    antdState.selectProps.push(props);
    return <div data-select={props.className}>{props.placeholder}</div>;
  },
  TreeSelect: (props: any) => {
    antdState.treeSelectProps.push(props);
    return <div data-tree-select={props.className}>{props.placeholder}</div>;
  },
  // 「最大返回行数」选择器的下拉内嵌自定义输入框；本 mock 不透传 popupRender，
  // 只保证 Input 可被解析，避免引入该组件后整份用例挂在未定义导出上。
  Input: (props: any) => <input data-input value={props.value ?? ''} readOnly />,
  Tooltip: ({ children }: any) => <>{children}</>,
}));

vi.mock('./data-sync/DataSyncConnectionTreeSelect', async (importOriginal) => {
  const original = await importOriginal<typeof import('./data-sync/DataSyncConnectionTreeSelect')>();
  return {
    ...original,
    BrowserSafeTreeSelect: (props: any) => {
      antdState.treeSelectProps.push(props);
      return <div data-tree-select={props.className}>{props.placeholder}</div>;
    },
  };
});

vi.mock('@ant-design/icons', () => {
  const Icon = () => <span />;
  return {
    BugOutlined: Icon,
    BulbOutlined: Icon,
    CheckOutlined: Icon,
    DatabaseOutlined: Icon,
    DiffOutlined: Icon,
    DownOutlined: Icon,
    EyeInvisibleOutlined: Icon,
    EyeOutlined: Icon,
    EllipsisOutlined: Icon,
    FileTextOutlined: Icon,
    FolderOutlined: Icon,
    FormatPainterOutlined: Icon,
    LoadingOutlined: Icon,
    PlayCircleOutlined: Icon,
    RobotOutlined: Icon,
    SearchOutlined: Icon,
    SaveOutlined: Icon,
    SettingOutlined: Icon,
    StopOutlined: Icon,
    ThunderboltOutlined: Icon,
  };
});

vi.mock('../i18n', () => ({
  t: (key: string) => key,
}));

vi.mock('../i18n/provider', () => ({
  useOptionalI18n: () => ({ t: (key: string) => key }),
}));

vi.mock('./QueryEditorTransactionSettings', () => ({
  default: (props: any) => {
    antdState.transactionProps.push(props);
    return <div data-transaction-settings />;
  },
}));

const disabledShortcut = { enabled: false, combo: '' };

const buildProps = (overrides: Record<string, unknown> = {}) => ({
  currentConnectionId: 'es-1',
  currentDb: 'events',
  queryCapableConnections: [{ id: 'es-1', name: 'Elasticsearch', config: { type: 'elasticsearch' } } as any],
  dbList: ['events', 'logs'],
  sqlEditorCommitMode: 'manual' as const,
  sqlEditorAutoCommitDelayMs: 0,
  pendingTransactionToolbar: <span>pending transaction</span>,
  runQueryShortcutBinding: disabledShortcut,
  saveQueryShortcutBinding: disabledShortcut,
  formatSqlShortcutBinding: disabledShortcut,
  triggerSqlAiCompletionShortcutBinding: disabledShortcut,
  toggleQueryResultsPanelShortcutBinding: disabledShortcut,
  activeShortcutPlatform: 'windows' as const,
  isResultPanelVisible: true,
  showSqlExecutionLog: true,
  wordWrapEnabled: false,
  loading: false,
  saveMoreMenuItems: [{ key: 'save-file', label: 'save file' }],
  formatSettingsMenu: [{ key: 'format-setting', label: 'format setting' }],
  onConnectionChange: vi.fn(),
  onDatabaseChange: vi.fn(),
  onMaxRowsChange: vi.fn(),
  onCommitModeChange: vi.fn(),
  onAutoCommitDelayMsChange: vi.fn(),
  onCaptureEditorCursorPosition: vi.fn(),
  onRun: vi.fn(),
  onCancel: vi.fn(),
  onQuickSave: vi.fn(),
  onFindInEditor: vi.fn(),
  onToggleWordWrap: vi.fn(),
  onFormat: vi.fn(),
  onTriggerSqlAiCompletion: vi.fn(),
  onToggleResultPanelVisibility: vi.fn(),
  onToggleSqlExecutionLog: vi.fn(),
  onAIAction: vi.fn(),
  ...overrides,
});

const menuKeys = (): string[] => antdState.dropdownProps.flatMap((props) => (
  (props.menu?.items || []).flatMap((item: any) => item?.key ? [String(item.key)] : [])
));

const menuItems = (): any[] => antdState.dropdownProps.flatMap((props) => props.menu?.items || []);

const formatDropdown = () => [...antdState.dropdownProps]
  .reverse()
  .find((props) => props.menu?.selectable === true);

const findMenuItem = (key: string): any => {
  const visit = (items: any[]): any => {
    for (const item of items) {
      if (item?.key === key) return item;
      const child = Array.isArray(item?.children) ? visit(item.children) : undefined;
      if (child) return child;
    }
    return undefined;
  };
  return visit(formatDropdown()?.menu?.items || []);
};

const buttonByLabel = (label: string) => [...antdState.buttonProps]
  .reverse()
  .find((props) => props['aria-label'] === label);

describe('QueryEditorToolbar Elasticsearch mode', () => {
  let renderer: ReactTestRenderer | null = null;

  beforeEach(() => {
    renderer?.unmount();
    renderer = null;
    antdState.buttonProps = [];
    antdState.dropdownProps = [];
    antdState.selectProps = [];
    antdState.treeSelectProps = [];
    antdState.transactionProps = [];
  });

  it('shows ES request actions and hides SQL-only controls', () => {
    const onRun = vi.fn();
    const onRunAll = vi.fn();
    const templateMenuItems = [{ key: 'match_all', label: 'match all' }];

    act(() => {
      renderer = create(<QueryEditorToolbar {...buildProps({
        editorMode: 'elasticsearch',
        onRun,
        onRunAll,
        templateMenuItems,
      })} />);
    });

    expect(antdState.treeSelectProps).toHaveLength(1);
    expect(antdState.selectProps).toHaveLength(1);
    expect(antdState.selectProps[0]).toMatchObject({
      placeholder: 'query_editor.elasticsearch.placeholder.index_optional',
      allowClear: true,
    });
    expect(antdState.transactionProps).toHaveLength(0);
    expect(menuKeys()).toEqual(expect.arrayContaining(['match_all', 'ai-generate']));
    expect(menuKeys()).not.toEqual(expect.arrayContaining([
      'ai-inline-completion',
      'save-file',
      'format-setting',
    ]));

    const labels = antdState.buttonProps.map((props) => props['aria-label']).filter(Boolean);
    expect(labels).toEqual(expect.arrayContaining([
      'query_editor.elasticsearch.action.templates',
      'query_editor.elasticsearch.action.run_current',
      'query_editor.elasticsearch.action.run_all',
      'query_editor.action.save',
      'query_editor.elasticsearch.action.ai',
      'query_editor.elasticsearch.action.format',
    ]));
    expect(labels).not.toEqual(expect.arrayContaining([
      'query_editor.action.more',
      'query_editor.action.find_in_editor',
      'query_editor.action.format_sql',
      'app.shortcuts.action.triggerSqlAiCompletion.label',
    ]));
    expect(JSON.stringify(renderer?.toJSON())).not.toContain('pending transaction');

    act(() => {
      buttonByLabel('query_editor.elasticsearch.action.run_current')?.onClick();
      buttonByLabel('query_editor.elasticsearch.action.run_all')?.onClick();
    });
    expect(onRun).toHaveBeenCalledTimes(1);
    expect(onRunAll).toHaveBeenCalledTimes(1);
  });

  it('keeps the existing SQL toolbar when editorMode is omitted', () => {
    act(() => {
      renderer = create(<QueryEditorToolbar {...buildProps()} />);
    });

    expect(antdState.treeSelectProps).toHaveLength(1);
    expect(antdState.selectProps).toHaveLength(1);
    expect(antdState.transactionProps).toHaveLength(1);
    expect(menuKeys()).toEqual(expect.arrayContaining([
      'ai-inline-completion',
      'save-file',
      'format-setting',
    ]));
    expect(buttonByLabel('query_editor.action.run')).toBeDefined();
    expect(buttonByLabel('query_editor.action.more')).toBeDefined();
    expect(buttonByLabel('query_editor.elasticsearch.action.run_all')).toBeUndefined();
    expect(JSON.stringify(renderer?.toJSON())).toContain('pending transaction');
  });

  it('uses dividers instead of group headings and supplies icons for SQL action items', () => {
    act(() => {
      renderer = create(<QueryEditorToolbar {...buildProps()} />);
    });

    const items = menuItems();
    expect(items.some((item) => item?.type === 'group')).toBe(false);
    expect(items.some((item) => item?.type === 'divider')).toBe(true);
    expect(items.filter((item) => item?.key).every((item) => item.icon)).toBe(true);
  });

  it('marks the active keyword case in the format menu', () => {
    act(() => {
      renderer = create(<QueryEditorToolbar {...buildProps({
        formatSettingsMenu: [
          {
            type: 'group',
            key: 'format-actions',
            children: [
              { key: 'upper', label: 'upper' },
              { key: 'lower', label: 'lower' },
            ],
          },
        ],
        formatSettingsSelectedKeys: ['upper'],
      })} />);
    });

    expect(formatDropdown()?.menu).toMatchObject({
      selectable: true,
      selectedKeys: ['upper'],
    });
    expect(formatDropdown()?.popupMotion).toEqual({
      motionName: 'ant-slide-up',
      motionDeadline: 500,
    });
    expect(findMenuItem('upper').extra.props).toMatchObject({
      'aria-label': 'selected',
    });
    expect(findMenuItem('lower').extra).toBeUndefined();

    act(() => {
      renderer?.update(<QueryEditorToolbar {...buildProps({
        formatSettingsMenu: [
          {
            type: 'group',
            key: 'format-actions',
            children: [
              { key: 'upper', label: 'upper' },
              { key: 'lower', label: 'lower' },
            ],
          },
        ],
        formatSettingsSelectedKeys: ['lower'],
      })} />);
    });

    expect(formatDropdown()?.menu).toMatchObject({
      selectable: true,
      selectedKeys: ['lower'],
    });
    expect(findMenuItem('upper').extra).toBeUndefined();
    expect(findMenuItem('lower').extra.props).toMatchObject({
      'aria-label': 'selected',
    });
  });

  it('renders a split chevron dropdown beside the format button when formatOptionsMenu is provided', () => {
    act(() => {
      renderer = create(<QueryEditorToolbar {...buildProps({
        formatOptionsMenu: [
          {
            type: 'group',
            key: 'format-style',
            children: [
              { key: 'style:datagrip', label: 'DataGrip' },
              { key: 'style:standard', label: 'Standard' },
            ],
          },
          {
            type: 'group',
            key: 'format-actions',
            children: [
              { key: 'upper', label: 'upper' },
              { key: 'lower', label: 'lower' },
            ],
          },
        ],
        formatSettingsMenu: [
          {
            type: 'group',
            key: 'format-settings',
            children: [
              { key: 'snippet-settings', label: 'snippets' },
            ],
          },
        ],
        formatSettingsSelectedKeys: ['style:datagrip', 'upper'],
      })} />);
    });

    const splitContainer = renderer?.root.findAllByType('div').filter(
      (node) => typeof node.props.className === 'string' && node.props.className.includes('gn-v2-query-toolbar-format-split'),
    ) ?? [];
    expect(splitContainer).toHaveLength(1);

    const toggleButtons = antdState.buttonProps.filter(
      (props) => typeof props.className === 'string' && props.className.includes('gn-v2-query-toolbar-format-toggle'),
    );
    expect(toggleButtons).toHaveLength(1);

    const formatOptionsDropdown = antdState.dropdownProps.find((props) =>
      Array.isArray(props.menu?.items)
      && props.menu.items.some((item: { key?: string }) => item?.key === 'style:datagrip'),
    );
    expect(formatOptionsDropdown).toBeDefined();
    expect(formatOptionsDropdown?.menu).toMatchObject({
      selectable: true,
      multiple: true,
      selectedKeys: ['style:datagrip', 'upper'],
    });

    const settingsDropdown = antdState.dropdownProps.find((props) =>
      Array.isArray(props.menu?.items)
      && props.menu.items.some((item: { key?: string }) => item?.key === 'snippet-settings'),
    );
    expect(settingsDropdown).toBeDefined();
    expect(settingsDropdown?.menu.selectedKeys).toBeUndefined();
  });

  it('shows a searchable schema selector for PostgreSQL query contexts', () => {
    const onSchemaChange = vi.fn();

    act(() => {
      renderer = create(<QueryEditorToolbar {...buildProps({
        currentConnectionId: 'pg-1',
        currentDb: 'analytics',
        queryCapableConnections: [{
          id: 'pg-1',
          name: 'PostgreSQL',
          config: { type: 'postgres' },
        } as any],
        schemaSelect: {
          value: 'sales',
          options: ['public', 'sales'],
          loading: false,
          disabled: false,
          onChange: onSchemaChange,
        },
      })} />);
    });

    expect(antdState.treeSelectProps).toHaveLength(1);
    expect(antdState.selectProps).toHaveLength(2);
    expect(antdState.selectProps[1]).toMatchObject({
      className: expect.stringContaining('gn-v2-query-toolbar-schema-select'),
      value: 'sales',
      loading: false,
      disabled: false,
      showSearch: true,
      options: [
        { label: 'public', value: 'public' },
        { label: 'sales', value: 'sales' },
      ],
    });

    act(() => {
      antdState.selectProps[1].onChange('public');
    });
    expect(onSchemaChange).toHaveBeenCalledWith('public');
  });

  it('orders connection options by the sidebar group tree and connection sort mode', () => {
    act(() => {
      renderer = create(<QueryEditorToolbar {...buildProps({
        currentConnectionId: 'prod-api',
        queryCapableConnections: [
          { id: 'dev-db', name: 'Dev DB', config: { type: 'mysql' } },
          { id: 'prod-api', name: 'Prod API', config: { type: 'mysql' } },
          { id: 'prod-db', name: 'Prod DB', config: { type: 'postgres' } },
          { id: 'prod-warehouse', name: 'Prod Warehouse', config: { type: 'mysql' } },
          { id: 'local', name: 'Local', config: { type: 'sqlite' } },
        ] as any[],
        connectionTags: [
          {
            id: 'prod',
            name: 'Production',
            connectionIds: ['prod-api', 'prod-warehouse'],
            childOrder: ['connection:prod-warehouse', 'tag:prod-databases', 'connection:prod-api'],
            connectionSortMode: 'createdAt',
          },
          {
            id: 'prod-databases',
            name: 'Databases',
            parentTagId: 'prod',
            connectionIds: ['prod-db'],
            childOrder: ['connection:prod-db'],
          },
          {
            id: 'dev',
            name: 'Development',
            connectionIds: ['dev-db'],
            childOrder: ['connection:dev-db'],
          },
        ],
        sidebarRootOrder: ['tag:prod', 'connection:local', 'tag:dev'],
      } as any)} />);
    });

    const collectLeafIds = (nodes: any[]): string[] => nodes.flatMap((node) => (
      node.children?.length ? collectLeafIds(node.children) : [String(node.value).replace(/^connection:/, '')]
    ));
    const connectionTreeProps = antdState.treeSelectProps[0];
    expect(connectionTreeProps.popupMatchSelectWidth).toBe(false);
    expect(connectionTreeProps.treeData.map((node: any) => node.value)).toEqual([
      'group:prod',
      'connection:local',
      'group:dev',
    ]);
    expect(collectLeafIds(connectionTreeProps.treeData)).toEqual([
      'prod-api',
      'prod-db',
      'prod-warehouse',
      'local',
      'dev-db',
    ]);
  });

  it('disables SQL connection context selectors while the transaction context is locked', () => {
    act(() => {
      renderer = create(<QueryEditorToolbar {...buildProps({
        contextSelectionDisabled: true,
      })} />);
    });

    expect(antdState.treeSelectProps[0]).toMatchObject({ disabled: true });
    expect(antdState.selectProps[0]).toMatchObject({ disabled: true });
    expect(antdState.selectProps[1]?.disabled).not.toBe(true);
  });

  it('shows a working stop action while an ES request is running', () => {
    const onCancel = vi.fn();
    const onRun = vi.fn();
    act(() => {
      renderer = create(<QueryEditorToolbar {...buildProps({
        editorMode: 'elasticsearch',
        loading: true,
        onCancel,
        onRun,
      })} />);
    });

    const stopButtons = antdState.buttonProps.filter((props) => props['aria-label'] === 'query_editor.action.stop');
    expect(stopButtons).toHaveLength(1);
    expect(stopButtons[0].className).toContain('gn-v2-query-toolbar-run-action');
    expect(stopButtons[0].className).not.toContain('gn-v2-query-toolbar-stop-action');
    expect(stopButtons[0].loading).toBeUndefined();
    expect(stopButtons[0].disabled).toBe(false);
    expect(buttonByLabel('query_editor.elasticsearch.action.run_current')).toBeUndefined();

    act(() => {
      stopButtons[0].onClick();
    });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onRun).not.toHaveBeenCalled();
    expect(antdState.treeSelectProps).toHaveLength(1);
    expect(antdState.treeSelectProps[0]).toMatchObject({ disabled: true });
    expect(antdState.selectProps).toHaveLength(1);
    expect(antdState.selectProps.every((props) => props.disabled === true)).toBe(true);
  });

  it('turns the spinning SQL run button into stop without adding a second control', () => {
    const onCancel = vi.fn();
    const onRun = vi.fn();
    act(() => {
      renderer = create(<QueryEditorToolbar {...buildProps({
        loading: true,
        runDisabled: true,
        onCancel,
        onRun,
      })} />);
    });

    const stopButtons = antdState.buttonProps.filter((props) => props['aria-label'] === 'query_editor.action.stop');
    expect(stopButtons).toHaveLength(1);
    expect(stopButtons[0].className).toContain('gn-v2-query-toolbar-run-action');
    expect(stopButtons[0].disabled).toBe(false);
    expect(buttonByLabel('query_editor.action.run')).toBeUndefined();

    act(() => {
      stopButtons[0].onClick();
    });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onRun).not.toHaveBeenCalled();
  });
});
