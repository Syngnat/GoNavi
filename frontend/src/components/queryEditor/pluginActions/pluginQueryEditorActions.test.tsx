import React from 'react';
import { act, create } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PluginStatus } from '../../../plugins/types';
import type { t as TranslateFn } from '../../../i18n';

const mockStore = vi.hoisted(() => ({
  tabs: [] as Array<Record<string, unknown>>,
  activeTabId: '',
  connections: [] as Array<Record<string, unknown>>,
  updateQueryTabDraft: vi.fn(),
}));

vi.mock('../../../store', () => ({
  useStore: (selector: (state: typeof mockStore) => unknown) => selector(mockStore),
}));

vi.mock('@ant-design/icons', () => {
  const Icon = () => React.createElement('span');
  return {
    ApiOutlined: Icon,
    CopyOutlined: Icon,
    CheckOutlined: Icon,
  };
});

vi.mock('antd', () => {
  const renderMenu = (items: Array<Record<string, unknown>> = []) =>
    items.map((item) =>
      React.createElement(
        'button',
        {
          key: String(item.key),
          type: 'button',
          'data-menu-item': String(item.key),
          disabled: Boolean(item.disabled),
          onClick: item.onClick as () => void,
        },
        item.label as React.ReactNode,
      ),
    );
  return {
    Button: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) =>
      React.createElement('button', { type: 'button', 'data-component': 'button', ...props }, children),
    Tag: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) =>
      React.createElement('span', { 'data-component': 'tag', ...props }, children),
    Tooltip: ({ children }: React.PropsWithChildren) => React.createElement(React.Fragment, null, children),
    Dropdown: ({
      children,
      menu,
      onOpenChange,
    }: React.PropsWithChildren<{
      menu?: { items?: Array<Record<string, unknown>> };
      onOpenChange?: (open: boolean) => void;
    }>) =>
      React.createElement(
        'div',
        { 'data-component': 'dropdown', onOpenChange },
        children,
        renderMenu(menu?.items),
      ),
    Modal: ({
      open,
      title,
      children,
      footer,
      onOk,
      onCancel,
      okText,
      okButtonProps,
    }: React.PropsWithChildren<{
      open?: boolean;
      title?: React.ReactNode;
      footer?: React.ReactNode;
      onOk?: () => void;
      onCancel?: () => void;
      okText?: string;
      okButtonProps?: { disabled?: boolean };
    }>) =>
      open
        ? React.createElement(
            'div',
            { 'data-component': 'modal', 'data-title': String(title ?? '') },
            children,
            footer
              ?? React.createElement(
                'button',
                {
                  type: 'button',
                  'data-testid': 'modal-ok',
                  disabled: Boolean(okButtonProps?.disabled),
                  onClick: onOk,
                },
                okText ?? 'ok',
              ),
            React.createElement('button', { type: 'button', 'data-testid': 'modal-cancel', onClick: onCancel }, 'cancel'),
          )
        : null,
  };
});

import {
  buildSqlLineDiff,
  collectPluginQueryEditorActions,
  matchesQueryEditorActionDialect,
  parsePluginQueryEditorOutput,
  QUERY_EDITOR_ACTIONS_PERMISSION,
  type QueryEditorPluginBridge,
} from './usePluginQueryEditorActions';
import { computeNextEditorSql, PluginQueryEditorActionButton } from './PluginQueryEditorActionButton';

const translate = ((key: string) => key) as unknown as typeof TranslateFn;

function makeActionPlugin(
  id: string,
  state: PluginStatus['state'],
  actions: Array<Record<string, unknown>>,
  permissions: string[] = [QUERY_EDITOR_ACTIONS_PERMISSION],
): PluginStatus {
  return {
    manifest: {
      schemaVersion: 1,
      apiVersion: 1,
      id,
      name: 'SQL Optimizer',
      version: '1.0.0',
      permissions,
      contributes: {
        ...({ queryEditorActions: actions } as Record<string, unknown>),
      },
    },
    digest: 'a'.repeat(64),
    state,
    desiredEnabled: state === 'running',
    generation: 1,
    installedAt: 'now',
  };
}

afterEach(() => {
  mockStore.tabs = [];
  mockStore.activeTabId = '';
  mockStore.connections = [];
  mockStore.updateQueryTabDraft.mockReset();
});

describe('QueryEditor plugin actions discovery, permissions & dialect matching', () => {
  it('requires ui.editor-actions permission, matches omitted/normalized dialects, and rejects * wildcard', () => {
    expect(matchesQueryEditorActionDialect(undefined, 'mysql')).toBe(true);
    expect(matchesQueryEditorActionDialect([], 'clickhouse')).toBe(true);
    expect(matchesQueryEditorActionDialect(['*'], 'clickhouse')).toBe(false);
    expect(matchesQueryEditorActionDialect(['postgresql'], 'postgres')).toBe(true);
    expect(matchesQueryEditorActionDialect(['mysql'], 'postgresql')).toBe(false);

    const running = makeActionPlugin('com.gonavi.opt', 'running', [
      { id: 'pg-only', title: 'PG Vacuum Hint', command: 'pg.hint', dialects: ['postgresql'] },
      { id: 'any', title: 'Universal Lint', command: 'sql.lint', mode: 'inspect-result' },
    ]);
    const wrongPerm = makeActionPlugin(
      'com.gonavi.legacy',
      'running',
      [{ id: 'bad', title: 'Legacy Perm', command: 'bad.cmd' }],
      ['editor.actions'],
    );
    const stopped = makeActionPlugin('com.gonavi.off', 'disabled', [
      { id: 'off', title: 'Disabled Action', command: 'off.cmd' },
    ]);

    expect(collectPluginQueryEditorActions([running, wrongPerm, stopped], 'mysql').map((a) => a.action.id)).toEqual(['any']);
    expect(collectPluginQueryEditorActions([running, wrongPerm, stopped], 'postgres').map((a) => a.action.id)).toEqual([
      'pg-only',
      'any',
    ]);

    // Runtime explicit mode overrides manifest declaredMode
    expect(
      parsePluginQueryEditorOutput({ replacementSql: 'SELECT 1;', mode: 'replace-sql' }, 'replace-selection'),
    ).toMatchObject({ kind: 'replacement', mode: 'replace-sql' });
  });

  it('hides the toolbar button when no active actions match the current dialect', async () => {
    const bridge: QueryEditorPluginBridge = {
      list: vi.fn().mockResolvedValue([
        makeActionPlugin('com.gonavi.opt', 'running', [
          { id: 'pg-only', title: 'PG Hint', command: 'pg.hint', dialects: ['postgresql'] },
        ]),
      ]),
      invoke: vi.fn(),
    };

    let view: ReturnType<typeof create> | undefined;
    await act(async () => {
      view = create(
        <PluginQueryEditorActionButton
          isElasticsearchMode={false}
          t={translate}
          context={{ dialect: 'mysql', sql: 'SELECT 1' }}
          bridge={bridge}
        />,
      );
    });
    expect(view!.toJSON()).toBeNull();
    view!.unmount();
  });

  it('enforces readOnly OR guard (context readOnly:false cannot bypass tab/conn readOnly) and blocks cross-tab overwrite', async () => {
    const invoke = vi.fn().mockResolvedValue({
      replacementSql: 'SELECT id, name\nFROM users\nLIMIT 50;',
      message: 'Added explicit column list and LIMIT',
    });
    const bridge: QueryEditorPluginBridge = {
      list: vi.fn().mockResolvedValue([
        makeActionPlugin('com.gonavi.opt', 'running', [
          { id: 'rewrite', title: 'Rewrite Safe SELECT', command: 'sql.rewrite', dialects: ['mysql'] },
        ]),
      ]),
      invoke,
    };

    // Tab is readOnly in store, caller passes context.readOnly: false -> MUST still be treated as readOnly!
    mockStore.tabs = [{ id: 'tab-ro', connectionId: 'c1', readOnly: true, query: 'SELECT * FROM users;' }];
    mockStore.activeTabId = 'tab-ro';
    mockStore.connections = [{ id: 'c1', config: { type: 'mysql', readOnly: false } }];
    const onReplaceBypassAttempt = vi.fn();

    let view: ReturnType<typeof create> | undefined;
    await act(async () => {
      view = create(
        <PluginQueryEditorActionButton
          isElasticsearchMode={false}
          t={translate}
          context={{
            dialect: 'mysql',
            sql: 'SELECT * FROM users;',
            readOnly: false,
            onReplaceSql: onReplaceBypassAttempt,
          }}
          bridge={bridge}
        />,
      );
    });

    await act(async () => {
      await view!.root.findByProps({ 'data-menu-item': 'com.gonavi.opt:rewrite' }).props.onClick();
    });
    expect(invoke).toHaveBeenCalledWith('com.gonavi.opt', 'sql.rewrite', {
      dialect: 'mysql',
      sql: 'SELECT * FROM users;',
      selectedSql: '',
      readOnly: true,
    });
    expect(view!.root.findByProps({ 'data-testid': 'plugin-sql-readonly-notice' })).toBeTruthy();
    const roOkBtn = view!.root.findByProps({ 'data-testid': 'modal-ok' });
    expect(roOkBtn.props.disabled).toBe(true);
    act(() => {
      roOkBtn.props.onClick();
    });
    expect(onReplaceBypassAttempt).not.toHaveBeenCalled();
    view!.unmount();

    // Writable tab: switches tab before confirming -> cross-tab apply MUST be blocked!
    mockStore.tabs = [
      { id: 'tab-1', connectionId: 'c1', readOnly: false, query: 'SELECT * FROM users;' },
      { id: 'tab-2', connectionId: 'c1', readOnly: false, query: 'SELECT * FROM orders;' },
    ];
    mockStore.activeTabId = 'tab-1';
    const onReplaceCrossTab = vi.fn();

    await act(async () => {
      view = create(
        <PluginQueryEditorActionButton
          isElasticsearchMode={false}
          t={translate}
          context={{ dialect: 'mysql', sql: 'SELECT * FROM users;', onReplaceSql: onReplaceCrossTab }}
          bridge={bridge}
        />,
      );
    });
    await act(async () => {
      await view!.root.findByProps({ 'data-menu-item': 'com.gonavi.opt:rewrite' }).props.onClick();
    });
    expect(view!.root.findByProps({ 'data-testid': 'modal-ok' }).props.disabled).toBe(false);

    // User switches to tab-2 while modal is open
    mockStore.activeTabId = 'tab-2';
    await act(async () => {
      view!.update(
        <PluginQueryEditorActionButton
          isElasticsearchMode={false}
          t={translate}
          context={{ dialect: 'mysql', sql: 'SELECT * FROM orders;', onReplaceSql: onReplaceCrossTab }}
          bridge={bridge}
        />,
      );
    });
    const switchedOkBtn = view!.root.findByProps({ 'data-testid': 'modal-ok' });
    expect(switchedOkBtn.props.disabled).toBe(true);
    act(() => {
      switchedOkBtn.props.onClick();
    });
    expect(onReplaceCrossTab).not.toHaveBeenCalled();

    // Switching back to source tab-1 re-enables confirmation
    mockStore.activeTabId = 'tab-1';
    await act(async () => {
      view!.update(
        <PluginQueryEditorActionButton
          isElasticsearchMode={false}
          t={translate}
          context={{ dialect: 'mysql', sql: 'SELECT * FROM users;', onReplaceSql: onReplaceCrossTab }}
          bridge={bridge}
        />,
      );
    });
    act(() => {
      view!.root.findByProps({ 'data-testid': 'modal-ok' }).props.onClick();
    });
    expect(onReplaceCrossTab).toHaveBeenCalledWith('SELECT id, name\nFROM users\nLIMIT 50;', 'replace-sql');
    view!.unmount();
  });

  it('never clobbers fullSql when replace-selection has no matching selection and updates requireSelection state on open', async () => {
    expect(computeNextEditorSql('SELECT 1;\nSELECT 2;', '', 'SELECT 99;', 'replace-selection')).toEqual({
      afterSql: 'SELECT 1;\nSELECT 2;',
      selectionMissing: true,
    });
    expect(computeNextEditorSql('SELECT 1;\nSELECT 2;', 'NOT_FOUND', 'SELECT 99;', 'replace-selection')).toEqual({
      afterSql: 'SELECT 1;\nSELECT 2;',
      selectionMissing: true,
    });
    expect(computeNextEditorSql('SELECT 1;\nSELECT 2;', 'SELECT 2;', 'SELECT 99;', 'replace-selection')).toEqual({
      afterSql: 'SELECT 1;\nSELECT 99;',
      selectionMissing: false,
    });

    const originalWindow = globalThis.window;
    let liveSelection = '';
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        getSelection: () => ({ toString: () => liveSelection }),
      },
    });

    try {
      const bridge: QueryEditorPluginBridge = {
        list: vi.fn().mockResolvedValue([
          makeActionPlugin('com.gonavi.opt', 'running', [
            {
              id: 'sel-rewrite',
              title: 'Selection Rewrite',
              command: 'sql.sel',
              requireSelection: true,
              mode: 'replace-selection',
            },
          ]),
        ]),
        invoke: vi.fn().mockResolvedValue({ replacementSql: 'WHERE id = 42' }),
      };

      let view: ReturnType<typeof create> | undefined;
      await act(async () => {
        view = create(
          <PluginQueryEditorActionButton
            isElasticsearchMode={false}
            t={translate}
            context={{ dialect: 'mysql', sql: 'SELECT * FROM users WHERE 1=1' }}
            bridge={bridge}
          />,
        );
      });

      // Initially disabled when selection is empty
      expect(view!.root.findByProps({ 'data-menu-item': 'com.gonavi.opt:sel-rewrite' }).props.disabled).toBe(true);

      // Selecting text and opening dropdown updates state so menu item enables immediately
      liveSelection = 'WHERE 1=1';
      act(() => {
        view!.root.findByProps({ 'data-component': 'dropdown' }).props.onOpenChange(true);
      });
      expect(view!.root.findByProps({ 'data-menu-item': 'com.gonavi.opt:sel-rewrite' }).props.disabled).toBe(false);
      await act(async () => {
        view!.unmount();
      });
    } finally {
      Object.defineProperty(globalThis, 'window', { configurable: true, value: originalWindow });
    }
  });

  it('displays structured diagnostic output and computes clean line diffs', async () => {
    const diff = buildSqlLineDiff('SELECT *\nFROM t;', 'SELECT id\nFROM t;');
    expect(diff).toEqual([
      { type: 'remove', text: 'SELECT *' },
      { type: 'add', text: 'SELECT id' },
      { type: 'same', text: 'FROM t;' },
    ]);

    const bridge: QueryEditorPluginBridge = {
      list: vi.fn().mockResolvedValue([
        makeActionPlugin('com.gonavi.opt', 'running', [
          { id: 'analyze', title: 'Analyze Index', command: 'sql.analyze' },
        ]),
      ]),
      invoke: vi.fn().mockResolvedValue({ indexUsed: 'idx_users_email', cost: 1.24 }),
    };

    let view: ReturnType<typeof create> | undefined;
    await act(async () => {
      view = create(
        <PluginQueryEditorActionButton
          isElasticsearchMode={false}
          t={translate}
          context={{ dialect: 'mysql', sql: 'SELECT * FROM users WHERE email = "a@b.c"' }}
          bridge={bridge}
        />,
      );
    });

    await act(async () => {
      await view!.root.findByProps({ 'data-menu-item': 'com.gonavi.opt:analyze' }).props.onClick();
    });
    const diagModal = view!.root.findByProps({ 'data-testid': 'plugin-diagnostic-modal' });
    expect(diagModal.findByType('code').children.join('')).toContain('idx_users_email');
    view!.unmount();
  });
});
