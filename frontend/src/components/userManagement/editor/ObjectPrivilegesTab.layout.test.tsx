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

describe('ObjectPrivilegesTab split scroll layout', () => {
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

  it('delegates scrolling from the editor shell to tabpanes and isolates object-privileges panes', () => {
    const css = readObjectPrivilegesCss();

    // The editor shell must clip overflow instead of scrolling both panes together.
    const editorRule = extractRuleBody(css, '.gn-user-mgmt-editor');
    expect(editorRule).toMatch(/overflow:\s*hidden/);
    expect(editorRule).not.toMatch(/overflow-y:\s*auto/);

    // Editor tabs propagate a definite bounded height down to each tabpane.
    const tabsRule = extractRuleBody(css, '.gn-user-mgmt-editor-tabs');
    expect(tabsRule).toMatch(/flex:\s*1 1 auto/);
    expect(tabsRule).toMatch(/min-height:\s*0/);

    const tabPaneRule = extractRuleBody(
      css,
      '.gn-user-mgmt-editor-tabs > .ant-tabs-content-holder > .ant-tabs-content > .ant-tabs-tabpane',
    );
    expect(tabPaneRule).toMatch(/min-height:\s*0/);
    expect(tabPaneRule).toMatch(/overflow-y:\s*auto/);

    // Object-privileges tabpane delegates scrolling to its two child panes.
    const objectTabPaneRule = extractRuleBody(
      css,
      '.gn-user-mgmt-editor-tabs > .ant-tabs-content-holder > .ant-tabs-content > .ant-tabs-tabpane:has(> .gn-user-mgmt-object-privileges)',
    );
    expect(objectTabPaneRule).toMatch(/overflow:\s*hidden/);

    // Two-column split grid locks both columns to viewport height with a vertical divider.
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

    // Reset .main-tabs .ant-tabs-tabpane > div flex stretching on standard tabs.
    const tabPaneChildResetRule = extractRuleBody(
      css,
      '.gn-user-mgmt-editor-tabs > .ant-tabs-content-holder > .ant-tabs-content > .ant-tabs-tabpane > div',
    );
    expect(tabPaneChildResetRule).toMatch(/flex:\s*0 0 auto/);

    const chipNameRule = extractRuleBody(css, '.gn-user-mgmt-target-chip-name');
    expect(chipNameRule).toMatch(/text-overflow:\s*ellipsis/);
  });

  it('renders long granted database lists in the left pane with truncated titles and selects them into the right matrix', async () => {
    const databases = Array.from({ length: 40 }, (_, index) => `service_${String(index + 1).padStart(2, '0')}_order_test`);
    const grants = databases.map((database) => ({ privilege: 'SELECT', scope: 'database', database }));
    const draft = buildDraftFromDetail({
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
      grants,
      memberOf: [],
      members: [],
      notices: [],
    });

    await act(async () => {
      root.render(
        <I18nProvider preference="en-US" systemLanguages={['en-US']} onPreferenceChange={vi.fn()}>
          <ObjectPrivilegesTab
            profile={mysqlProfile}
            draft={draft}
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

    const treePane = container.querySelector('.gn-user-mgmt-object-tree');
    const matrixPane = container.querySelector('.gn-user-mgmt-object-matrix');
    expect(treePane).not.toBeNull();
    expect(matrixPane).not.toBeNull();

    const chips = Array.from(treePane!.querySelectorAll<HTMLButtonElement>('.gn-user-mgmt-target-chip'));
    expect(chips).toHaveLength(40);
    const lastChip = chips[39];
    expect(lastChip.getAttribute('title')).toBe('service_40_order_test');
    expect(lastChip.querySelector('.gn-user-mgmt-target-chip-name')?.textContent).toBe('service_40_order_test');

    await act(async () => {
      lastChip.click();
    });
    await flush();

    expect(lastChip.classList.contains('is-selected')).toBe(true);
    expect(matrixPane!.textContent).toContain('service_40_order_test');
    expect(matrixPane!.textContent).toContain('SELECT');
    expect(matrixPane!.textContent).toContain('EXECUTE');
  });
});
