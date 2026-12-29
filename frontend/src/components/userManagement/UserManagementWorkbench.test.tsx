/** @vitest-environment jsdom */

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../TableDesignerSqlPreview', () => ({
  default: ({ sql }: { sql: string }) => <pre data-testid="sql-preview">{sql}</pre>,
}));

import { I18nProvider } from '../../i18n/provider';
import { useStore } from '../../store';
import type { SavedConnection, TabData } from '../../types';
import UserManagementWorkbench from './UserManagementWorkbench';
import type { UserManagementBackend } from './userManagementRpc';

const connection = {
  id: 'conn-mysql',
  name: 'Local MySQL',
  config: { id: 'conn-mysql', type: 'mysql', host: '127.0.0.1', port: 3306, user: 'root', password: '' },
} as unknown as SavedConnection;

const sqliteConnection = {
  id: 'conn-sqlite',
  name: 'Embedded',
  config: { id: 'conn-sqlite', type: 'sqlite', host: '', port: 0, user: '' },
} as unknown as SavedConnection;

const profile = (overrides: Record<string, unknown> = {}) => ({
  supported: true,
  readOnly: false,
  family: 'mysql',
  flavor: 'mysql',
  versionText: '8.0.36',
  currentUser: 'root@%',
  features: { roles: true },
  kinds: [
    { kind: 'user', creatable: true, identityFields: ['name', 'host'], renamable: true, supportsPassword: true },
    { kind: 'role', creatable: true, identityFields: ['name', 'host'], renamable: true, supportsPassword: false },
  ],
  editorTabs: ['general', 'advanced', 'server-privileges', 'membership', 'preview'],
  options: [
    { id: 'accountLocked', type: 'bool', tab: 'general', kinds: ['user'] },
    { id: 'maxUserConnections', type: 'int', tab: 'advanced', kinds: ['user'] },
  ],
  privileges: [{ name: 'SELECT', scopes: ['global', 'database'] }, { name: 'PROCESS', scopes: ['global'] }],
  objectScopes: ['database'],
  passwordPolicy: { minLength: 8 },
  permissions: {},
  notices: [{ code: 'mysql_db_wildcard', level: 'info', text: 'Wildcards notice' }],
  ...overrides,
});

const principals = [
  { ref: { kind: 'user', name: 'root', host: '%' }, current: true, superuser: true, tags: [] },
  { ref: { kind: 'user', name: 'app', host: '%' }, tags: [] },
  { ref: { kind: 'user', name: 'mysql.sys', host: 'localhost' }, system: true, tags: [] },
];

const createBackend = (profileOverrides: Record<string, unknown> = {}) => {
  const backend = {
    UserMgmtOverview: vi.fn(async () => ({ success: true, data: { profile: profile(profileOverrides), principals } })),
    UserMgmtDescribePrincipal: vi.fn(async () => ({
      success: true,
      data: {
        principal: { ref: { kind: 'user', name: 'app', host: '%' }, tags: [] },
        options: { accountLocked: 'false', maxUserConnections: '0' },
        grants: [{ privilege: 'SELECT', scope: 'global' }],
        memberOf: [],
      },
    })),
    UserMgmtPreview: vi.fn(async (_config: unknown, _request: unknown) => ({
      success: true,
      data: { statements: [{ display: 'ALTER USER `app`@`%` ACCOUNT LOCK', risk: 'high' }], transactional: false, fingerprint: 'fp-1' },
    })),
    UserMgmtApply: vi.fn(async () => ({ success: true, message: 'Applied 1 statement(s)', data: { results: [], executedCount: 1, failedIndex: 0 } })),
  } satisfies UserManagementBackend;
  return backend;
};

const flush = async (ms = 0) => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
};

describe('UserManagementWorkbench', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (window as any).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
    (window as any).matchMedia = (window as any).matchMedia || (() => ({
      matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    }));
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    useStore.setState({ connections: [connection, sqliteConnection] } as any);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    useStore.setState({ connections: [] } as any);
    delete (globalThis as any).IS_REACT_ACT_ENVIRONMENT;
  });

  const render = async (tab: TabData, backend: UserManagementBackend) => {
    await act(async () => {
      root.render(
        <I18nProvider preference="en-US" systemLanguages={['en-US']} onPreferenceChange={vi.fn()}>
          <UserManagementWorkbench tab={tab} backend={backend} />
        </I18nProvider>,
      );
    });
    await flush();
  };

  const tab = { id: 'user-management:conn-mysql', title: 'User management', type: 'user-management', connectionId: 'conn-mysql' } as TabData;

  it('lists principals with the server profile and hides system accounts by default', async () => {
    const backend = createBackend();
    await render(tab, backend);
    expect(backend.UserMgmtOverview).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('8.0.36');
    expect(container.textContent).toContain('root@%');
    expect(container.textContent).toContain('app@%');
    expect(container.textContent).not.toContain('mysql.sys@localhost');
    expect(container.textContent).toContain('Wildcards notice');

    const toggle = Array.from(container.querySelectorAll('label')).find((label) => label.textContent?.includes('Show system accounts'));
    await act(async () => { toggle?.querySelector('input')?.click(); });
    expect(container.textContent).toContain('mysql.sys@localhost');
  });

  it('loads details, previews option changes without any password and applies with the fingerprint', async () => {
    const backend = createBackend();
    await render(tab, backend);
    const item = Array.from(container.querySelectorAll('[role="option"]')).find((node) => node.textContent?.includes('app@%'));
    await act(async () => { (item as HTMLElement).click(); });
    await flush();
    expect(backend.UserMgmtDescribePrincipal).toHaveBeenCalledWith(expect.anything(), { ref: { kind: 'user', name: 'app', host: '%' }, database: undefined });

    const lockSwitch = container.querySelector('[data-option-id="accountLocked"] button[role="switch"]') as HTMLButtonElement;
    await act(async () => { lockSwitch.click(); });
    await flush(500);
    expect(backend.UserMgmtPreview).toHaveBeenCalled();
    const previewCalls = backend.UserMgmtPreview.mock.calls;
    const previewRequest = previewCalls[previewCalls.length - 1]?.[1] as Record<string, unknown>;
    expect(previewRequest).toMatchObject({ action: 'alter', target: { name: 'app', host: '%' }, options: { accountLocked: 'true' } });
    expect(JSON.stringify(previewRequest)).not.toContain('"password":"');
    expect(container.textContent).toContain('1 unsaved change(s)');

    const applyButton = Array.from(container.querySelectorAll('button')).find((button) => button.textContent?.includes('Review and apply')) as HTMLButtonElement;
    await act(async () => { applyButton.click(); });
    await flush();
    const execute = Array.from(document.querySelectorAll('button')).find((button) => button.textContent === 'Apply') as HTMLButtonElement;
    await act(async () => { execute.click(); });
    await flush();
    expect(backend.UserMgmtApply).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'alter' }), 'fp-1');
    expect(document.body.textContent).toContain('Applied 1 statement(s)');
  });

  it('disables writes for a read-only profile', async () => {
    const backend = createBackend({ readOnly: true });
    await render(tab, backend);
    const newButton = Array.from(container.querySelectorAll('button')).find((button) => button.textContent?.includes('New')) as HTMLButtonElement;
    expect(newButton.disabled).toBe(true);
    expect(container.textContent).toContain('View only');
  });

  it('shows the connection picker for the unbound tab and disables unsupported sources', async () => {
    await render({ ...tab, id: 'user-management:picker', connectionId: '' }, createBackend());
    const items = Array.from(container.querySelectorAll('[role="listitem"]')) as HTMLButtonElement[];
    const sqlite = items.find((item) => item.textContent?.includes('Embedded'));
    const mysql = items.find((item) => item.textContent?.includes('Local MySQL'));
    expect(mysql?.disabled).toBe(false);
    expect(sqlite?.disabled).toBe(true);
  });

  it('keeps the editor mounted without spinner flicker on fast principal switches and delays overlay for slow switches', async () => {
    let resolveRoot: ((value: unknown) => void) | null = null;
    const backend = createBackend();
    backend.UserMgmtDescribePrincipal = vi.fn(async (_config: unknown, request: unknown) => {
      const ref = (request as { ref?: { name?: string; host?: string } })?.ref;
      if (ref?.name === 'root') {
        return await new Promise((resolve) => {
          resolveRoot = resolve;
        });
      }
      return {
        success: true,
        data: {
          principal: { ref: { kind: 'user', name: 'app', host: '%' }, tags: [] },
          options: { accountLocked: 'false', maxUserConnections: '0' },
          grants: [],
          memberOf: [],
        },
      };
    });

    await render(tab, backend);
    const appItem = Array.from(container.querySelectorAll('[role="option"]')).find((node) => node.textContent?.includes('app@%')) as HTMLElement;
    const rootItem = Array.from(container.querySelectorAll('[role="option"]')).find((node) => node.textContent?.includes('root@%')) as HTMLElement;

    await act(async () => { appItem.click(); });
    await flush();
    const editorBefore = container.querySelector('.gn-user-mgmt-editor');
    expect(editorBefore).not.toBeNull();
    expect((container.querySelector('#gn-user-mgmt-name') as HTMLInputElement)?.value).toBe('app');

    // Switch to root while RPC is pending: editor remains mounted with zero spinner flash before 160ms.
    await act(async () => { rootItem.click(); });
    await flush(30);
    expect(container.querySelector('.gn-user-mgmt-editor')).toBe(editorBefore);
    expect(container.querySelector('.gn-user-mgmt-loading')).toBeNull();
    expect(container.querySelector('.gn-user-mgmt-switching-overlay')).toBeNull();
    expect((container.querySelector('#gn-user-mgmt-name') as HTMLInputElement)?.value).toBe('app');

    // After 160ms slow threshold, a non-destructive overlay appears without unmounting the editor.
    await flush(170);
    expect(container.querySelector('.gn-user-mgmt-editor')).toBe(editorBefore);
    expect(container.querySelector('.gn-user-mgmt-switching-overlay')).not.toBeNull();

    // Resolving root updates the same mounted editor in-place and clears the overlay.
    await act(async () => {
      resolveRoot?.({
        success: true,
        data: {
          principal: { ref: { kind: 'user', name: 'root', host: '%' }, current: true, superuser: true, tags: [] },
          options: { accountLocked: 'false', maxUserConnections: '0' },
          grants: [],
          memberOf: [],
        },
      });
    });
    await flush();
    expect(container.querySelector('.gn-user-mgmt-editor')).toBe(editorBefore);
    expect(container.querySelector('.gn-user-mgmt-switching-overlay')).toBeNull();
    expect((container.querySelector('#gn-user-mgmt-name') as HTMLInputElement)?.value).toBe('root');
  });

  it('disables apply, discard, and editor controls during the 160ms stale-draft switch window', async () => {
    let resolveRoot: ((value: unknown) => void) | null = null;
    const backend = createBackend();
    backend.UserMgmtDescribePrincipal = vi.fn(async (_config: unknown, request: unknown) => {
      const ref = (request as { ref?: { name?: string; host?: string } })?.ref;
      if (ref?.name === 'root') {
        return await new Promise((resolve) => {
          resolveRoot = resolve;
        });
      }
      return {
        success: true,
        data: {
          principal: { ref: { kind: 'user', name: 'app', host: '%' }, tags: [] },
          options: { accountLocked: 'false', maxUserConnections: '0' },
          grants: [],
          memberOf: [],
        },
      };
    });

    await render(tab, backend);
    const appItem = Array.from(container.querySelectorAll('[role="option"]')).find((node) => node.textContent?.includes('app@%')) as HTMLElement;
    const rootItem = Array.from(container.querySelectorAll('[role="option"]')).find((node) => node.textContent?.includes('root@%')) as HTMLElement;

    await act(async () => { appItem.click(); });
    await flush();

    // Make an edit on app so Apply and Discard become enabled.
    const lockSwitch = () => container.querySelector('[data-option-id="accountLocked"] button[role="switch"]') as HTMLButtonElement;
    const findFooterButton = (label: string) => Array.from(container.querySelectorAll('.gn-user-mgmt-footer button'))
      .find((button) => button.textContent?.includes(label)) as HTMLButtonElement;

    await act(async () => { lockSwitch().click(); });
    await flush(500);
    expect(findFooterButton('Review and apply').disabled).toBe(false);
    expect(findFooterButton('Discard').disabled).toBe(false);
    expect(lockSwitch().disabled).toBe(false);

    // Click root while RPC stays pending: within the <160ms delay window (no overlay yet),
    // stale draft for app must not be mutable or applicable.
    await act(async () => { rootItem.click(); });
    await flush(30);
    expect(container.querySelector('.gn-user-mgmt-switching-overlay')).toBeNull();
    expect((container.querySelector('#gn-user-mgmt-name') as HTMLInputElement)?.value).toBe('app');
    expect(findFooterButton('Review and apply').disabled).toBe(true);
    expect(findFooterButton('Discard').disabled).toBe(true);
    expect(lockSwitch().disabled).toBe(true);

    // Resolving root finishes the switch and re-enables editing for root.
    await act(async () => {
      resolveRoot?.({
        success: true,
        data: {
          principal: { ref: { kind: 'user', name: 'root', host: '%' }, current: true, superuser: true, tags: [] },
          options: { accountLocked: 'false', maxUserConnections: '0' },
          grants: [],
          memberOf: [],
        },
      });
    });
    await flush();
    expect((container.querySelector('#gn-user-mgmt-name') as HTMLInputElement)?.value).toBe('root');
    expect(lockSwitch().disabled).toBe(false);
    expect(backend.UserMgmtApply).not.toHaveBeenCalled();
  });

  it('does not refetch overview or detail or wipe unsaved draft when UI language changes', async () => {
    const backend = createBackend();
    await render(tab, backend);
    const appItem = Array.from(container.querySelectorAll('[role="option"]')).find((node) => node.textContent?.includes('app@%')) as HTMLElement;
    await act(async () => { appItem.click(); });
    await flush();

    const lockSwitch = container.querySelector('[data-option-id="accountLocked"] button[role="switch"]') as HTMLButtonElement;
    await act(async () => { lockSwitch.click(); });
    await flush();
    expect(lockSwitch.getAttribute('aria-checked')).toBe('true');
    expect(backend.UserMgmtOverview).toHaveBeenCalledTimes(1);
    expect(backend.UserMgmtDescribePrincipal).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.render(
        <I18nProvider preference="zh-CN" systemLanguages={['zh-CN']} onPreferenceChange={vi.fn()}>
          <UserManagementWorkbench tab={tab} backend={backend} />
        </I18nProvider>,
      );
    });
    await flush();

    expect(backend.UserMgmtOverview).toHaveBeenCalledTimes(1);
    expect(backend.UserMgmtDescribePrincipal).toHaveBeenCalledTimes(1);
    const lockSwitchAfter = container.querySelector('[data-option-id="accountLocked"] button[role="switch"]') as HTMLButtonElement;
    expect(lockSwitchAfter.getAttribute('aria-checked')).toBe('true');
  });
});
