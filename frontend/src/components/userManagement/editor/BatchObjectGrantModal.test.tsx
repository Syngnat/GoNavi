/** @vitest-environment jsdom */

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../../i18n/provider';
import { normalizeProfile } from '../userManagementModel';
import BatchObjectGrantModal from './BatchObjectGrantModal';

const profile = normalizeProfile({
  supported: true,
  family: 'mysql',
  features: { grantOption: true },
  privileges: [
    { name: 'SELECT', scopes: ['database', 'table'] },
    { name: 'UPDATE', scopes: ['table'] },
  ],
  objectScopes: ['database', 'table'],
});

const flush = async (ms = 0) => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
};

const buttonWithText = (text: string) => Array.from(document.querySelectorAll('button'))
  .find((button) => button.textContent?.trim() === text) as HTMLButtonElement | undefined;

describe('BatchObjectGrantModal', () => {
  let container: HTMLDivElement;
  let root: Root;
  let computedStyle: typeof window.getComputedStyle;

  beforeEach(() => {
    (window as any).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
    (window as any).matchMedia = (window as any).matchMedia || (() => ({
      matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    }));
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    computedStyle = window.getComputedStyle;
    window.getComputedStyle = ((element: Element) => computedStyle(element)) as typeof window.getComputedStyle;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    window.getComputedStyle = computedStyle;
    delete (globalThis as any).IS_REACT_ACT_ENVIRONMENT;
  });

  it('fuzzy-searches tables and merges the selected privileges into the draft', async () => {
    const loadTables = vi.fn(async () => ['orders', 'order_items', 'users']);
    const onApply = vi.fn();
    const onClose = vi.fn();
    await act(async () => {
      root.render(
        <I18nProvider preference="en-US" systemLanguages={['en-US']} onPreferenceChange={vi.fn()}>
          <BatchObjectGrantModal
            open
            profile={profile}
            layout="database"
            database="sales"
            databases={['sales', 'hr']}
            draftGrants={[]}
            writable
            loadTables={loadTables}
            onApply={onApply}
            onClose={onClose}
          />
        </I18nProvider>,
      );
    });
    await flush();
    expect(loadTables).toHaveBeenCalledWith('sales');

    const search = document.body.querySelector('input[placeholder="Search tables"]') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      setter?.call(search, 'ORDER');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flush();
    expect(document.body.textContent).toContain('sales.orders');
    expect(document.body.textContent).toContain('sales.order_items');
    expect(document.body.textContent).not.toContain('sales.users');

    await act(async () => buttonWithText('Select current results')?.click());
    const selectPrivilege = Array.from(document.querySelectorAll('.gn-user-mgmt-batch-privilege-list label'))
      .find((label) => label.textContent?.trim() === 'SELECT') as HTMLLabelElement | undefined;
    await act(async () => selectPrivilege?.querySelector('input')?.click());
    await flush();
    expect(buttonWithText('Add to draft')?.disabled).toBe(false);

    await act(async () => buttonWithText('Add to draft')?.click());
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply.mock.calls[0]?.[0]).toEqual([
      { privilege: 'SELECT', scope: 'table', database: 'sales', object: 'orders' },
      { privilege: 'SELECT', scope: 'table', database: 'sales', object: 'order_items' },
    ]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
