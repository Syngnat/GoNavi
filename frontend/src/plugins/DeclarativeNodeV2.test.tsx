import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestInstance } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../i18n/provider', () => ({
  useI18n: () => ({ t: (key: string, params?: { defaultValue?: string }) => params?.defaultValue ?? key }),
}));
vi.mock('antd', () => ({
  Typography: { Paragraph: (p: React.HTMLAttributes<HTMLElement>) => <p>{p.children}</p> },
  Alert: ({ type, message, description }: { type?: string; message?: string; description?: string }) => (
    <div role="alert" data-alert-type={type}>{message}{description ? `:${description}` : ''}</div>
  ),
  Button: ({ htmlType, danger, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { htmlType?: 'submit' | 'button'; danger?: boolean }) => (
    <button type={htmlType ?? 'button'} data-danger={danger ? 'true' : undefined} {...rest} />
  ),
  Table: () => <table />,
}));

import { DeclarativePanel } from './DeclarativePanel';
import { computeUnifiedLineDiff } from './DeclarativeNodeV2';
import { validateUINode } from './uiValidation';
import type { PluginCommand, UINode } from './types';

const commands: PluginCommand[] = [
  { id: 'refresh', title: 'Refresh' },
  { id: 'applyConfig', title: 'Apply' },
];

describe('Declarative UI v2 validation and rendering', () => {
  it('validates and renders all rich v2 node types statically', () => {
    const body: UINode = {
      type: 'section',
      title: 'Cluster Health',
      text: 'Realtime diagnostics',
      children: [
        {
          type: 'split',
          children: [
            {
              type: 'card',
              title: 'Primary Node',
              badge: 'Online',
              tone: 'success',
              children: [
                { type: 'stat', title: 'QPS', value: '18,240', text: '+6%', tone: 'info' },
                { type: 'badge', title: 'RW', tone: 'success' },
                { type: 'progress', title: 'Memory', percent: 72, tone: 'warning' },
                { type: 'alert', title: 'Warning', text: 'High load', tone: 'danger' },
              ],
            },
            {
              type: 'column',
              children: [
                { type: 'key-value', title: 'Config', items: [{ label: 'Engine', value: 'InnoDB', mono: true }] },
                { type: 'code', title: 'Slow SQL', text: 'SELECT * FROM orders;', language: 'sql' },
                { type: 'diff', title: 'DDL Delta', before: 'INT\nVARCHAR(32)', after: 'BIGINT\nVARCHAR(32)', language: 'sql' },
                { type: 'log', title: 'Recent Logs', lines: ['[INFO] boot ok', '[WARN] slow query'] },
                { type: 'empty', title: 'No replication lag', text: '0 ms behind master' },
              ],
            },
          ],
        },
      ],
    };

    expect(validateUINode(body, new Set(['refresh', 'applyConfig']))).toEqual(body);
    expect(() => validateUINode({
      type: 'table',
      columns: [{ key: 'id', title: 'ID' }],
      rows: [{ id: 1, undeclaredCol: 'bad' }],
    }, new Set())).toThrow(/invalid_schema/);
    const html = renderToStaticMarkup(
      <DeclarativePanel body={body} commands={commands} disabled={false} invoke={vi.fn()} />,
    );
    expect(html).toContain('Cluster Health');
    expect(html).toContain('18,240');
    expect(html).toContain('InnoDB');
    expect(html).toContain('SELECT * FROM orders;');
    expect(html).toContain('BIGINT');
    expect(html).toContain('[WARN] slow query');
    expect(html).toContain('72%');
    expect(html).toContain('data-alert-type="error"');
  });

  it('computes unified line diff additions, deletions and unchanged lines', () => {
    const diff = computeUnifiedLineDiff('alpha\nbeta\ngamma', 'alpha\nbeta2\ngamma\ndelta');
    expect(diff).toEqual([
      { kind: 'same', oldNo: 1, newNo: 1, text: 'alpha' },
      { kind: 'del', oldNo: 2, text: 'beta' },
      { kind: 'add', newNo: 2, text: 'beta2' },
      { kind: 'same', oldNo: 3, newNo: 3, text: 'gamma' },
      { kind: 'add', newNo: 4, text: 'delta' },
    ]);
  });

  it('supports interactive tabs, collapsible toggle, button confirm and form submission', () => {
    const invoke = vi.fn();
    const body: UINode = {
      type: 'tabs',
      children: [
        {
          type: 'collapsible',
          title: 'Danger Zone',
          badge: 'Admin',
          defaultOpen: true,
          children: [
            { type: 'button', title: 'Drop Cache', command: 'refresh', arguments: { force: true }, tone: 'danger', confirm: 'Confirm cache drop?' },
          ],
        },
        {
          type: 'form',
          title: 'Pool Settings',
          badge: 'Save Pool',
          command: 'applyConfig',
          confirm: 'Apply pool changes?',
          arguments: { cluster: 'main' },
          fields: [
            { name: 'host', label: 'Host', kind: 'text', defaultValue: '127.0.0.1' },
            { name: 'maxConns', label: 'Max Conns', kind: 'number', defaultValue: 20 },
            { name: 'mode', label: 'Mode', kind: 'select', defaultValue: 'rw', options: [{ label: 'RW', value: 'rw' }, { label: 'RO', value: 'ro' }] },
            { name: 'ssl', label: 'SSL', kind: 'switch', defaultValue: true },
          ],
        },
      ],
    };

    const tree = create(<DeclarativePanel body={body} commands={commands} disabled={false} invoke={invoke} />);
    const findButtons = (): ReactTestInstance[] => tree.root.findAllByType('button');

    // Click Drop Cache -> opens confirmation dialog instead of invoking immediately.
    const dropBtn = findButtons().find((b) => b.children.includes('Drop Cache'))!;
    act(() => { dropBtn.props.onClick(); });
    expect(invoke).not.toHaveBeenCalled();

    const confirmBtn = findButtons().find((b) => b.children.includes('Confirm'))!;
    act(() => { confirmBtn.props.onClick(); });
    expect(invoke).toHaveBeenCalledWith('refresh', { force: true });

    // Switch to second tab ("Pool Settings") and submit form with updated inputs.
    const secondTab = findButtons().find((b) => b.props.role === 'tab' && b.children.includes('Pool Settings'))!;
    act(() => { secondTab.props.onClick(); });

    const inputs = tree.root.findAllByType('input');
    const hostInput = inputs.find((i) => i.props['aria-label'] === 'Host')!;
    const maxInput = inputs.find((i) => i.props['aria-label'] === 'Max Conns')!;
    act(() => {
      hostInput.props.onChange({ target: { value: '10.0.0.8' } });
      maxInput.props.onChange({ target: { value: '64' } });
    });

    const formEl = tree.root.findByType('form');
    act(() => { formEl.props.onSubmit({ preventDefault: () => undefined }); });
    // Confirm dialog appears before invoking form command.
    expect(invoke).toHaveBeenCalledTimes(1);
    const formConfirmBtn = findButtons().find((b) => b.children.includes('Confirm'))!;
    act(() => { formConfirmBtn.props.onClick(); });
    expect(invoke).toHaveBeenLastCalledWith('applyConfig', {
      cluster: 'main',
      host: '10.0.0.8',
      maxConns: 64,
      mode: 'rw',
      ssl: true,
    });

    // Re-rendering with disabled=true or updated node resets open confirm dialogs, form values and active tab.
    act(() => { formEl.props.onSubmit({ preventDefault: () => undefined }); });
    expect(findButtons().some((b) => b.children.includes('Confirm'))).toBe(true);
    act(() => {
      tree.update(<DeclarativePanel body={body} commands={commands} disabled={true} invoke={invoke} />);
    });
    expect(findButtons().some((b) => b.children.includes('Confirm'))).toBe(false);
    expect(tree.root.findAllByType('input').find((i) => i.props['aria-label'] === 'Host')?.props.value).toBe('127.0.0.1');

    const nextBody: UINode = { ...body, children: [...(body.children ?? [])] };
    act(() => {
      tree.update(<DeclarativePanel body={nextBody} commands={commands} disabled={false} invoke={invoke} />);
    });
    const firstTab = findButtons().find((b) => b.props.role === 'tab' && b.children.includes('Danger Zone'))!;
    expect(firstTab.props['aria-selected']).toBe(true);
    tree.unmount();
  });
});
