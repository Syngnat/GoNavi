import React from 'react';
import { act, create } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import type { PluginStatus } from '../../../plugins/types';
import { makeCellKey } from '../core/dataGridCellKeys';

vi.mock('../../../i18n/provider', () => ({
  useOptionalI18n: () => ({ t: (key: string) => key }),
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
  const Input = Object.assign(
    (props: Record<string, unknown>) => React.createElement('input', { 'data-component': 'input', ...props }),
    {
      TextArea: (props: Record<string, unknown>) =>
        React.createElement('textarea', { 'data-component': 'textarea', ...props }),
    },
  );
  return {
    Button: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) =>
      React.createElement('button', { type: 'button', 'data-component': 'button', ...props }, children),
    Input,
    Select: (props: Record<string, unknown>) => React.createElement('div', { 'data-component': 'select', ...props }),
    Tooltip: ({ children }: React.PropsWithChildren) => React.createElement(React.Fragment, null, children),
    Modal: ({
      open,
      children,
      footer,
    }: React.PropsWithChildren<{ open?: boolean; footer?: React.ReactNode }>) =>
      open ? React.createElement('div', { 'data-component': 'modal' }, children, footer) : null,
  };
});

import {
  collectPluginCellRenderers,
  DATAGRID_CELL_RENDERERS_PERMISSION,
  normalizeDecodedCellOutput,
  type CellRendererPluginBridge,
} from './usePluginCellRenderers';
import {
  deriveInitialCellSeed,
  PluginCellRendererModal,
  PluginCellRendererToolbarTrigger,
} from './PluginCellRendererModal';

function makeRendererPlugin(
  id: string,
  state: PluginStatus['state'],
  options?: {
    permissions?: string[];
    formatHints?: string[];
    rendererId?: string;
    title?: string;
  },
): PluginStatus {
  return {
    manifest: {
      schemaVersion: 1,
      apiVersion: 1,
      id,
      name: options?.title ?? 'Binary Codec',
      version: '1.0.0',
      permissions: options?.permissions ?? [DATAGRID_CELL_RENDERERS_PERMISSION],
      contributes: {
        ...({
          dataGridCellRenderers: [
            {
              id: options?.rendererId ?? 'jwt-decoder',
              title: options?.title ?? 'JWT & Base64 Decoder',
              command: 'codec.decodeCell',
              formatHints: options?.formatHints ?? ['auto', 'jwt', 'base64'],
            },
          ],
        } as Record<string, unknown>),
      },
    },
    digest: 'e'.repeat(64),
    state,
    desiredEnabled: state === 'running',
    generation: 1,
    installedAt: 'now',
  };
}

describe('DataGrid plugin cell renderers', () => {
  it('discovers only active running plugins declaring ui.datagrid-renderers and seeds initial cell context', () => {
    const active = makeRendererPlugin('com.gonavi.codec', 'running');
    const legacyPerm = makeRendererPlugin('com.gonavi.legacy', 'running', {
      permissions: ['datagrid.renderers'],
    });
    const faulted = makeRendererPlugin('com.gonavi.broken-codec', 'faulted');
    expect(collectPluginCellRenderers([active, legacyPerm, faulted]).map((r) => r.pluginId)).toEqual([
      'com.gonavi.codec',
    ]);

    const seed = deriveInitialCellSeed({
      selectedCells: new Set([makeCellKey('row-1', 'payload_bin')]),
      copiedCellPatch: { values: { payload_bin: 'eyJhbGciOiJIUzI1NiJ9' } },
      displayColumnNames: ['id', 'payload_bin'],
    });
    expect(seed).toEqual({
      columnName: 'payload_bin',
      rawValue: 'eyJhbGciOiJIUzI1NiJ9',
      formatHint: 'auto',
    });
  });

  it('hides the DataGrid toolbar trigger when zero renderer plugins are running', async () => {
    const bridge: CellRendererPluginBridge = {
      list: vi.fn().mockResolvedValue([makeRendererPlugin('com.gonavi.codec', 'disabled')]),
      invoke: vi.fn(),
    };
    let view: ReturnType<typeof create> | undefined;
    await act(async () => {
      view = create(<PluginCellRendererToolbarTrigger bridge={bridge} />);
    });
    expect(view!.toJSON()).toBeNull();
    view!.unmount();
  });

  it('invokes plugin decode command and renders inert text/key-value output without HTML injection', async () => {
    const untrustedHtmlPayload = '<img src=x onerror=alert(1)>';
    const invoke = vi.fn().mockResolvedValue({
      sub: 'user-42',
      note: untrustedHtmlPayload,
    });
    const bridge: CellRendererPluginBridge = {
      list: vi.fn().mockResolvedValue([makeRendererPlugin('com.gonavi.codec', 'running')]),
      invoke,
    };

    let view: ReturnType<typeof create> | undefined;
    await act(async () => {
      view = create(
        <PluginCellRendererToolbarTrigger
          selectedCells={new Set([makeCellKey('row-7', 'auth_token')])}
          copiedCellPatch={{ values: { auth_token: 'raw.jwt.token' } }}
          displayColumnNames={['id', 'auth_token']}
          dbType="postgresql"
          tableName="sessions"
          bridge={bridge}
        />,
      );
    });

    const trigger = view!.root.findByProps({ 'data-testid': 'plugin-cell-renderer-trigger' });
    act(() => {
      trigger.props.onClick();
    });

    const decodeBtn = view!.root
      .findAllByProps({ 'data-component': 'button' })
      .find((btn) => btn.children.includes('plugin.datagrid_renderer.decode_action'))!;
    await act(async () => {
      await decodeBtn.props.onClick();
    });

    expect(invoke).toHaveBeenCalledWith('com.gonavi.codec', 'codec.decodeCell', {
      columnName: 'auth_token',
      rawValue: 'raw.jwt.token',
      formatHint: 'auto',
      dbType: 'postgresql',
      tableName: 'sessions',
    });

    const kv = view!.root.findByProps({ 'data-testid': 'plugin-cell-renderer-kv' });
    expect(kv.findAllByType('img')).toHaveLength(0);
    const dds = kv.findAllByType('dd');
    expect(dds.map((node) => node.children.join(''))).toEqual(['user-42', untrustedHtmlPayload]);

    expect(normalizeDecodedCellOutput(['a', 'b']).kind).toBe('json');
    expect(normalizeDecodedCellOutput('plain decoded string').kind).toBe('text');
    view!.unmount();
  });

  it('preserves user-edited rawValue across plugin switches and discards stale async decode completions', async () => {
    const renderers = collectPluginCellRenderers([
      makeRendererPlugin('com.gonavi.jwt', 'running', {
        rendererId: 'jwt',
        title: 'JWT Codec',
        formatHints: ['jwt', 'base64'],
      }),
      makeRendererPlugin('com.gonavi.proto', 'running', {
        rendererId: 'proto',
        title: 'Proto Codec',
        formatHints: ['protobuf', 'hex'],
      }),
    ]);

    let resolveFirst: ((val: ReturnType<typeof normalizeDecodedCellOutput>) => void) | null = null;
    const onInvoke = vi.fn().mockImplementation((entry: { key: string }) => {
      if (entry.key === 'com.gonavi.jwt:jwt') {
        return new Promise<ReturnType<typeof normalizeDecodedCellOutput>>((resolve) => {
          resolveFirst = resolve;
        });
      }
      return Promise.resolve(normalizeDecodedCellOutput('fresh-proto-output'));
    });

    let view: ReturnType<typeof create> | undefined;
    await act(async () => {
      view = create(
        <PluginCellRendererModal
          open
          renderers={renderers}
          initialColumnName="col_a"
          initialRawValue="initial_seed"
          initialFormatHint="jwt"
          onInvoke={onInvoke}
          onClose={vi.fn()}
        />,
      );
    });

    // User edits rawValue manually
    act(() => {
      view!.root.findByProps({ 'data-component': 'textarea' }).props.onChange({
        target: { value: 'user_pasted_payload' },
      });
    });

    // Start first decode on JWT plugin (remains in-flight)
    const decodeBtn = () =>
      view!.root
        .findAllByProps({ 'data-component': 'button' })
        .find((btn) => btn.children.includes('plugin.datagrid_renderer.decode_action'))!;
    act(() => {
      void decodeBtn().props.onClick();
    });

    // Re-rendering with a fresh renderers array reference (e.g. window focus) must NOT wipe user_pasted_payload
    await act(async () => {
      view!.update(
        <PluginCellRendererModal
          open
          renderers={[...renderers]}
          initialColumnName="col_a"
          initialRawValue="initial_seed"
          initialFormatHint="jwt"
          onInvoke={onInvoke}
          onClose={vi.fn()}
        />,
      );
    });
    expect(view!.root.findByProps({ 'data-component': 'textarea' }).props.value).toBe('user_pasted_payload');

    // Switch Decoder Plugin to Proto Codec while JWT decode is still pending
    const pluginSelect = view!.root
      .findAllByProps({ 'data-component': 'select' })
      .find((s) => s.props['aria-label'] === 'plugin.datagrid_renderer.renderer_label')!;
    act(() => {
      pluginSelect.props.onChange('com.gonavi.proto:proto');
    });

    // User-edited rawValue is preserved, formatHint coerced to valid member 'protobuf'
    expect(view!.root.findByProps({ 'data-component': 'textarea' }).props.value).toBe('user_pasted_payload');
    const hintSelect = view!.root
      .findAllByProps({ 'data-component': 'select' })
      .find((s) => s.props['aria-label'] === 'plugin.datagrid_renderer.format_hint_label')!;
    expect(hintSelect.props.value).toBe('protobuf');

    // Stale completion from JWT plugin arrives AFTER switching -> must be discarded!
    await act(async () => {
      resolveFirst?.(normalizeDecodedCellOutput('stale-jwt-output'));
    });
    expect(view!.root.findAllByProps({ 'data-testid': 'plugin-cell-renderer-output' })).toHaveLength(0);

    // Triggering decode on the newly selected Proto plugin renders fresh output with preserved rawValue
    await act(async () => {
      await decodeBtn().props.onClick();
    });
    expect(onInvoke).toHaveBeenLastCalledWith(
      expect.objectContaining({ key: 'com.gonavi.proto:proto' }),
      expect.objectContaining({ rawValue: 'user_pasted_payload', formatHint: 'protobuf' }),
    );
    const out = view!.root.findByProps({ 'data-testid': 'plugin-cell-renderer-output' });
    expect(out.findByType('code').children.join('')).toBe('fresh-proto-output');
    view!.unmount();
  });
});
