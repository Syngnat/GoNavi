/** @vitest-environment jsdom */

import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../../i18n/provider';
import { buildDraftFromDetail } from '../userManagementDraft';
import { normalizeProfile } from '../userManagementModel';
import ObjectPrivilegesTab from './ObjectPrivilegesTab';

const readObjectPrivilegesCss = (): string => {
  const workbenchCss = readFileSync(
    fileURLToPath(new globalThis.URL('../UserManagementWorkbench.css', import.meta.url)),
    'utf8',
  );
  const tabCssPath = fileURLToPath(new globalThis.URL('./ObjectPrivilegesTab.css', import.meta.url));
  const tabCss = existsSync(tabCssPath) ? readFileSync(tabCssPath, 'utf8') : '';
  return `${workbenchCss}\n${tabCss}`;
};

const extractRuleBody = (css: string, selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  const match = css.match(new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`, 'm'));
  return match?.[1] ?? '';
};

const mysqlProfile = normalizeProfile({
  supported: true,
  family: 'mysql',
  features: { grantOption: true },
  privileges: [
    { name: 'SELECT', scopes: ['database', 'table'] },
    { name: 'INSERT', scopes: ['database', 'table'] },
    { name: 'EXECUTE', scopes: ['database'] },
  ],
  objectScopes: ['database', 'table'],
});

const flush = async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

const makeDraft = (grants: Array<Record<string, unknown>>) => buildDraftFromDetail({
  principal: {
    ref: { kind: 'user', name: 'qa', host: '%' },
    system: false,
    locked: false,
    expired: false,
    canLogin: true,
    superuser: false,
    readOnly: false,
    tags: [],
    current: false,
  },
  options: {},
  grants: grants as any,
  memberOf: [],
  members: [],
  notices: [],
});

describe('ObjectPrivilegesTab split scroll and unified tree layout', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (window as any).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
    (window as any).matchMedia = (window as any).matchMedia || (() => ({
      matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    }));
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    delete (globalThis as any).IS_REACT_ACT_ENVIRONMENT;
  });

  it('delegates scrolling from the editor shell to tabpanes and pins the search toolbar at the top', () => {
    const css = readObjectPrivilegesCss();

    const editorRule = extractRuleBody(css, '.gn-user-mgmt-editor');
    expect(editorRule).toMatch(/overflow:\s*hidden/);
    expect(editorRule).not.toMatch(/overflow-y:\s*auto/);

    const tabsRule = extractRuleBody(css, '.gn-user-mgmt-editor-tabs');
    expect(tabsRule).toMatch(/flex:\s*1 1 auto/);
    expect(tabsRule).toMatch(/min-height:\s*0/);

    const tabPaneRule = extractRuleBody(
      css,
      '.gn-user-mgmt-editor-tabs > .ant-tabs-content-holder > .ant-tabs-content > .ant-tabs-tabpane',
    );
    expect(tabPaneRule).toMatch(/min-height:\s*0/);
    expect(tabPaneRule).toMatch(/overflow-y:\s*auto/);

    const objectTabPaneRule = extractRuleBody(
      css,
      '.gn-user-mgmt-editor-tabs > .ant-tabs-content-holder > .ant-tabs-content > .ant-tabs-tabpane:has(> .gn-user-mgmt-object-privileges)',
    );
    expect(objectTabPaneRule).toMatch(/overflow:\s*hidden/);

    const splitRule = extractRuleBody(css, '.gn-user-mgmt-object-privileges');
    expect(splitRule).toMatch(/height:\s*100%/);
    expect(splitRule).toMatch(/min-height:\s*0/);
    expect(splitRule).toMatch(/grid-template-rows:\s*minmax\(0,\s*1fr\)/);
    expect(splitRule).toMatch(/align-items:\s*stretch/);
    expect(splitRule).toMatch(/overflow:\s*hidden/);

    const sharedPaneRule = extractRuleBody(css, '.gn-user-mgmt-object-tree,\n.gn-user-mgmt-object-matrix');
    expect(sharedPaneRule).toMatch(/min-height:\s*0/);
    expect(sharedPaneRule).toMatch(/overflow-y:\s*auto/);
    expect(sharedPaneRule).toMatch(/overscroll-behavior:\s*contain/);

    const treePaneRule = extractRuleBody(css, '.gn-user-mgmt-object-tree');
    expect(treePaneRule).toMatch(/border-right:\s*1px solid var\(--gn-br-1\)/);

    const nonShrinkChildrenRule = extractRuleBody(
      css,
      '.gn-user-mgmt-object-tree > *,\n.gn-user-mgmt-object-matrix > *',
    );
    expect(nonShrinkChildrenRule).toMatch(/flex:\s*0 0 auto/);

    const tabPaneChildResetRule = extractRuleBody(
      css,
      '.gn-user-mgmt-editor-tabs > .ant-tabs-content-holder > .ant-tabs-content > .ant-tabs-tabpane > div',
    );
    expect(tabPaneChildResetRule).toMatch(/flex:\s*0 0 auto/);

    const nodeNameRule = extractRuleBody(css, '.gn-user-mgmt-object-node-name');
    expect(nodeNameRule).toMatch(/text-overflow:\s*ellipsis/);

    const stickyBarRule = extractRuleBody(css, '.gn-user-mgmt-object-sticky-bar');
    expect(stickyBarRule).toMatch(/position:\s*sticky/);
    expect(stickyBarRule).toMatch(/top:\s*0/);
  });

  it('merges granted and ungranted objects in one tree with badges, nests table grants under their database, and keeps manual specify in a top popover', async () => {
    const databases = ['hr', 'sales', 'reporting'];
    const grants = [
      { privilege: 'SELECT', scope: 'database', database: 'reporting' },
      { privilege: 'SELECT', scope: 'table', database: 'sales', object: 'orders' },
      { privilege: 'INSERT', scope: 'table', database: 'sales', object: 'order_items' },
    ];
    const loadTables = vi.fn(async (db: string) => (db === 'sales' ? ['orders', 'users'] : []));

    await act(async () => {
      root.render(
        <I18nProvider preference="en-US" systemLanguages={['en-US']} onPreferenceChange={vi.fn()}>
          <ObjectPrivilegesTab
            profile={mysqlProfile}
            draft={makeDraft(grants)}
            inherited={[]}
            writable
            database=""
            databases={databases}
            loadTables={loadTables}
            loadColumns={vi.fn(async () => [])}
            loadObjects={vi.fn(async () => [])}
            onGrantsChange={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flush();

    const treePane = container.querySelector('.gn-user-mgmt-object-tree')!;
    const matrixPane = container.querySelector('.gn-user-mgmt-object-matrix')!;

    // Sticky toolbar sits at the very top; no separate flat granted list or bottom manual form.
    expect(treePane.firstElementChild?.classList.contains('gn-user-mgmt-object-sticky-bar')).toBe(true);
    expect(treePane.querySelector('.gn-user-mgmt-granted-targets')).toBeNull();
    expect(treePane.querySelector('.gn-user-mgmt-manual-target')).toBeNull();

    const rootNodes = Array.from(treePane.querySelectorAll<HTMLElement>('.gn-user-mgmt-object-node'));
    // Granted database first ('reporting'), then database with granted tables ('sales'), then ungranted ('hr').
    expect(rootNodes.map((node) => node.querySelector('.gn-user-mgmt-object-node-name')?.textContent)).toEqual([
      'reporting',
      'sales',
      'hr',
    ]);
    expect(rootNodes[0].querySelector('.gn-user-mgmt-node-grant-tag')?.textContent).toBe('Granted');
    expect(rootNodes[1].querySelector('.gn-user-mgmt-node-grant-tag')).toBeNull();
    expect(rootNodes[1].querySelector('.gn-user-mgmt-node-child-count')?.textContent).toBe('+2');
    expect(rootNodes[2].querySelector('.gn-user-mgmt-node-grant-tag')).toBeNull();
    expect(rootNodes[2].querySelector('.gn-user-mgmt-node-child-count')).toBeNull();

    // Expanding 'sales' reveals granted tables AND still triggers lazy loadTables to merge ungranted siblings.
    const salesTreeNode = rootNodes[1].closest('.ant-tree-treenode')!;
    const salesSwitcher = salesTreeNode.querySelector('.ant-tree-switcher') as HTMLElement;
    await act(async () => {
      salesSwitcher.click();
    });
    await flush();
    expect(loadTables).toHaveBeenCalledWith('sales');

    const visibleNames = Array.from(treePane.querySelectorAll<HTMLElement>('.gn-user-mgmt-object-node-name'))
      .map((el) => el.textContent);
    expect(visibleNames).toEqual(['reporting', 'sales', 'orders', 'order_items', 'users', 'hr']);

    // Clicking a nested granted table selects it into the right privilege matrix.
    const ordersNode = Array.from(treePane.querySelectorAll<HTMLElement>('.gn-user-mgmt-object-node'))
      .find((el) => el.getAttribute('title') === 'sales.orders')!;
    await act(async () => {
      ordersNode.click();
    });
    await flush();
    expect(matrixPane.textContent).toContain('sales.orders');
    expect(matrixPane.textContent).toContain('SELECT');

    // Search filters down to the matching table inside its parent database.
    const searchInput = treePane.querySelector('input[aria-label="Search objects (databases, tables, views…)"]') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      setter?.call(searchInput, 'order_items');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flush();
    expect(Array.from(treePane.querySelectorAll<HTMLElement>('.gn-user-mgmt-object-node-name')).map((el) => el.textContent))
      .toEqual(['sales', 'order_items']);

    // Manual specify opens on demand from the top sticky toolbar popover.
    const manualTrigger = treePane.querySelector('.gn-user-mgmt-manual-trigger') as HTMLButtonElement;
    await act(async () => {
      manualTrigger.click();
    });
    await flush();
    expect(document.body.querySelector('.gn-user-mgmt-manual-target')).not.toBeNull();
  });

  it('filters to granted objects only via the segmented toggle and auto-expands parent databases', async () => {
    const databases = ['hr', 'sales', 'archive'];
    const grants = [
      { privilege: 'SELECT', scope: 'table', database: 'sales', object: 'orders' },
    ];

    await act(async () => {
      root.render(
        <I18nProvider preference="en-US" systemLanguages={['en-US']} onPreferenceChange={vi.fn()}>
          <ObjectPrivilegesTab
            profile={mysqlProfile}
            draft={makeDraft(grants)}
            inherited={[]}
            writable
            database=""
            databases={databases}
            loadTables={vi.fn(async () => [])}
            loadColumns={vi.fn(async () => [])}
            loadObjects={vi.fn(async () => [])}
            onGrantsChange={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flush();

    const treePane = container.querySelector('.gn-user-mgmt-object-tree')!;
    const grantedToggle = Array.from(treePane.querySelectorAll('.ant-segmented-item-label'))
      .find((label) => label.textContent?.includes('Granted (1)')) as HTMLElement | undefined;
    expect(grantedToggle).toBeTruthy();

    await act(async () => {
      grantedToggle!.click();
    });
    await flush();

    // Ungranted 'hr' and 'archive' are hidden; 'sales' auto-expands to show 'orders'.
    expect(Array.from(treePane.querySelectorAll<HTMLElement>('.gn-user-mgmt-object-node-name')).map((el) => el.textContent))
      .toEqual(['sales', 'orders']);
  });

  it('keeps a node expandable and retryable when fetchChildren fails', async () => {
    const loadTables = vi.fn()
      .mockRejectedValueOnce(new Error('temporary catalog timeout'))
      .mockResolvedValueOnce(['orders', 'users']);
    const loadObjects = vi.fn(async () => []);

    await act(async () => {
      root.render(
        <I18nProvider preference="en-US" systemLanguages={['en-US']} onPreferenceChange={vi.fn()}>
          <ObjectPrivilegesTab
            profile={mysqlProfile}
            draft={makeDraft([])}
            inherited={[]}
            writable
            database=""
            databases={['sales']}
            loadTables={loadTables}
            loadColumns={vi.fn(async () => [])}
            loadObjects={loadObjects}
            onGrantsChange={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flush();

    const treePane = container.querySelector('.gn-user-mgmt-object-tree')!;
    const findSalesSwitcher = () => {
      const salesNode = Array.from(treePane.querySelectorAll<HTMLElement>('.gn-user-mgmt-object-node'))
        .find((node) => node.querySelector('.gn-user-mgmt-object-node-name')?.textContent === 'sales')!;
      return salesNode.closest('.ant-tree-treenode')!.querySelector('.ant-tree-switcher') as HTMLElement;
    };

    // First expand fails: error is surfaced, node is NOT locked as a leaf.
    await act(async () => {
      findSalesSwitcher().click();
    });
    await flush();

    expect(loadTables).toHaveBeenCalledTimes(1);
    expect(treePane.textContent).toContain('temporary catalog timeout');
    expect(findSalesSwitcher().classList.contains('ant-tree-switcher-noop')).toBe(false);

    // Re-expanding the same node retries fetchChildren and loads children on success.
    await act(async () => {
      findSalesSwitcher().click();
    });
    await flush();

    expect(loadTables).toHaveBeenCalledTimes(2);
    expect(treePane.textContent).not.toContain('temporary catalog timeout');
    expect(Array.from(treePane.querySelectorAll<HTMLElement>('.gn-user-mgmt-object-node-name')).map((el) => el.textContent))
      .toEqual(['sales', 'orders', 'users']);
  });

  it('drops stale in-flight fetchChildren responses after switching database', async () => {
    const pgProfile = normalizeProfile({
      supported: true,
      family: 'postgres',
      features: { grantOption: true, databaseScoped: true },
      privileges: [{ name: 'SELECT', scopes: ['database', 'schema', 'table'] }],
      objectScopes: ['database', 'schema', 'table'],
    });

    let resolveDbA!: (tables: string[]) => void;
    const loadTables = vi.fn((db: string) => {
      if (db === 'db_a') {
        return new Promise<string[]>((resolve) => {
          resolveDbA = resolve;
        });
      }
      return Promise.resolve(['public.fresh_b_table']);
    });
    const loadObjects = vi.fn(async () => []);

    const renderForDatabase = async (db: string) => {
      await act(async () => {
        root.render(
          <I18nProvider preference="en-US" systemLanguages={['en-US']} onPreferenceChange={vi.fn()}>
            <ObjectPrivilegesTab
              profile={pgProfile}
              draft={makeDraft([])}
              inherited={[]}
              writable
              database={db}
              databases={['db_a', 'db_b']}
              loadTables={loadTables}
              loadColumns={vi.fn(async () => [])}
              loadObjects={loadObjects}
              onGrantsChange={vi.fn()}
            />
          </I18nProvider>,
        );
      });
      await flush();
    };

    await renderForDatabase('db_a');
    const treePane = container.querySelector('.gn-user-mgmt-object-tree')!;
    const dbASwitcher = treePane.querySelector('.ant-tree-switcher') as HTMLElement;
    await act(async () => {
      dbASwitcher.click();
    });
    expect(loadTables).toHaveBeenCalledWith('db_a');

    // Switch database while db_a fetch is still pending.
    await renderForDatabase('db_b');

    // Now resolve stale db_a fetch: its schemas/tables must not leak into db_b.
    await act(async () => {
      resolveDbA(['stale_schema.stale_table']);
    });
    await flush();

    expect(Array.from(treePane.querySelectorAll<HTMLElement>('.gn-user-mgmt-object-node-name')).map((el) => el.textContent))
      .toEqual(['db_b']);
    expect(treePane.textContent).not.toContain('stale_schema');
    expect(treePane.textContent).not.toContain('stale_table');
  });
});
