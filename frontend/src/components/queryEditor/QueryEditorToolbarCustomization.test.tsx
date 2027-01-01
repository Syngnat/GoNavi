import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useStore } from '../../store';
import { DEFAULT_APPEARANCE } from '../../store/storeConstants';
import type { ToolbarCustomization } from '../../utils/toolbarButtonConfig';
import QueryEditorToolbar from '../QueryEditorToolbar';
import { QueryEditorToolbarFullscreenAction } from './QueryEditorToolbarFullscreenAction';
import { useQueryEditorFormatting } from './hooks/useQueryEditorFormatting';
import { OPEN_PREFERENCE_PAGE } from '../settings/preferences/preferencePages';

const antdState = vi.hoisted(() => ({
  dropdownProps: [] as Array<{ menu?: { items?: Array<Record<string, unknown>> } }>,
}));

vi.mock('antd', () => ({
  Button: (props: Record<string, unknown>) => (
    <button
      type="button"
      className={typeof props.className === 'string' ? props.className : undefined}
      aria-label={typeof props['aria-label'] === 'string' ? props['aria-label'] : undefined}
      disabled={Boolean(props.disabled)}
      onClick={props.onClick as React.MouseEventHandler<HTMLButtonElement> | undefined}
    >
      {props.children as React.ReactNode}
    </button>
  ),
  Dropdown: (props: Record<string, unknown>) => {
    antdState.dropdownProps.push(props as { menu?: { items?: Array<Record<string, unknown>> } });
    return <div data-dropdown>{props.children as React.ReactNode}</div>;
  },
  Select: (props: Record<string, unknown>) => (
    <div data-select={props.className}>{String(props.placeholder ?? '')}</div>
  ),
  Tooltip: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
  message: { error: vi.fn(), info: vi.fn(), success: vi.fn() },
}));

vi.mock('@ant-design/icons', () => {
  const Icon = () => <span />;
  return {
    BugOutlined: Icon,
    BulbOutlined: Icon,
    CheckOutlined: Icon,
    ClockCircleOutlined: Icon,
    CodeOutlined: Icon,
    DatabaseOutlined: Icon,
    DiffOutlined: Icon,
    EyeInvisibleOutlined: Icon,
    EyeOutlined: Icon,
    FileTextOutlined: Icon,
    HistoryOutlined: Icon,
    KeyOutlined: Icon,
    LoadingOutlined: Icon,
    PlayCircleOutlined: Icon,
    SearchOutlined: Icon,
    SettingOutlined: Icon,
    ThunderboltOutlined: Icon,
    UndoOutlined: Icon,
  };
});

vi.mock('../../i18n', () => ({
  t: (key: string) => key,
}));

vi.mock('../../i18n/provider', () => ({
  useOptionalI18n: () => ({ t: (key: string) => key }),
}));

vi.mock('../QueryEditorTransactionSettings', () => ({
  default: () => <div data-transaction-settings />,
}));

const disabledShortcut = { enabled: false, combo: '' };

const buildToolbarProps = (overrides: Record<string, unknown> = {}) => ({
  currentConnectionId: 'mysql-1',
  currentDb: 'app',
  queryCapableConnections: [{ id: 'mysql-1', name: 'MySQL', config: { type: 'mysql' } } as any],
  dbList: ['app'],
  sqlEditorCommitMode: 'manual' as const,
  sqlEditorAutoCommitDelayMs: 0,
  pendingTransactionToolbar: null,
  runQueryShortcutBinding: disabledShortcut,
  saveQueryShortcutBinding: disabledShortcut,
  formatSqlShortcutBinding: disabledShortcut,
  triggerSqlAiCompletionShortcutBinding: disabledShortcut,
  toggleQueryResultsPanelShortcutBinding: disabledShortcut,
  activeShortcutPlatform: 'mac' as const,
  isResultPanelVisible: true,
  showSqlExecutionLog: true,
  wordWrapEnabled: false,
  loading: false,
  saveMoreMenuItems: [{ key: 'export-sql-file', label: 'export' }],
  analysisMenuItems: [{ key: 'show-query-history', label: 'history' }],
  formatSettingsMenu: [{ key: 'upper', label: 'upper' }],
  formatSettingsSelectedKeys: ['upper'],
  editorFullscreenAction: (
    <QueryEditorToolbarFullscreenAction
      active={false}
      shortcutBinding={disabledShortcut}
      activeShortcutPlatform="mac"
      onToggle={vi.fn()}
    />
  ),
  onConnectionChange: vi.fn(),
  onDatabaseChange: vi.fn(),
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

const setQueryToolbarCustomization = (customization: ToolbarCustomization) => {
  useStore.setState({
    appearance: {
      ...DEFAULT_APPEARANCE,
      queryToolbarCustomization: customization,
    },
  });
};

const getRenderedActionLabels = (renderer: ReactTestRenderer): string[] => {
  const actionsNode = renderer.root.findByProps({ className: 'gn-v2-query-toolbar-actions' });
  return actionsNode
    .findAllByType('button')
    .map((button) => String(button.props['aria-label'] || ''))
    .filter(Boolean);
};

describe('QueryEditorToolbar customization', () => {
  let renderer: ReactTestRenderer | null = null;

  beforeEach(() => {
    antdState.dropdownProps = [];
    useStore.setState({ appearance: { ...DEFAULT_APPEARANCE } });
  });

  afterEach(() => {
    act(() => {
      renderer?.unmount();
    });
    renderer = null;
  });

  it('renders all SQL toolbar actions in default order', () => {
    act(() => {
      renderer = create(<QueryEditorToolbar {...buildToolbarProps()} />);
    });

    expect(getRenderedActionLabels(renderer!)).toEqual([
      'query_editor.action.run',
      'log_panel.title',
      'query_editor.action.save',
      'app.shortcuts.action.triggerSqlAiCompletion.label',
      'AI · query_editor.action.more',
      'query_editor.action.analysis',
      'query_editor.action.more',
      'query_editor.action.find_in_editor',
      'query_editor.action.enable_word_wrap',
      'query_editor.action.format_sql',
      'settings.title',
      'query_editor.action.enter_editor_fullscreen',
    ]);
  });

  it('directly hides selected buttons without folding them into the more menu', () => {
    setQueryToolbarCustomization({
      hidden: ['execution-log', 'find', 'word-wrap', 'fullscreen'],
      order: [],
    });

    act(() => {
      renderer = create(<QueryEditorToolbar {...buildToolbarProps()} />);
    });

    expect(getRenderedActionLabels(renderer!)).toEqual([
      'query_editor.action.run',
      'query_editor.action.save',
      'app.shortcuts.action.triggerSqlAiCompletion.label',
      'AI · query_editor.action.more',
      'query_editor.action.analysis',
      'query_editor.action.more',
      'query_editor.action.format_sql',
      'settings.title',
    ]);

    const moreMenuKeys = antdState.dropdownProps
      .flatMap((props) => props.menu?.items ?? [])
      .map((item) => String(item?.key ?? ''))
      .filter(Boolean);
    expect(moreMenuKeys).toContain('export-sql-file');
    expect(moreMenuKeys).toContain('toggle-result-panel');
    expect(moreMenuKeys).not.toContain('execution-log');
    expect(moreMenuKeys).not.toContain('find');
    expect(moreMenuKeys).not.toContain('word-wrap');
    expect(moreMenuKeys).not.toContain('fullscreen');
  });

  it('keeps locked run button visible and pinned first even when hidden or reordered', () => {
    setQueryToolbarCustomization({
      hidden: ['run', 'save'],
      order: ['format', 'fullscreen', 'run'],
    });

    act(() => {
      renderer = create(<QueryEditorToolbar {...buildToolbarProps()} />);
    });

    const labels = getRenderedActionLabels(renderer!);
    expect(labels[0]).toBe('query_editor.action.run');
    expect(labels[1]).toBe('query_editor.action.format_sql');
    expect(labels[2]).toBe('query_editor.action.enter_editor_fullscreen');
    expect(labels).not.toContain('query_editor.action.save');
  });

  it('reflects custom ordering in rendered DOM order and keeps pending transaction pinned after run', () => {
    setQueryToolbarCustomization({
      hidden: [],
      order: [
        'run',
        'fullscreen',
        'format',
        'save',
        'execution-log',
      ],
    });

    act(() => {
      renderer = create(
        <QueryEditorToolbar
          {...buildToolbarProps({
            showViewDataVerify: true,
            onViewDataVerify: vi.fn(),
            pendingTransactionToolbar: <button type="button" aria-label="pending-commit">Commit</button>,
          })}
        />,
      );
    });

    expect(getRenderedActionLabels(renderer!)).toEqual([
      'query_editor.action.run',
      'result_diff.view_verify.toolbar',
      'pending-commit',
      'query_editor.action.enter_editor_fullscreen',
      'query_editor.action.format_sql',
      'query_editor.action.save',
      'log_panel.title',
      'app.shortcuts.action.triggerSqlAiCompletion.label',
      'AI · query_editor.action.more',
      'query_editor.action.analysis',
      'query_editor.action.more',
      'query_editor.action.find_in_editor',
      'query_editor.action.enable_word_wrap',
      'settings.title',
    ]);
  });

  it('hides and reorders the SQL AI split button as one unit', () => {
    setQueryToolbarCustomization({
      hidden: ['ai'],
      order: [],
    });

    act(() => {
      renderer = create(<QueryEditorToolbar {...buildToolbarProps()} />);
    });

    const hiddenLabels = getRenderedActionLabels(renderer!);
    expect(hiddenLabels).not.toContain('app.shortcuts.action.triggerSqlAiCompletion.label');
    expect(hiddenLabels).not.toContain('AI · query_editor.action.more');

    setQueryToolbarCustomization({
      hidden: [],
      order: ['run', 'ai', 'save'],
    });

    act(() => {
      renderer?.update(<QueryEditorToolbar {...buildToolbarProps()} />);
    });

    const reorderedLabels = getRenderedActionLabels(renderer!);
    expect(reorderedLabels.slice(0, 4)).toEqual([
      'query_editor.action.run',
      'app.shortcuts.action.triggerSqlAiCompletion.label',
      'AI · query_editor.action.more',
      'query_editor.action.save',
    ]);
  });

  it('omits the action-pair wrapper when all optional buttons are hidden', () => {
    setQueryToolbarCustomization({
      hidden: [
        'execution-log',
        'save',
        'ai',
        'analysis',
        'more',
        'find',
        'word-wrap',
        'format',
        'format-settings',
        'fullscreen',
      ],
      order: [],
    });

    act(() => {
      renderer = create(<QueryEditorToolbar {...buildToolbarProps()} />);
    });

    expect(getRenderedActionLabels(renderer!)).toEqual(['query_editor.action.run']);
    const pairWrappers = renderer!.root.findAllByProps({
      className: 'gn-v2-query-toolbar-action-pair',
    });
    expect(pairWrappers).toHaveLength(0);
  });

  it('respects visibility and custom order in Elasticsearch mode and keeps ES Run All after run', () => {
    setQueryToolbarCustomization({
      hidden: ['ai'],
      order: ['run', 'format', 'save', 'execution-log'],
    });

    act(() => {
      renderer = create(
        <QueryEditorToolbar
          {...buildToolbarProps({
            editorMode: 'elasticsearch',
            onRunAll: vi.fn(),
          })}
        />,
      );
    });

    expect(getRenderedActionLabels(renderer!)).toEqual([
      'query_editor.elasticsearch.action.run_current',
      'query_editor.elasticsearch.action.run_all',
      'query_editor.elasticsearch.action.format',
      'query_editor.action.save',
      'log_panel.title',
      'query_editor.action.enter_editor_fullscreen',
    ]);
  });

  it('adds a customize-toolbar quick jump in formatSettingsMenu that opens editor-settings', () => {
    const dispatched: CustomEvent[] = [];
    const originalWindow = globalThis.window;
    const fakeWindow = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: (event: Event) => {
        dispatched.push(event as CustomEvent);
        return true;
      },
    };
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: fakeWindow,
    });

    const setSqlFormatOptions = vi.fn();
    let capturedFormatOptionsMenu: Array<Record<string, unknown>> = [];
    let capturedSettingsMenu: Array<Record<string, unknown>> = [];
    const Harness: React.FC = () => {
      const { formatOptionsMenu, formatSettingsMenu } = useQueryEditorFormatting({
        tab: { id: 't1', title: 'Query', type: 'query', connectionId: 'c1', dbName: 'db' } as any,
        isElasticsearchMode: false,
        editorRef: { current: null },
        monacoRef: { current: null },
        getCurrentQuery: () => 'SELECT 1',
        updateQueryTabDraft: vi.fn(),
        applyQueryState: vi.fn(),
        syncQueryToEditor: vi.fn(),
        currentConnectionIdRef: { current: 'c1' },
        connectionsRef: { current: [] },
        sqlFormatOptions: { keywordCase: 'upper', style: 'datagrip' },
        refreshObjectDecorations: vi.fn(),
        isActive: true,
        shortcutOptions: {} as any,
        activeShortcutPlatform: 'mac',
        connections: [],
        currentConnectionId: 'c1',
        currentDb: 'db',
        openTextToSqlModal: vi.fn(),
        setSqlFormatOptions,
      });
      capturedFormatOptionsMenu = (formatOptionsMenu ?? []) as unknown as Array<Record<string, unknown>>;
      capturedSettingsMenu = (formatSettingsMenu ?? []) as unknown as Array<Record<string, unknown>>;
      return null;
    };

    try {
      act(() => {
        renderer = create(<Harness />);
      });

      const styleGroup = capturedFormatOptionsMenu.find((group) => group.key === 'format-style') as {
        children?: Array<{ key?: string; label?: string; onClick?: () => void }>;
      };
      const datagripItem = styleGroup?.children?.find((item) => item.key === 'style:datagrip');
      const standardItem = styleGroup?.children?.find((item) => item.key === 'style:standard');
      expect(datagripItem?.label).toBe('query_editor.format.style_datagrip');
      expect(standardItem?.label).toBe('query_editor.format.style_standard');
      standardItem?.onClick?.();
      expect(setSqlFormatOptions).toHaveBeenCalledWith({ style: 'standard' });

      expect(capturedSettingsMenu.find((group) => group.key === 'format-style')).toBeUndefined();
      expect(capturedSettingsMenu.find((group) => group.key === 'format-actions')).toBeUndefined();

      const settingsGroup = capturedSettingsMenu.find((group) => group.key === 'format-settings') as {
        children?: Array<{ key?: string; label?: string; onClick?: () => void }>;
      };
      const customizeItem = settingsGroup?.children?.find((item) => item.key === 'customize-toolbar');
      expect(customizeItem).toBeDefined();
      expect(customizeItem?.label).toBe('settings.toolbar_customization.action.customize');

      customizeItem?.onClick?.();
      expect(dispatched).toHaveLength(1);
      expect(dispatched[0].type).toBe(OPEN_PREFERENCE_PAGE);
      expect(dispatched[0].detail).toBe('editor-settings');
    } finally {
      act(() => {
        renderer?.unmount();
      });
      renderer = null;
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: originalWindow,
      });
    }
  });
});
