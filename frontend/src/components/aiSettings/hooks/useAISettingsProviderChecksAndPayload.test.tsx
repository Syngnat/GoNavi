import React from 'react';
import type { FormInstance } from 'antd/es/form';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

import type { AIProviderConfig } from '../../../types';
import type { ProviderCheckResult } from '../../../utils/aiProviderManagement';
import { t as catalogTranslate } from '../../../i18n/catalog';
import { useAISettingsProviderPayload } from './useAISettingsProviderPayload';
import { useAISettingsProviderChecks } from './useAISettingsProviderChecks';
import type { UseAISettingsProviderEditingInput } from './useAISettingsProviderEditing';
import type { UseAISettingsMcpAndPresetsInput } from './useAISettingsMcpAndPresets';

const t = (key: string, params?: Record<string, string | number>) => catalogTranslate('en-US', key, params);

describe('useAISettingsProviderPayload extraBodyJson handling', () => {
  const buildWith = (formValues: Record<string, unknown>, editingProvider: AIProviderConfig | null = null) => {
    let builder!: ReturnType<typeof useAISettingsProviderPayload>['buildProviderPayload'];
    const form = { getFieldsValue: () => formValues } as unknown as FormInstance;
    const Harness = () => {
      const api = useAISettingsProviderPayload({
        t,
        providers: [],
        editingProvider,
        form,
      } as unknown as UseAISettingsProviderEditingInput);
      builder = api.buildProviderPayload;
      return null;
    };
    let renderer: ReactTestRenderer | undefined;
    act(() => { renderer = create(<Harness />); });
    act(() => { renderer?.unmount(); });
    return builder;
  };

  it('parses valid extraBodyJson objects into payload.extraBody and clears empty extraBodyJson', () => {
    const build = buildWith({
      presetKey: 'openai',
      type: 'openai',
      apiFormat: 'openai',
      authMode: 'api-key',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-valid-key',
      model: 'gpt-5',
      extraBodyJson: '{"enable_thinking": false, "chat_template_kwargs": {"budget": 1024}}',
    });
    const payload = build({}, 'save');
    expect(payload.extraBody).toEqual({
      enable_thinking: false,
      chat_template_kwargs: { budget: 1024 },
    });

    const buildCleared = buildWith({
      presetKey: 'openai',
      type: 'openai',
      apiFormat: 'openai',
      authMode: 'api-key',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-valid-key',
      model: 'gpt-5',
      extraBodyJson: '   ',
      extraBody: { stale: true },
    });
    expect(buildCleared({}, 'save').extraBody).toBeUndefined();
  });

  it('rejects malformed JSON and non-object JSON arrays in extraBodyJson', () => {
    const buildBadSyntax = buildWith({
      presetKey: 'openai',
      type: 'openai',
      apiFormat: 'openai',
      authMode: 'api-key',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-valid-key',
      model: 'gpt-5',
      extraBodyJson: '{bad json',
    });
    expect(() => buildBadSyntax({}, 'save')).toThrow(t('ai_settings.form.custom_body_error_json'));

    const buildArray = buildWith({
      presetKey: 'openai',
      type: 'openai',
      apiFormat: 'openai',
      authMode: 'api-key',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-valid-key',
      model: 'gpt-5',
      extraBodyJson: '[1, 2, 3]',
    });
    expect(() => buildArray({}, 'save')).toThrow(t('ai_settings.form.custom_body_error_object'));
  });

  it('strips extraBody when authMode is local-cli', () => {
    const build = buildWith({
      presetKey: 'openai',
      type: 'custom',
      apiFormat: 'codex-cli',
      authMode: 'local-cli',
      model: 'o3',
      extraBodyJson: '{"enable_thinking": false}',
    });
    const payload = build({}, 'save');
    expect(payload.extraBody).toBeUndefined();
  });

  it('allows probing a disabled model for test purpose while still blocking save', () => {
    const build = buildWith({
      presetKey: 'openai',
      type: 'openai',
      apiFormat: 'openai',
      authMode: 'api-key',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-valid-key',
      model: 'gpt-disabled',
      disabledModels: ['gpt-disabled'],
    });
    expect(build({}, 'test').model).toBe('gpt-disabled');
    expect(() => build({}, 'save')).toThrow(t('ai_settings.models.required_disabled'));
  });
});

describe('useAISettingsProviderChecks model probe bridge and cancellation guard', () => {
  const mountChecks = (service: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
    const editorSessionRef = { current: 1 };
    const configRevisionRef = { current: 1 };
    const testRequestRef = { current: 0 };
    const mountedRef = { current: true };
    const activeRef = { current: true };
    const setProviderTesting = vi.fn();
    const setTestStatus = vi.fn();
    const setTestResult = vi.fn();
    const formValues: Record<string, unknown> = {
      type: 'openai',
      apiFormat: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-test-key',
      model: 'gpt-default',
    };
    const form = {
      getFieldValue: (key: string) => formValues[key],
      validateFields: vi.fn().mockResolvedValue(formValues),
    } as unknown as FormInstance;
    let api!: ReturnType<typeof useAISettingsProviderChecks>;
    const Harness = () => {
      api = useAISettingsProviderChecks({
        editorSessionRef,
        configRevisionRef,
        testRequestRef,
        mountedRef,
        activeRef,
        form,
        editingProvider: null,
        setProviderTesting,
        setTestStatus,
        setTestResult,
        buildProviderPayload: (vals: Record<string, unknown>) => ({ ...formValues, ...vals }),
        resolveAIService: vi.fn().mockResolvedValue(service),
        t,
        messageApi: { success: vi.fn(), error: vi.fn() },
        ...extra,
      } as unknown as UseAISettingsMcpAndPresetsInput);
      return null;
    };
    let renderer: ReactTestRenderer | undefined;
    act(() => { renderer = create(<Harness />); });
    return {
      api,
      formValues,
      configRevisionRef,
      setTestStatus,
      setTestResult,
      unmount: () => act(() => { renderer?.unmount(); }),
    };
  };

  it('calls AITestProviderModel when modelOverride is provided and AITestProvider otherwise', async () => {
    const AITestProvider = vi.fn().mockResolvedValue({
      success: true,
      message: 'endpoint ok',
      checkKind: 'endpoint',
      modelVerified: false,
    });
    const AITestProviderModel = vi.fn().mockResolvedValue({
      success: true,
      message: 'model ok',
      checkKind: 'model-response',
      modelVerified: true,
    });
    const harness = mountChecks({ AITestProvider, AITestProviderModel });

    let probeRes: ProviderCheckResult | null = null;
    await act(async () => { probeRes = await harness.api.handleTestProvider('gpt-specific'); });
    expect(AITestProviderModel).toHaveBeenCalledWith(expect.objectContaining({ model: 'gpt-specific' }));
    expect(AITestProvider).not.toHaveBeenCalled();
    expect(probeRes).toMatchObject({ success: true, checkKind: 'model-response', modelVerified: true });

    await act(async () => { await harness.api.handleTestProvider(); });
    expect(AITestProvider).toHaveBeenCalledWith(expect.objectContaining({ model: 'gpt-default' }));

    harness.unmount();
  });

  it('falls back to AITestProvider when AITestProviderModel is absent and surfaces probe errors', async () => {
    const AITestProvider = vi.fn().mockResolvedValue({
      success: false,
      message: 'model not found',
      checkKind: 'none',
      modelVerified: false,
    });
    const harness = mountChecks({ AITestProvider });

    let res: ProviderCheckResult | null = null;
    await act(async () => { res = await harness.api.handleTestProvider('gpt-missing'); });
    expect(AITestProvider).toHaveBeenCalledWith(expect.objectContaining({ model: 'gpt-missing' }));
    expect(res).toMatchObject({ success: false, message: 'model not found' });
    expect(harness.setTestStatus).toHaveBeenCalledWith('error');
    harness.unmount();
  });

  it('returns null instead of empty array when handleSyncProviderModels is invalidated mid-flight', async () => {
    let resolveList!: (value: { success: boolean; models: string[] }) => void;
    const AIListProviderModels = vi.fn().mockImplementation(
      () => new Promise<{ success: boolean; models: string[] }>((resolve) => { resolveList = resolve; }),
    );
    const harness = mountChecks({ AIListProviderModels });

    let result: string[] | null | undefined;
    await act(async () => {
      const pending = harness.api.handleSyncProviderModels();
      await Promise.resolve();
      await Promise.resolve();
      harness.configRevisionRef.current += 1;
      resolveList({ success: true, models: ['gpt-5'] });
      result = await pending;
    });
    expect(result).toBeNull();
    harness.unmount();
  });
});
