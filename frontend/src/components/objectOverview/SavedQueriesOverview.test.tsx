// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { I18nProvider } from '../../i18n/provider';
import { useStore } from '../../store';
import type { SavedConnection, SavedQuery, TabData } from '../../types';
import SavedQueriesOverview from './SavedQueriesOverview';

vi.mock('../MonacoEditor', () => ({
  default: (props: { value?: string; language?: string; options?: { readOnly?: boolean } }) => (
    <pre
      data-mock-monaco-preview="true"
      data-monaco-language={props.language}
      data-monaco-readonly={String(Boolean(props.options?.readOnly))}
    >
      {props.value}
    </pre>
  ),
}));

const makeConnection = (id: string, name: string): SavedConnection => ({
  id,
  name,
  config: { type: 'mysql', host: '127.0.0.1', port: 3306, user: 'root' },
});

const makeSavedQuery = (overrides: Partial<SavedQuery> & { id: string }): SavedQuery => ({
  id: overrides.id,
  name: overrides.name ?? 'Daily Orders',
  sql: overrides.sql ?? 'SELECT * FROM orders LIMIT 50;',
  connectionId: overrides.connectionId ?? 'conn-1',
  dbName: overrides.dbName ?? 'shop',
  createdAt: overrides.createdAt ?? 1700000000000,
});

const overviewTab: TabData = {
  id: 'object-overview-saved-queries',
  title: 'Saved Queries',
  type: 'object-overview',
  overviewKind: 'saved-queries',
  connectionId: 'conn-1',
  dbName: 'shop',
};

describe('SavedQueriesOverview', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    if (!window.matchMedia) {
      Object.defineProperty(window, 'matchMedia', {
        writable: true,
        value: vi.fn().mockImplementation((query: string) => ({
          matches: false,
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        })),
      });
    }
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    useStore.setState({
      connections: [makeConnection('conn-1', 'Prod'), makeConnection('conn-2', 'Analytics')],
      savedQueries: [
        makeSavedQuery({ id: 'q-orders', name: 'Recent Orders', sql: 'SELECT * FROM orders;', connectionId: 'conn-1', dbName: 'shop', createdAt: 200 }),
        makeSavedQuery({ id: 'q-users', name: 'Active Users', sql: 'SELECT * FROM users;', connectionId: 'conn-2', dbName: 'bi', createdAt: 100 }),
      ],
      savedQueryGroups: [],
      activeContext: { connectionId: 'conn-1', dbName: 'shop' },
      tabs: [overviewTab],
      activeTabId: overviewTab.id,
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it('lists saved queries, filters by current db, and opens a query tab on double-click', async () => {
    await act(async () => {
      root.render(
        <I18nProvider preference="zh-CN" onPreferenceChange={() => undefined}>
          <SavedQueriesOverview tab={overviewTab} />
        </I18nProvider>,
      );
    });

    expect(container.querySelectorAll('[data-saved-query-group]')).toHaveLength(2);
    expect(container.querySelectorAll('[data-saved-query-id]')).toHaveLength(2);
    expect(container.textContent).toContain('Recent Orders');
    expect(container.textContent).toContain('Active Users');
    // Inline list must stay compact and not render raw SQL text directly inside rows
    expect(container.textContent).not.toContain('SELECT * FROM orders;');

    // Hovering a query name opens the SQL preview popover
    vi.useFakeTimers();
    try {
      const orderRowMain = container.querySelector('[data-saved-query-id="q-orders"] .gn-saved-queries-overview-row-main') as HTMLElement;
      await act(async () => {
        orderRowMain.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        orderRowMain.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
        vi.advanceTimersByTime(400);
      });
      const previewEl = document.body.querySelector('[data-saved-query-sql-preview="q-orders"]');
      const monacoEl = previewEl?.querySelector('[data-mock-monaco-preview="true"]');
      expect(monacoEl).not.toBeNull();
      expect(monacoEl?.getAttribute('data-monaco-language')).toBe('mysql');
      expect(monacoEl?.getAttribute('data-monaco-readonly')).toBe('true');
      expect(monacoEl?.textContent).toBe('SELECT * FROM orders;');
      await act(async () => {
        orderRowMain.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
        orderRowMain.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));
        vi.advanceTimersByTime(200);
      });
    } finally {
      vi.useRealTimers();
    }

    // Collapse the first group header and verify its rows hide until expanded again
    const firstGroupHeader = container.querySelector('.gn-saved-queries-overview-group-header') as HTMLButtonElement;
    await act(async () => {
      firstGroupHeader.click();
    });
    expect(firstGroupHeader.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelectorAll('[data-saved-query-id]')).toHaveLength(1);
    await act(async () => {
      firstGroupHeader.click();
    });
    expect(firstGroupHeader.getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelectorAll('[data-saved-query-id]')).toHaveLength(2);

    // Switch scope to current db
    const segmentedItems = [...container.querySelectorAll('.ant-segmented-item')];
    expect(segmentedItems.length).toBeGreaterThanOrEqual(2);
    await act(async () => {
      segmentedItems[1].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.querySelectorAll('[data-saved-query-id]')).toHaveLength(1);
    expect(container.querySelector('[data-saved-query-id="q-orders"]')).not.toBeNull();

    // Double-click opens a SQL query tab bound to savedQueryId
    const row = container.querySelector('[data-saved-query-id="q-orders"]') as HTMLElement;
    await act(async () => {
      row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });

    const state = useStore.getState();
    const openedTab = state.tabs.find((item) => item.id === 'q-orders');
    expect(openedTab).toMatchObject({
      id: 'q-orders',
      title: 'Recent Orders',
      type: 'query',
      connectionId: 'conn-1',
      dbName: 'shop',
      query: 'SELECT * FROM orders;',
      savedQueryId: 'q-orders',
    });
    expect(state.activeTabId).toBe('q-orders');
  });

  it('renders an empty state with a New Query action when no saved queries exist', async () => {
    useStore.setState({ savedQueries: [] });
    await act(async () => {
      root.render(
        <I18nProvider preference="zh-CN" onPreferenceChange={() => undefined}>
          <SavedQueriesOverview tab={overviewTab} />
        </I18nProvider>,
      );
    });

    expect(container.querySelectorAll('[data-saved-query-id]')).toHaveLength(0);
    const buttons = [...container.querySelectorAll('button')];
    expect(buttons.length).toBeGreaterThanOrEqual(1);
    await act(async () => {
      buttons[buttons.length - 1].click();
    });
    const newQueryTab = useStore.getState().tabs.find((item) => item.type === 'query');
    expect(newQueryTab).toBeDefined();
    expect(newQueryTab?.connectionId).toBe('conn-1');
    expect(newQueryTab?.dbName).toBe('shop');
  });
});
