import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildOverlayWorkbenchTheme } from '../../utils/overlayWorkbenchTheme';
import type { ProviderCheckResult } from '../../utils/aiProviderManagement';

const bridge = vi.hoisted(() => ({ capabilities: vi.fn(), models: vi.fn(), contextProfile: vi.fn() }));
vi.mock('../../../wailsjs/go/aiservice/Service', () => ({
  AIGetCLICapabilities: bridge.capabilities,
  AIGetCLIModelCatalog: bridge.models,
  AIGetModelContextProfile: bridge.contextProfile,
}));
vi.mock('@ant-design/icons', () => Object.fromEntries([
  'ApiOutlined', 'AppstoreOutlined', 'CheckOutlined', 'CopyOutlined', 'DeleteOutlined', 'EditOutlined', 'ExportOutlined', 'EyeInvisibleOutlined', 'EyeOutlined', 'KeyOutlined', 'LinkOutlined',
  'LoadingOutlined', 'PlusOutlined', 'RobotOutlined', 'SearchOutlined', 'CloudOutlined', 'ExperimentOutlined', 'ThunderboltOutlined', 'InfoCircleOutlined',
  'DownOutlined', 'RightOutlined', 'LeftOutlined', 'CloseOutlined', 'QuestionCircleOutlined', 'SyncOutlined',
].map((name) => [name, () => <i aria-hidden="true" />])));
vi.mock('antd', () => {
  const Input = Object.assign((props: any) => <input {...props} />, { Password: (props: any) => <input {...props} /> });
  const Form = Object.assign(({ children, ...props }: any) => <form {...props}>{children}</form>, {
    Item: ({ children, name, label, extra, ...props }: any) => <div {...props} data-field={name}>{label}{children}{extra}</div>,
    useWatch: (name: string, options: any) => (options.form || options).getFieldValue(name),
  });
  return {
    Form, Input,
    // SqlAiCompletionToggle renders an antd Switch; without this stub the whole
    // file fails to mount on an import the mock never declared.
    Switch: ({ checked, onChange, ...props }: any) => (
      <input
        type="checkbox"
        {...props}
        checked={Boolean(checked)}
        onChange={(event) => onChange?.(event.target.checked)}
      />
    ),
    Select: React.forwardRef((props: any, ref: any) => <>
      <select ref={ref} {...props} />
      {typeof props.popupRender === 'function' ? props.popupRender(<div data-select-menu="true" />)
        : typeof props.dropdownRender === 'function' ? props.dropdownRender(<div data-select-menu="true" />) : null}
    </>),
    Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
    Space: ({ children, ...props }: any) => <div {...props}>{children}</div>,
    Tooltip: ({ children }: any) => <>{children}</>,
    Popconfirm: ({ children, ...props }: any) => <span data-popconfirm="true" {...props}>{children}</span>,
    Dropdown: Object.assign(({ children }: any) => <>{children}</>, {
      Button: ({ children, menu, ...props }: any) => <>
        <button {...props} data-dropdown-main="true">{children}</button>
        {(menu?.items || []).map((item: any) => (
          <button key={item.key} data-dropdown-item={item.key} disabled={item.disabled}
            onClick={() => menu.onClick?.({ key: item.key })}>{item.label}</button>
        ))}
      </>,
    }),
  };
});
import AISettingsProvidersSection, { REVEAL_ERROR_SELECTOR, revealFirstErrorIn } from './AISettingsProvidersSection';
import { findPreset, PROVIDER_PRESETS } from './aiSettingsModalConfig';
import { setModelCatalogLoaderForTests } from './useModelsDevCatalog';

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const presets = [
  { key: 'openai', label: 'OpenAI', backendType: 'openai', defaultBaseUrl: 'https://api.openai.com/v1', desc: '', icon: null },
  {
    key: 'anthropic', label: 'Claude', backendType: 'anthropic', defaultBaseUrl: 'https://api.anthropic.com', desc: '', icon: null,
    defaultModeKey: 'api', modes: [
      { key: 'api', label: 'API Key', backendType: 'anthropic', defaultBaseUrl: 'https://api.anthropic.com' },
      { key: 'subscription', label: 'Claude Subscription', backendType: 'custom', fixedApiFormat: 'claude-cli', authMode: 'local-cli', defaultBaseUrl: '' },
    ],
  },
  { key: 'grok', fixedApiFormat: 'grok-cli', label: 'Grok Subscription', authMode: 'local-cli', backendType: 'custom', defaultBaseUrl: '', desc: '', icon: null },
];
const capability = { apiFormat: 'grok-cli', command: 'grok', supportsModelDiscovery: true, supportsEffort: true, effortValues: ['low', 'high'], effortValuesVerified: true, defaultModel: 'configured-model', defaultEffort: 'high' };
const claudeCapability = { ...capability, apiFormat: 'claude-cli', command: 'claude' };
const codexCapability = { ...capability, apiFormat: 'codex-cli', command: 'codex', effortValues: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'] };
const renderedText = (node: any): string => typeof node === 'string' ? node
  : Array.isArray(node) ? node.map(renderedText).join(' ') : renderedText(node?.children || []);
const elementText = (node: any): string => node === null || node === undefined || node === false || node === true ? ''
  : typeof node === 'string' || typeof node === 'number' ? String(node)
    : Array.isArray(node) ? node.map(elementText).join(' ') : elementText(node?.props?.children);

describe('provider settings mounted controls', () => {
  let renderer: ReactTestRenderer | undefined;
  let props: any;
  let values: Record<string, unknown>;
  let stored: Map<string, string>;
  const render = async (patch: Record<string, unknown> = {}) => {
    props = { ...props, ...patch };
    await act(async () => {
      if (renderer) renderer.update(<AISettingsProvidersSection {...props} />);
      else renderer = create(<AISettingsProvidersSection {...props} />);
    });
  };
  const modelBubbleIds = () => renderer!.root
    .findByProps({ 'data-testid': 'ai-provider-model-bubbles' })
    .findAll((node) => node.type === 'button' && typeof node.props['data-model-id'] === 'string' && node.props['data-model-id'] !== '')
    .map((node) => String(node.props['data-model-id']));
  const syncButtons = () => renderer!.root.findAll(
    (node) => node.type === 'button' && String(node.props.className || '').split(/\s+/).includes('gonavi-ai-provider-model-sync'),
  );
  const syncButton = () => syncButtons()[0];
  const rows = () => renderer!.root.findAll((node) => node.type === 'button' && node.props.className === 'gonavi-ai-provider-select');
  const presetSelects = () => renderer!.root.findAll((node) => node.type === 'select' && String(node.props.className || '').split(/\s+/).includes('gonavi-ai-provider-preset-select'));
  const presetSelect = () => presetSelects()[0];
  const endpointSelector = () => renderer!.root.findAll((node) => node.type === 'select' && node.props.className === 'gonavi-ai-provider-endpoint-select')[0];
  const chooseEndpoint = async (endpoint: string) => { await act(async () => endpointSelector().props.onChange(endpoint)); };
  beforeEach(() => {
    vi.resetAllMocks();
    stored = new Map();
    vi.stubGlobal('window', { localStorage: { getItem: (key: string) => stored.get(key) || null, setItem: (key: string, value: string) => stored.set(key, value) } });
    bridge.capabilities.mockResolvedValue([capability, claudeCapability, codexCapability]);
    bridge.contextProfile.mockResolvedValue(null);
    bridge.models.mockResolvedValue({
      models: ['discovered-model'], source: 'cli', stale: false, defaultModel: '', modelCapabilities: null,
    });
    values = { model: 'typed-model', models: ['my-model'], effort: 'low' };
    props = {
      providers: [
        { id: 'b', name: 'Work alias', type: 'custom', apiFormat: 'codex-cli', authMode: 'local-cli', model: 'model-b' },
        { id: 'a', name: 'Personal alias', type: 'custom', apiFormat: 'grok-cli', authMode: 'local-cli', model: 'model-a' },
      ],
      activeProviderId: 'b', editingProvider: null, isEditing: false,
      form: { getFieldValue: vi.fn((key) => values[key]), setFieldValue: vi.fn(), setFieldsValue: vi.fn() },
      providerPresets: presets, watchedPresetKey: 'grok', watchedApiFormat: 'grok-cli',
      loading: false, testing: false, testStatus: 'idle', primaryPasswordVisible: false,
      darkMode: false, overlayTheme: buildOverlayWorkbenchTheme(false), cardBg: '#fff', cardBorder: '#ddd', inputBg: '#fff',
      onPrimaryPasswordVisibleChange: vi.fn(), resolveProviderPreset: (provider: any) => ({ key: provider.apiFormat === 'codex-cli' ? 'openai' : 'grok', label: provider.apiFormat === 'codex-cli' ? 'OpenAI' : 'Grok Subscription', icon: null }),
      resolvePresetByKey: (key: string) => presets.find((preset) => preset.key === key),
      onAddProvider: vi.fn(), onEditProvider: vi.fn(), onDeleteProvider: vi.fn(), onSetActiveProvider: vi.fn(), onCancelEdit: vi.fn(),
      onPresetChange: vi.fn(), onAuthModeChange: vi.fn(), onTestProvider: vi.fn(), onSaveProvider: vi.fn(), onValuesChange: vi.fn(), onCLIDefaults: vi.fn(),
    };
  });
  afterEach(async () => {
    await act(async () => { renderer?.unmount(); });
    renderer = undefined;
    setModelCatalogLoaderForTests();
    vi.unstubAllGlobals();
  });

  it('scrolls only its own container and reports when there is no error', () => {
    const scrollTo = vi.fn();
    const container = {
      scrollTop: 40, clientHeight: 300, scrollTo,
      getBoundingClientRect: () => ({ top: 100 }),
      querySelector: vi.fn(() => ({ getBoundingClientRect: () => ({ top: 520, height: 40 }) })),
    };
    expect(revealFirstErrorIn(container)).toBe(true);
    expect(container.querySelector).toHaveBeenCalledWith(REVEAL_ERROR_SELECTOR);
    expect(scrollTo).toHaveBeenCalledWith({ top: 330, behavior: 'smooth' });
    expect(revealFirstErrorIn({ ...container, querySelector: () => null })).toBe(false);
    expect(revealFirstErrorIn(null)).toBe(false);
    expect(REVEAL_ERROR_SELECTOR).toContain('.ant-form-item-has-error');
    expect(REVEAL_ERROR_SELECTOR).toContain('[role="alert"]');
  });

  it('never scrolls above the top of its container', () => {
    const scrollTo = vi.fn();
    revealFirstErrorIn({
      scrollTop: 0, clientHeight: 300, scrollTo,
      getBoundingClientRect: () => ({ top: 100 }),
      querySelector: () => ({ getBoundingClientRect: () => ({ top: 110, height: 40 }) }),
    });
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
  });

  it('renders configured-provider chips, catalog, and the inline directory gallery in workspace mode', async () => {
    await render();
    expect(rows()).toHaveLength(2);
    expect(renderer!.root.findAllByProps({ className: 'gonavi-ai-provider-chips' })).toHaveLength(1);
    expect(renderer!.root.findAllByProps({ className: 'gonavi-ai-provider-catalog' })).toHaveLength(1);
    expect(renderer!.root.findAllByProps({ 'data-testid': 'ai-provider-directory-gallery' })).toHaveLength(1);
    expect(renderer!.root.findAll((node) => String(node.props.className || '').includes('gonavi-ai-provider-add-preset-select'))).toHaveLength(0);
    expect(bridge.capabilities).not.toHaveBeenCalled();
  });

  it('deletes a saved configuration after confirming', async () => {
    await render();
    const remove = renderer!.root.findByProps({ 'aria-label': 'Delete: Personal alias' });
    const confirm = renderer!.root.findAll((node) => node.props?.['data-popconfirm'] === 'true')
      .find((node) => elementText(node.props.children).includes('Delete: Personal alias') || node.props.children?.props?.['aria-label'] === 'Delete: Personal alias')!;
    expect(confirm.props.title).toBe('Delete this provider?');
    await act(async () => confirm.props.onConfirm());
    expect(props.onDeleteProvider).toHaveBeenCalledWith('a');
  });

  it('opens the workspace view before editing from the connected tree node', async () => {
    const onOpenWorkspaceView = vi.fn();
    await render({ treeHostedView: 'connected', onOpenWorkspaceView });
    const edit = renderer!.root.findByProps({ 'aria-label': 'Edit: Work alias' });
    await act(async () => edit.props.onClick());
    expect(onOpenWorkspaceView).toHaveBeenCalled();
    expect(props.onEditProvider).toHaveBeenCalledWith(props.providers[0]);
  });

  const apiPreset = { key: 'openai', label: 'OpenAI', backendType: 'openai', defaultBaseUrl: 'https://api.openai.com/v1', desc: '', icon: null };
  const apiProvider = { id: 'c', name: 'Team key', type: 'openai', apiFormat: 'openai', model: 'gpt-4o' };

  it('offers save-as inside the save dropdown for a multi-instance provider', async () => {
    await render({
      providerPresets: presets,
      providers: [...props.providers, apiProvider],
      resolveProviderPreset: (provider: any) => ({ key: provider.apiFormat === 'openai' ? 'openai' : 'grok', label: provider.apiFormat === 'openai' ? 'OpenAI' : 'Grok Subscription', icon: null }),
      isEditing: true, editingProvider: { ...apiProvider },
      watchedPresetKey: 'openai', watchedApiFormat: 'openai',
      onSaveProviderAsCopy: vi.fn(),
    });
    const main = renderer!.root.findByProps({ 'data-dropdown-main': 'true' });
    expect(renderedText(main.props.children)).toContain('Save changes');
    const saveAs = renderer!.root.findByProps({ 'data-dropdown-item': 'save-as' });
    await act(async () => saveAs.props.onClick());
    expect(props.onSaveProviderAsCopy).toHaveBeenCalledTimes(1);
  });

  it('drops the save dropdown entirely for a singleton CLI preset', async () => {
    await render({ isEditing: true, editingProvider: { ...props.providers[1] }, onSaveProviderAsCopy: vi.fn() });
    expect(renderer!.root.findAllByProps({ 'data-dropdown-main': 'true' })).toHaveLength(0);
    expect(renderer!.root.findAllByProps({ 'data-dropdown-item': 'save-as' })).toHaveLength(0);
  });

  it('renders the sponsor column without empty-state copy', async () => {
    await render({ isEditing: true, editingProvider: { ...props.providers[1] } });
    expect(presetSelects()).toHaveLength(1);
    expect(renderedText(renderer!.toJSON())).toContain('Built-in');
    expect(renderedText(renderer!.toJSON())).toContain('Sponsors');
    expect(renderedText(renderer!.toJSON())).toContain('2U sign-up credit');
    expect(renderedText(renderer!.toJSON())).not.toContain('No sponsors yet');
    expect(presetSelect().props.classNames.popup.root).toBe('gonavi-ai-provider-preset-dropdown');
    expect(presetSelect().props.popupMatchSelectWidth).toBe(false);
    expect(renderer!.root.findAllByProps({ className: 'gonavi-ai-provider-preset-dropdown-grid' })).toHaveLength(1);
  });

  it('offers API Key and Codex subscription inside the OpenAI editor', async () => {
    values.authMode = 'api-key';
    values.type = 'openai';
    await render({
      isEditing: true,
      editingProvider: { id: 'openai-draft', type: 'openai', authMode: 'api-key' },
      watchedPresetKey: 'openai',
      watchedApiFormat: 'openai',
    });
    const authField = renderer!.root.findByProps({ 'data-field': 'authMode' });
    const radios = authField.findAll((node) => node.type === 'button' && node.props.role === 'radio');
    expect(radios.map((radio) => ({ value: radio.props['data-value'], label: renderedText(radio) }))).toEqual([
      { value: 'api-key', label: 'API Key' },
      { value: 'local-cli', label: 'Codex Subscription' },
    ]);
    await act(async () => radios[1].props.onClick());
    expect(props.onAuthModeChange).toHaveBeenCalledWith('local-cli');
  });

  it('offers merged provider connection modes inside one editor', async () => {
    values.connectionMode = 'api';
    values.authMode = 'api-key';
    values.type = 'custom';
    values.apiFormat = 'cursor-agent';
    await render({
      isEditing: true,
      editingProvider: { id: 'cursor-draft', type: 'custom', authMode: 'api-key' },
      providerPresets: PROVIDER_PRESETS,
      watchedPresetKey: 'cursor',
      watchedApiFormat: 'cursor-agent',
      resolvePresetByKey: findPreset,
      onConnectionModeChange: vi.fn(),
    });
    const connectionMode = renderer!.root.findByProps({ 'data-field': 'connectionMode' });
    expect(renderedText(connectionMode)).toContain('Connection method');
    const radios = connectionMode.findAll((node) => node.type === 'button' && node.props.role === 'radio');
    expect(radios.map((radio) => radio.props['data-value'])).toEqual(['api', 'local-cli']);
    await act(async () => radios[1].props.onClick());
    expect(props.onConnectionModeChange).toHaveBeenCalledWith('local-cli');
  });

  it('blocks a stale new CLI draft after another record has been added', async () => {
    await render({ isEditing: true, editingProvider: { id: '' } });
    expect(renderedText(renderer!.root.findByProps({ role: 'alert' }))).toContain('This CLI is already added');
  });

  it('keeps both API protocols selectable and invalidates checks when changing protocol', async () => {
    await render({
      isEditing: true, editingProvider: { id: 'saved' }, watchedPresetKey: 'deepseek', watchedApiFormat: 'openai-responses',
      providerPresets: [...presets, { key: 'deepseek', label: 'DeepSeek', backendType: 'openai', defaultBaseUrl: '', desc: '', icon: null }],
    });
    const protocol = endpointSelector();
    expect(protocol.props.options.map((item: any) => item.value)).toEqual(['openai-responses', 'openai']);
    await act(async () => protocol.props.onChange('openai'));
    expect(props.onPresetChange).toHaveBeenCalledWith('deepseek', 'openai');
  });

  it('leaves the test button label unchanged and renders the result next to it', async () => {
    await render({ isEditing: true, editingProvider: { id: 'a' }, loading: true, testStatus: 'success', testResult: { success: true, checkKind: 'local-auth', modelVerified: false, message: 'fixture' } });
    const buttons = renderer!.root.findAllByType('button');
    const check = buttons.find((button) => renderedText(button) === 'Test connection')!;
    const save = buttons.find((button) => renderedText(button) === 'Save changes')!;
    expect(check.props.loading).toBe(false);
    expect(save.props.loading).toBe(true);
    await act(async () => { check.props.onClick(); save.props.onClick(); });
    expect(props.onTestProvider).toHaveBeenCalledOnce();
    expect(props.onSaveProvider).toHaveBeenCalledOnce();
  });

  it('lets a keyboard user open and copy a long truncated test error', async () => {
    const trailingReason = 'model qwen3-coder is not enabled for this key';
    const message = `${'POST https://api.example.invalid/v1/chat/completions failed with 403. '.repeat(4)}${trailingReason}`;
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    await render({
      isEditing: true, editingProvider: { id: 'a' }, testStatus: 'error',
      testResult: { success: false, checkKind: 'none', modelVerified: false, message },
    });
    const alert = renderer!.root.findByProps({ role: 'alert' });
    expect(elementText(alert)).toContain(trailingReason);
    const toggle = renderer!.root.findByProps({ className: 'gonavi-ai-provider-test-result-toggle' });
    expect(toggle.props.type).toBe('button');
    expect(renderedText(toggle)).toBe('View full error');
    await act(async () => toggle.props.onClick());
    expect(elementText(renderer!.root.findByProps({ className: 'gonavi-ai-provider-test-error-body' }))).toContain(trailingReason);
    await act(async () => renderer!.root.findByProps({ className: 'gonavi-ai-provider-test-error-copy' }).props.onClick());
    expect(writeText).toHaveBeenCalledWith(message);
    const buttons = renderer!.root.findAllByType('button');
    expect(buttons.some((button) => renderedText(button) === 'Test connection')).toBe(true);
    expect(buttons.some((button) => renderedText(button) === 'Save changes')).toBe(true);
  });

  it('omits the provider description, collapse action and connection disclosure', async () => {
    await render({ isEditing: true, editingProvider: { id: 'a' } });
    const text = renderedText(renderer!.toJSON());
    expect(text).not.toContain('Edit model provider');
    expect(text).not.toContain('Collapse editor');
    expect(text).not.toContain('Authentication & connection');
    expect(renderer!.root.findAllByType('details')).toHaveLength(0);
  });

  it('keeps configured CLI connection fields, model and effort controls visible', async () => {
    await render({ isEditing: true, editingProvider: { id: 'a' } });
    expect(renderer!.root.findAllByProps({ 'data-field': 'cliPath' })).toHaveLength(1);
    expect(renderer!.root.findAllByProps({ 'data-field': 'cliEnvRows' })).toHaveLength(1);
    expect(modelBubbleIds()).toContain('discovered-model');
    expect(renderer!.root.findAllByProps({ 'data-field': 'effort' })).toHaveLength(1);
    expect(props.onCLIDefaults).toHaveBeenCalledWith(capability);
  });

  it('projects Cursor model-id suffixes into the effort selector', async () => {
    const cursorCapability = {
      ...capability, apiFormat: 'cursor-cli', command: 'cursor-agent',
      supportsEffort: false, effortValues: [], supportsModelDiscovery: true, defaultModel: '', defaultEffort: '',
    };
    bridge.capabilities.mockResolvedValue([capability, claudeCapability, codexCapability, cursorCapability]);
    bridge.models.mockResolvedValue({
      models: ['cursor-grok-4.6-high', 'cursor-grok-4.6-xhigh'], source: 'cli', stale: false, defaultModel: '',
      modelCapabilities: {
        'cursor-grok-4.6-high': { effortValues: ['high', 'xhigh'], defaultEffort: 'high' },
        'cursor-grok-4.6-xhigh': { effortValues: ['high', 'xhigh'], defaultEffort: 'xhigh' },
      },
    });
    values = { ...values, model: 'cursor-grok-4.6-xhigh', effort: '', authMode: 'local-cli', type: 'custom' };
    await render({
      isEditing: true, editingProvider: { id: 'cursor-1' }, watchedPresetKey: 'cursor', watchedApiFormat: 'cursor-cli',
      providerPresets: [...presets, {
        key: 'cursor', fixedApiFormat: 'cursor-cli', label: 'Cursor', authMode: 'local-cli',
        backendType: 'custom', defaultBaseUrl: '', desc: '', icon: null,
      }],
    });
    const effortSelect = renderer!.root.findByProps({ 'data-field': 'effort' }).findByType('select');
    expect(effortSelect.props.disabled).toBeFalsy();
    expect(effortSelect.props.options.map((option: any) => option.value)).toEqual(['high', 'xhigh']);
    await act(async () => effortSelect.props.onChange('high'));
    expect(props.form.setFieldValue).toHaveBeenCalledWith('model', 'cursor-grok-4.6-high');
  });

  it('uses the live Codex catalog without mixing in the OpenAI API preset model', async () => {
    values = { model: 'gpt-5.6-sol', models: [], effort: 'ultra', authMode: 'local-cli', type: 'custom' };
    bridge.models.mockResolvedValue({
      models: ['gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna', 'gpt-5.5'], source: 'app-server', stale: false,
      defaultModel: 'gpt-5.6-sol',
      modelCapabilities: { 'gpt-5.6-sol': { effortValues: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'], defaultEffort: 'low' } },
    });
    await render({
      isEditing: true, editingProvider: { id: 'b' }, watchedPresetKey: 'openai', watchedApiFormat: 'codex-cli',
      providerPresets: [{ ...presets[0], defaultModel: 'gpt-5.6' }, ...presets.slice(1)],
    });
    expect(modelBubbleIds()).toEqual(expect.arrayContaining([
      'gpt-5.6-sol',
      'gpt-5.6-terra',
      'gpt-5.6-luna',
      'gpt-5.5',
    ]));
    expect(modelBubbleIds()).not.toContain('gpt-5.6');
    const effortSelect = renderer!.root.findByProps({ 'data-field': 'effort' }).findByType('select');
    expect(effortSelect.props.options.map((option: any) => option.value)).toEqual(['low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
  });

  it('explains automatic and manual program paths for every CLI subscription mode', async () => {
    await render({ isEditing: true, editingProvider: { id: 'a' } });
    let pathField = renderer!.root.findByProps({ 'data-field': 'cliPath' });
    expect(pathField.props.className).toBe('gonavi-ai-provider-cli-path-field');
    expect(pathField.findByType('input').props.placeholder).toBe('Automatically find grok in PATH');
    expect(renderedText(pathField)).toContain('Auto-detect');
    expect(renderedText(pathField)).toContain('GoNavi searches PATH for grok automatically. Enter a full path only if detection fails.');

    values.cliPath = '/custom/bin/grok';
    await render();
    pathField = renderer!.root.findByProps({ 'data-field': 'cliPath' });
    expect(renderedText(pathField)).toContain('Manual path');
    expect(renderedText(pathField)).toContain('Using the path entered here. Clear it to restore automatic detection.');

    values = { model: '', models: [], effort: '', cliPath: '', connectionMode: 'subscription', type: 'custom' };
    await render({
      providers: [], editingProvider: { id: 'claude-draft' }, watchedPresetKey: 'anthropic', watchedApiFormat: 'claude-cli',
    });
    pathField = renderer!.root.findByProps({ 'data-field': 'cliPath' });
    expect(pathField.findByType('input').props.placeholder).toBe('Automatically find claude in PATH');
    expect(renderedText(pathField)).toContain('Auto-detect');
    expect(props.onCLIDefaults).toHaveBeenLastCalledWith(claudeCapability);
  });

  it('keeps manual model input when model discovery fails', async () => {
    bridge.models.mockRejectedValue(new Error('not logged in'));
    await render({ isEditing: true, providers: [], editingProvider: { id: '' } });
    const addInput = renderer!.root.findByProps({ className: 'gonavi-ai-model-add-input' });
    expect(addInput.props.disabled).not.toBe(true);
    expect(renderer!.root.findAllByProps({ className: 'gonavi-ai-provider-hint' })).toHaveLength(0);
  });

  it('keeps provider-specific path guidance when capability discovery is unavailable', async () => {
    bridge.capabilities.mockRejectedValue(new Error('desktop bridge unavailable'));
    await render({ isEditing: true, providers: [], editingProvider: { id: 'grok-draft' } });
    const pathField = renderer!.root.findByProps({ 'data-field': 'cliPath' });
    expect(pathField.findByType('input').props.placeholder).toBe('Automatically find grok in PATH');
    expect(renderedText(pathField)).toContain('GoNavi searches PATH for grok automatically.');
  });

  it('syncs API models into the current editor and invalidates them when the upstream changes', async () => {
    const onSyncProviderModels = vi.fn().mockResolvedValue(['upstream-a', 'upstream-b']);
    values.type = 'openai';
    values.apiFormat = 'openai';
    values.authMode = 'api-key';
    values.baseUrl = 'https://first.invalid/v1';
    values.apiKey = 'fixture-key';
    await render({
      isEditing: true,
      editingProvider: { ...apiProvider },
      watchedPresetKey: 'openai',
      watchedApiFormat: 'openai',
      onSyncProviderModels,
    });
    expect(syncButtons()).toHaveLength(1);
    const sync = syncButton();
    expect(elementText(sync.props.children)).toContain('Fetch models');
    await act(async () => sync.props.onClick({ preventDefault() {}, stopPropagation() {} }));
    expect(onSyncProviderModels).toHaveBeenCalledTimes(1);
    expect(modelBubbleIds()).toEqual(['upstream-a', 'upstream-b']);
    expect(elementText(syncButton().props.children)).toContain('Refetch models');

    values.baseUrl = 'https://second.invalid/v1';
    await render();
    expect(modelBubbleIds()).not.toContain('upstream-a');
  });

  it('refreshes local CLI catalogs without labeling them as upstream sync', async () => {
    const onSyncProviderModels = vi.fn();
    stored.set('gonavi.ai.providers.modelCatalog.v2', JSON.stringify({ 'grok-cli': { catalog: { models: ['cached-grok'], source: 'cli', stale: false }, fetchedAt: Date.now() } }));
    await render({ isEditing: true, providers: [], editingProvider: { id: '' }, onSyncProviderModels });
    expect(syncButtons()).toHaveLength(1);
    const sync = syncButton();
    expect(elementText(sync.props.children)).toContain('Sync from CLI');
    expect(elementText(sync.props.children)).not.toContain('Fetch models');
    expect(bridge.models).not.toHaveBeenCalled();
    await act(async () => sync.props.onClick({ preventDefault() {}, stopPropagation() {} }));
    expect(bridge.models).toHaveBeenCalledTimes(1);
    expect(onSyncProviderModels).not.toHaveBeenCalled();
    expect(modelBubbleIds()).toContain('discovered-model');
    expect(renderedText(renderer!.toJSON())).toContain('Synced 1 models from the CLI');
  });

  it('refetches a cached CLI catalog even if StrictMode replays the catalog effect', async () => {
    stored.set('gonavi.ai.providers.modelCatalog.v2', JSON.stringify({ 'grok-cli': { catalog: { models: ['cached-grok'], source: 'cli', stale: false }, fetchedAt: Date.now() } }));
    props = {
      ...props,
      isEditing: true,
      providers: [],
      editingProvider: { id: '' },
    };
    await act(async () => {
      renderer = create(
        <React.StrictMode>
          <AISettingsProvidersSection {...props} />
        </React.StrictMode>,
      );
    });
    expect(bridge.models).not.toHaveBeenCalled();
    const sync = syncButton();
    await act(async () => sync.props.onClick({ preventDefault() {}, stopPropagation() {} }));
    expect(bridge.models).toHaveBeenCalled();
    expect(modelBubbleIds()).toContain('discovered-model');
  });

  it('shows the CLI catalog error when a manual refresh fails', async () => {
    stored.set('gonavi.ai.providers.modelCatalog.v2', JSON.stringify({ 'grok-cli': { catalog: { models: ['cached-grok'], source: 'cli', stale: false }, fetchedAt: Date.now() } }));
    await render({ isEditing: true, providers: [], editingProvider: { id: '' } });
    bridge.models.mockRejectedValueOnce(new Error('cursor-agent command was not found'));
    const sync = syncButton();
    await act(async () => sync.props.onClick({ preventDefault() {}, stopPropagation() {} }));
    expect(bridge.models).toHaveBeenCalledTimes(1);
    expect(renderedText(renderer!.toJSON())).toContain('cursor-agent command was not found');
    expect(modelBubbleIds()).toContain('cached-grok');
  });

  it('reuses the cached CLI catalog on entry and only refetches from the enabled count', async () => {
    stored.set('gonavi.ai.providers.modelCatalog.v2', JSON.stringify({ 'grok-cli': { catalog: { models: ['cached-grok'], source: 'cli', stale: false }, fetchedAt: Date.now() } }));
    await render({ isEditing: true, providers: [], editingProvider: { id: '' } });
    expect(bridge.models).not.toHaveBeenCalled();
    expect(modelBubbleIds()).toContain('cached-grok');
    const count = renderer!.root.findAll((node) => node.type === 'button' && node.props['aria-haspopup'] === 'dialog')[0];
    await act(async () => count.props.onClick({ preventDefault() {}, stopPropagation() {} }));
    expect(bridge.models).toHaveBeenCalledTimes(1);
  });

  it('bypasses the shared catalog cache and sends custom CLI execution settings', async () => {
    stored.set('gonavi.ai.providers.modelCatalog.v2', JSON.stringify({ 'grok-cli': { catalog: { models: ['cached-grok'], source: 'cli', stale: false }, fetchedAt: Date.now() } }));
    values.cliPath = '/custom/bin/grok';
    values.cliEnvRows = [{ id: '1', name: 'GROK_HOME', value: '/custom/home' }];
    await render({ isEditing: true, providers: [], editingProvider: { id: 'custom-grok' } });
    expect(bridge.models).toHaveBeenCalledWith(expect.objectContaining({
      id: 'custom-grok', apiFormat: 'grok-cli', cliPath: '/custom/bin/grok', cliEnv: { GROK_HOME: '/custom/home' },
    }));
    expect(modelBubbleIds()).toContain('discovered-model');
    expect(JSON.parse(stored.get('gonavi.ai.providers.modelCatalog.v2') || '{}')['grok-cli'].catalog.models).toEqual(['cached-grok']);
  });

  it('does not reuse the prior editor session defaults while fresh capabilities are loading', async () => {
    await render({ isEditing: true, providers: [], editingProvider: { id: '' }, editorSessionKey: 1 });
    expect(props.onCLIDefaults).toHaveBeenCalledTimes(1);
    const fresh = deferred<any[]>();
    bridge.capabilities.mockReturnValueOnce(fresh.promise);
    await render({ editorSessionKey: 2 });
    expect(props.onCLIDefaults).toHaveBeenCalledTimes(1);
    await act(async () => { fresh.resolve([{ ...capability, defaultModel: 'fresh-model' }]); });
    expect(props.onCLIDefaults).toHaveBeenLastCalledWith(expect.objectContaining({ defaultModel: 'fresh-model' }));
  });

  it('backfills a saved protocol and limits regional URL choices to that protocol', async () => {
    values.type = 'openai';
    values.baseUrl = 'https://api.minimaxi.com/v1';
    await render({ isEditing: true, editingProvider: { id: 'saved' }, watchedPresetKey: 'minimax', watchedApiFormat: 'openai', providerPresets: PROVIDER_PRESETS, resolvePresetByKey: findPreset });
    expect(endpointSelector().props.value).toBe('openai');
    const urls = renderer!.root.findByProps({ 'data-field': 'baseUrl' }).findByType('select');
    expect(urls.props.options.map((option: any) => option.value)).toEqual(['https://api.minimax.io/v1', 'https://api.minimaxi.com/v1']);
    await chooseEndpoint('anthropic');
    expect(props.onPresetChange).toHaveBeenCalledWith('minimax', 'anthropic');
  });

  it('does not populate models.dev presets on entry and enriches saved models with capability badges', async () => {
    setModelCatalogLoaderForTests(async (models) => ({
      available: true,
      stale: false,
      error: '',
      entries: models
        .filter((id) => id === 'glm-5.4')
        .map((id) => ({
          id,
          name: 'GLM-5.4',
          family: 'glm',
          contextWindow: 1_000_000,
          reasoning: true,
          multimodal: true,
        })),
    }));
    // Brand-new custom provider starts with zero preset bubbles instead of dumping models.dev presets.
    values = { type: 'custom', apiFormat: 'openai', authMode: 'api-key', baseUrl: '', model: '' };
    await render({
      isEditing: true,
      editingProvider: { id: '' },
      watchedPresetKey: 'custom',
      watchedApiFormat: 'openai',
      providerPresets: PROVIDER_PRESETS,
      resolvePresetByKey: findPreset,
    });
    expect(modelBubbleIds()).toEqual([]);
    expect(props.form.setFieldValue).not.toHaveBeenCalledWith('model', expect.anything());
    expect(renderer!.root.findAllByProps({ 'data-field': 'extraBodyJson' })).toHaveLength(1);

    // Saved provider shows only its own configured model(s), enriched against models.dev.
    values = {
      type: 'openai',
      apiFormat: 'openai',
      authMode: 'api-key',
      baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
      model: 'glm-5.4',
    };
    await render({
      isEditing: true,
      editingProvider: { id: 'saved-zhipu', type: 'openai' },
      watchedPresetKey: 'zhipu',
      watchedApiFormat: 'openai',
      providerPresets: PROVIDER_PRESETS,
      resolvePresetByKey: findPreset,
    });
    expect(modelBubbleIds()).toEqual(['glm-5.4']);
    const bubblePicker = renderer!.root.findByProps({ 'data-testid': 'ai-provider-model-bubbles' });
    const text = renderedText(bubblePicker);
    expect(text).toContain('GLM-5.4');
    expect(text).toContain('Reasoning');
    expect(text).toContain('1M');
    expect(text).toContain('Multimodal');
    const completionBubbles = renderer!.root.findByProps({ 'data-testid': 'ai-provider-completion-bubbles' });
    expect(completionBubbles.findByProps({ 'data-completion-model-id': 'glm-5.4' }).type).toBe('button');
  });

  it('matches provider-returned IDs via models.dev on fetch and preserves the fetched list across test and save', async () => {
    setModelCatalogLoaderForTests(async (models) => ({
      available: true,
      stale: false,
      error: '',
      entries: models
        .filter((id) => id === 'gpt-6.2-sol')
        .map((id) => ({
          id,
          name: 'GPT-6.2 Sol',
          family: 'gpt-6',
          contextWindow: 1_000_000,
          reasoning: true,
          multimodal: true,
        })),
    }));
    const onSyncProviderModels = vi.fn().mockResolvedValue(['gpt-6.2-sol']);
    const onTestProvider = vi.fn().mockResolvedValue({
      success: true,
      checkKind: 'model-response',
      modelVerified: true,
      message: 'ok',
    });
    values = {
      type: 'custom',
      apiFormat: 'openai-responses',
      authMode: 'api-key',
      baseUrl: 'https://relay.example.invalid/v1',
      apiKey: 'sk-test-relay-key-1234567890',
      model: '',
    };
    await render({
      isEditing: true,
      editorSessionKey: 1,
      editingProvider: { id: '' },
      watchedPresetKey: 'custom',
      watchedApiFormat: 'openai-responses',
      providerPresets: PROVIDER_PRESETS,
      resolvePresetByKey: findPreset,
      onSyncProviderModels,
      onTestProvider,
    });

    // Before clicking fetch: zero models shown and sync is not auto-triggered.
    expect(onSyncProviderModels).not.toHaveBeenCalled();
    expect(modelBubbleIds()).toEqual([]);

    // Click fetch: shows strictly the 1 model returned by the provider, enriched via models.dev.
    expect(syncButtons()).toHaveLength(1);
    await act(async () => syncButton().props.onClick({ preventDefault() {}, stopPropagation() {} }));
    expect(onSyncProviderModels).toHaveBeenCalledTimes(1);
    expect(modelBubbleIds()).toEqual(['gpt-6.2-sol']);
    expect(props.form.setFieldValue).toHaveBeenCalledWith('model', 'gpt-6.2-sol');
    values = { ...values, model: 'gpt-6.2-sol' };
    await render();

    const bubblePicker = renderer!.root.findByProps({ 'data-testid': 'ai-provider-model-bubbles' });
    const bubbleText = renderedText(bubblePicker);
    expect(bubbleText).toContain('GPT-6.2 Sol');
    expect(bubbleText).toContain('1M');
    expect(bubbleText).toContain('Reasoning');
    expect(bubbleText).toContain('Multimodal');

    // Clicking "Test model" must keep the exact 1 fetched model intact.
    const testModelBtn = renderer!.root.findAll(
      (node) => node.type === 'button' && String(node.props.className || '').includes('is-test'),
    )[0];
    await act(async () => { testModelBtn.props.onClick(); });
    expect(modelBubbleIds()).toEqual(['gpt-6.2-sol']);

    // Saving the provider (incrementing editorSessionKey & assigning persisted id) must keep the exact 1 fetched model.
    await render({
      editorSessionKey: 2,
      editingProvider: { id: 'provider-saved-1', type: 'custom' },
    });
    expect(modelBubbleIds()).toEqual(['gpt-6.2-sol']);

    // Re-saving the same provider (another editorSessionKey bump) still preserves the 1 fetched model.
    await render({
      editorSessionKey: 3,
      editingProvider: { id: 'provider-saved-1', type: 'custom' },
    });
    expect(modelBubbleIds()).toEqual(['gpt-6.2-sol']);

    // Switching to another saved provider clears the previous provider's fetched list.
    values = { ...values, model: 'other-model' };
    await render({
      editorSessionKey: 4,
      editingProvider: { id: 'provider-other-2', type: 'custom' },
    });
    expect(modelBubbleIds()).toEqual(['other-model']);
  });

  it('clears removedModels when re-adding a previously deleted model via the bubble picker', async () => {
    values = {
      type: 'openai',
      apiFormat: 'openai',
      authMode: 'api-key',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-5',
      customModels: [],
      removedModels: ['gpt-legacy'],
      disabledModels: [],
    };
    await render({
      isEditing: true,
      editingProvider: { id: 'p-1', type: 'openai' },
      watchedPresetKey: 'openai',
      watchedApiFormat: 'openai',
      providerPresets: PROVIDER_PRESETS,
      resolvePresetByKey: findPreset,
    });
    const addInput = renderer!.root.findByProps({ className: 'gonavi-ai-model-add-input' });
    await act(async () => { addInput.props.onChange({ target: { value: 'gpt-legacy' } }); });
    await act(async () => { addInput.props.onPressEnter({ preventDefault() {} }); });
    expect(props.form.setFieldsValue).toHaveBeenCalledWith({
      customModels: ['gpt-legacy'],
      removedModels: [],
    });
  });

  it('resets stale contextWindow to 0 when switching to a single-tier model and passes transport context', async () => {
    bridge.contextProfile.mockResolvedValue({ defaultWindow: 128_000, options: [128_000] });
    values = {
      type: 'openai',
      apiFormat: 'openai',
      authMode: 'api-key',
      baseUrl: 'https://custom.example.invalid/v1',
      model: 'gpt-single-tier',
      contextWindow: 500_000,
    };
    await render({
      isEditing: true,
      editingProvider: { id: 'p-ctx', type: 'openai' },
      watchedPresetKey: 'openai',
      watchedApiFormat: 'openai',
      providerPresets: PROVIDER_PRESETS,
      resolvePresetByKey: findPreset,
    });
    expect(bridge.contextProfile).toHaveBeenCalledWith(expect.objectContaining({
      type: 'openai',
      apiFormat: 'openai',
      baseUrl: 'https://custom.example.invalid/v1',
      model: 'gpt-single-tier',
    }));
    expect(props.form.setFieldValue).toHaveBeenCalledWith('contextWindow', 0);
  });

  it('only stamps verified model badges and clears them when extraBodyJson or baseUrl changes', async () => {
    let nextResult: ProviderCheckResult = {
      success: true,
      checkKind: 'endpoint',
      modelVerified: false,
      message: 'endpoint reachable',
    };
    const onTestProvider = vi.fn().mockImplementation(async () => nextResult);
    values = {
      type: 'openai',
      apiFormat: 'openai',
      authMode: 'api-key',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-test-1234',
      extraBodyJson: '',
      model: 'gpt-5',
    };
    await render({
      isEditing: true,
      editingProvider: { id: 'p-probe', type: 'openai' },
      watchedPresetKey: 'openai',
      watchedApiFormat: 'openai',
      providerPresets: PROVIDER_PRESETS,
      resolvePresetByKey: findPreset,
      onTestProvider,
    });

    const testModelBtn = () => renderer!.root.findAll(
      (node) => node.type === 'button' && String(node.props.className || '').includes('is-test'),
    )[0];
    const gpt5BubbleHasOk = () => {
      const bubble = renderer!.root.findByProps({ 'data-model-id': 'gpt-5' });
      return bubble.findAll((node) => String(node.props.className || '').includes('is-test-ok')).length;
    };

    // Endpoint-only success must not paint a green model-verified badge on the bubble.
    await act(async () => { testModelBtn().props.onClick(); });
    expect(onTestProvider).toHaveBeenCalledWith('gpt-5');
    expect(gpt5BubbleHasOk()).toBe(0);

    // Verified model-response stamps the green badge on the tested gpt-5 bubble.
    nextResult = { success: true, checkKind: 'model-response', modelVerified: true, message: 'ok' };
    await act(async () => { testModelBtn().props.onClick(); });
    expect(gpt5BubbleHasOk()).toBe(1);

    // Changing extraBodyJson invalidates the per-model test badge immediately.
    values = { ...values, extraBodyJson: '{"enable_thinking": false}' };
    await render();
    expect(gpt5BubbleHasOk()).toBe(0);

    // Re-verifying and then changing baseUrl also clears the badge.
    await act(async () => { testModelBtn().props.onClick(); });
    expect(gpt5BubbleHasOk()).toBe(1);
    values = { ...values, baseUrl: 'https://relay.example.invalid/v1' };
    await render();
    expect(gpt5BubbleHasOk()).toBe(0);
  });

  it('preserves saved cursor-cli effort while CLI capabilities or model catalog are pending without oscillating', async () => {
    const pendingCaps = deferred<unknown[]>();
    const pendingCatalog = deferred<unknown>();
    bridge.capabilities.mockReturnValue(pendingCaps.promise);
    bridge.models.mockReturnValue(pendingCatalog.promise);
    values = {
      type: 'custom',
      apiFormat: 'cursor-cli',
      authMode: 'local-cli',
      model: 'claude-4.5-sonnet-high',
      effort: 'high',
    };
    await render({
      isEditing: true,
      editingProvider: { id: 'p-cursor', type: 'custom', apiFormat: 'cursor-cli', authMode: 'local-cli', effort: 'high' },
      watchedPresetKey: 'cursor',
      watchedApiFormat: 'cursor-cli',
      providerPresets: PROVIDER_PRESETS,
      resolvePresetByKey: findPreset,
    });
    expect(props.form.setFieldValue).not.toHaveBeenCalledWith('effort', undefined);
    expect(props.onValuesChange).not.toHaveBeenCalledWith({ effort: undefined });

    // Resolving CLI capabilities while modelCatalog is still pending must keep valid effort without resetting.
    await act(async () => {
      pendingCaps.resolve([{ ...capability, apiFormat: 'cursor-cli', command: 'agent', effortValues: ['low', 'high'] }]);
      await pendingCaps.promise;
    });
    expect(props.form.setFieldValue).not.toHaveBeenCalledWith('effort', undefined);
    expect(props.onValuesChange).not.toHaveBeenCalledWith({ effort: undefined });
  });

  it('keeps fetched upstream models when a later sync is cancelled and skips disabled models for default selection', async () => {
    const onSyncProviderModels = vi.fn()
      .mockResolvedValueOnce(['disabled-model', 'usable-model'])
      .mockResolvedValueOnce(null);
    values = {
      type: 'openai',
      apiFormat: 'openai',
      authMode: 'api-key',
      baseUrl: 'https://relay.example.invalid/v1',
      apiKey: 'sk-test-relay-key',
      model: 'stale-model',
      disabledModels: ['disabled-model'],
    };
    await render({
      isEditing: true,
      editingProvider: { id: '' },
      watchedPresetKey: 'openai',
      watchedApiFormat: 'openai',
      providerPresets: PROVIDER_PRESETS,
      resolvePresetByKey: findPreset,
      onSyncProviderModels,
    });

    await act(async () => syncButton().props.onClick({ preventDefault() {}, stopPropagation() {} }));
    expect(modelBubbleIds()).toEqual(['disabled-model', 'usable-model']);
    expect(props.form.setFieldValue).toHaveBeenCalledWith('model', 'usable-model');

    // A cancelled subsequent sync returning null must not clear the fetched upstream models.
    await act(async () => syncButton().props.onClick({ preventDefault() {}, stopPropagation() {} }));
    expect(modelBubbleIds()).toEqual(['disabled-model', 'usable-model']);
  });

  it('reopens an already-saved plugin provider from the directory instead of creating a blank draft', async () => {
    const pluginType = 'plugin:com.gonavi.a6api-ai:a6api';
    const firstSaved = {
      id: 'provider-a6-old',
      name: 'A6API Old',
      type: pluginType,
      model: 'gpt-5.4',
      customModels: ['gpt-5.4'],
    };
    const activeSaved = {
      id: 'provider-a6-active',
      name: 'A6API',
      type: pluginType,
      model: 'gpt-6.2-sol',
      customModels: ['gpt-6.2-sol'],
    };
    const freshType = 'plugin:com.gonavi.hualong-ai:hualong';
    await render({
      isEditing: false,
      editingProvider: null,
      treeHostedView: 'workspace',
      providers: [firstSaved, activeSaved],
      activeProviderId: activeSaved.id,
      pluginPresets: [
        { key: pluginType, label: 'A6API', available: true, detail: 'v1.1.1' },
        { key: freshType, label: 'HuaLongAI', available: true, detail: 'v1.1.1' },
      ],
    });

    const a6Card = renderer!.root.findByProps({ 'data-dir-plugin': pluginType });
    await act(async () => a6Card.findByType('button').props.onClick());
    expect(props.onEditProvider).toHaveBeenCalledWith(activeSaved);
    expect(props.onAddProvider).not.toHaveBeenCalled();

    const hualongCard = renderer!.root.findByProps({ 'data-dir-plugin': freshType });
    await act(async () => hualongCard.findByType('button').props.onClick());
    expect(props.onAddProvider).toHaveBeenCalledWith(freshType);
  });
});
