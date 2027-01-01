import React from 'react';
import { Form } from 'antd';
import type { FormInstance } from 'antd/es/form';

import type { AIProviderConfig } from '../../types';
import {
  buildProviderModelOptions,
  type CLIModelCatalog,
  type ProviderCheckResult,
} from '../../utils/aiProviderManagement';
import { parseModelContextProfile, type AIModelContextProfile } from '../../utils/aiChatRuntime';
import { type ProviderEndpointType } from '../../utils/aiProviderEndpoints';
import { parseCursorCLIModelID } from '../../utils/cursorCLIModelEffort';
import { AIGetModelContextProfile } from '../../../wailsjs/go/aiservice/Service';
import type { ai } from '../../../wailsjs/go/models';
import { useProviderModelCatalog } from '../aiSettings/hooks/useProviderModelCatalogLabels';
import type { ModelBubbleTestState } from './AIProviderModelBubblePicker';

export interface UseAISettingsProviderModelsInput {
  form: FormInstance;
  editorScope: string;
  editorReady: boolean;
  editingProvider: AIProviderConfig | null;
  presetKeyFromForm: string;
  selectedEndpointType?: ProviderEndpointType;
  usesLocalCLI: boolean;
  duplicateCLI: boolean;
  watchedType: unknown;
  watchedApiFormat?: string;
  watchedAuthMode: unknown;
  modelCatalog: CLIModelCatalog | null;
  modelDiscoveryError: boolean;
  activeCLICapability?: ai.CLICapabilityView;
  testing: boolean;
  testStatus: 'idle' | 'success' | 'error';
  testResult?: ProviderCheckResult | null;
  onValuesChange?: (changed: Record<string, unknown>) => void;
  onSyncProviderModels?: (options?: { silent?: boolean }) => Promise<string[] | null>;
  onTestProvider: (modelOverride?: string) => void | Promise<ProviderCheckResult | null | undefined>;
  revealFirstErrorSoon: () => void;
}

export function useAISettingsProviderModels(input: UseAISettingsProviderModelsInput) {
  const {
    form,
    editorScope,
    editorReady,
    editingProvider,
    presetKeyFromForm,
    selectedEndpointType,
    usesLocalCLI,
    duplicateCLI,
    watchedType,
    watchedApiFormat,
    watchedAuthMode,
    modelCatalog,
    modelDiscoveryError,
    activeCLICapability,
    testing,
    testStatus,
    testResult,
    onValuesChange,
    onSyncProviderModels,
    onTestProvider,
    revealFirstErrorSoon,
  } = input;

  const watchedModel = Form.useWatch('model', form);
  const watchedEffort = Form.useWatch('effort', { form, preserve: true });
  const watchedInlineCompletionModel = Form.useWatch('inlineCompletionModel', form);
  const watchedDisabledModels = Form.useWatch('disabledModels', { form, preserve: true }) || [];
  const watchedCustomModels = Form.useWatch('customModels', { form, preserve: true }) || [];
  const watchedRemovedModels = Form.useWatch('removedModels', { form, preserve: true }) || [];
  const watchedBaseUrl = String(Form.useWatch('baseUrl', { form, preserve: true }) || '').trim();
  const watchedContextWindow = Number(Form.useWatch('contextWindow', { form, preserve: true }) || 0);
  const watchedApiKey = String(Form.useWatch('apiKey', { form, preserve: true }) || '');
  const watchedHeaderRows = Form.useWatch('headerRows', { form, preserve: true }) || [];
  const watchedExtraBodyJson = String(Form.useWatch('extraBodyJson', { form, preserve: true }) || '');

  // Context window tiers are resolved by the backend for the active provider transport + model.
  const [contextProfile, setContextProfile] = React.useState<{
    scope: string;
    profile: AIModelContextProfile | null;
  }>({ scope: '', profile: null });
  const contextProfileScope = `${editorScope}:${String(watchedType || '')}:${String(watchedApiFormat || '')}:${watchedBaseUrl}:${String(watchedModel || '').trim()}`;

  React.useEffect(() => {
    const model = String(watchedModel || '').trim();
    if (!editorReady || duplicateCLI || !model) {
      setContextProfile({ scope: contextProfileScope, profile: null });
      return;
    }
    let cancelled = false;
    Promise.resolve()
      .then(() =>
        AIGetModelContextProfile({
          ...(editingProvider as AIProviderConfig),
          ...(watchedType ? { type: watchedType as AIProviderConfig['type'] } : {}),
          ...(watchedApiFormat ? { apiFormat: watchedApiFormat } : {}),
          baseUrl: watchedBaseUrl,
          model,
        } as AIProviderConfig),
      )
      .then((profile) => {
        if (!cancelled) setContextProfile({ scope: contextProfileScope, profile: parseModelContextProfile(profile) });
      })
      .catch(() => {
        if (!cancelled) setContextProfile({ scope: contextProfileScope, profile: null });
      });
    return () => { cancelled = true; };
  }, [contextProfileScope, editorReady, duplicateCLI, watchedModel, watchedType, watchedApiFormat, watchedBaseUrl, editingProvider]);

  const activeContextProfile = contextProfile.scope === contextProfileScope ? contextProfile.profile : null;
  const contextWindowOptions = activeContextProfile?.options || [];
  const contextWindowSelectable = contextWindowOptions.length > 1;

  // Clear stale contextWindow overrides when switching to a single-tier model or an unsupported tier.
  React.useEffect(() => {
    if (!activeContextProfile) return;
    const normalized = contextWindowSelectable && activeContextProfile.options.includes(watchedContextWindow)
      ? watchedContextWindow
      : 0;
    if (normalized === watchedContextWindow) return;
    form.setFieldValue('contextWindow', normalized);
    onValuesChange?.({ contextWindow: normalized });
  }, [contextWindowSelectable, activeContextProfile, watchedContextWindow, form, onValuesChange]);

  // Key fetched upstream models by endpoint & credentials (NOT editorSessionKey),
  // so saving or testing a provider keeps the exact provider-returned model list intact.
  const upstreamScope = JSON.stringify({
    presetKey: presetKeyFromForm,
    type: watchedType,
    apiFormat: watchedApiFormat,
    authMode: watchedAuthMode,
    baseUrl: watchedBaseUrl,
    apiKey: watchedApiKey,
    headerRows: watchedHeaderRows,
  });
  const upstreamScopeRef = React.useRef(upstreamScope);
  upstreamScopeRef.current = upstreamScope;
  const upstreamRequestRef = React.useRef(0);
  const upstreamSyncRunningRef = React.useRef(false);
  const [upstreamModelResponse, setUpstreamModelResponse] = React.useState<{ scope: string; models: string[] } | null>(null);
  const [upstreamModelsLoading, setUpstreamModelsLoading] = React.useState(false);
  const upstreamModels = upstreamModelResponse?.scope === upstreamScope ? upstreamModelResponse.models : [];

  React.useEffect(() => {
    upstreamRequestRef.current += 1;
    upstreamSyncRunningRef.current = false;
    setUpstreamModelsLoading(false);
  }, [upstreamScope]);

  // Clear fetched models when leaving the editor or switching to a different saved provider,
  // while preserving them across saving a new draft ('' -> savedId) or re-saving the same provider.
  const lastProviderIdRef = React.useRef<string>(editingProvider?.id || '');
  React.useEffect(() => {
    const nextId = editingProvider?.id || '';
    const prevId = lastProviderIdRef.current;
    lastProviderIdRef.current = nextId;
    if (!editorReady || (prevId !== '' && nextId !== prevId)) {
      upstreamRequestRef.current += 1;
      upstreamSyncRunningRef.current = false;
      setUpstreamModelsLoading(false);
      setUpstreamModelResponse(null);
    }
  }, [editorReady, editingProvider?.id]);

  const supportsUpstreamModelSync = Boolean(
    onSyncProviderModels
    && !usesLocalCLI
    && selectedEndpointType !== 'cli'
    && String(watchedApiFormat || '').trim().toLowerCase() !== 'codebuddy-cli',
  );

  const syncUpstreamModels = React.useCallback(async (options?: { silent?: boolean }) => {
    if (!supportsUpstreamModelSync || upstreamSyncRunningRef.current || !onSyncProviderModels) return;
    const request = ++upstreamRequestRef.current;
    const scope = upstreamScope;
    upstreamSyncRunningRef.current = true;
    setUpstreamModelsLoading(true);
    try {
      const models = await onSyncProviderModels(options);
      if (!Array.isArray(models) || models.length === 0) return;
      if (request === upstreamRequestRef.current && scope === upstreamScopeRef.current) {
        setUpstreamModelResponse({ scope, models });
        const customModelList = form.getFieldValue('customModels');
        const customSet = new Set<string>(Array.isArray(customModelList) ? customModelList : []);
        const disabledList = form.getFieldValue('disabledModels');
        const disabledSet = new Set<string>(Array.isArray(disabledList) ? disabledList : []);
        const removedList = form.getFieldValue('removedModels');
        const removedSet = new Set<string>(Array.isArray(removedList) ? removedList : []);
        const eligibleModels = models.filter((id) => !disabledSet.has(id) && !removedSet.has(id));
        const currentModel = String(form.getFieldValue('model') || '').trim();
        const patch: Record<string, unknown> = {};
        if (!currentModel || (!models.includes(currentModel) && !customSet.has(currentModel))) {
          const preferred = eligibleModels[0];
          if (preferred) {
            form.setFieldValue('model', preferred);
            patch.model = preferred;
          }
        }
        const currentInline = String(form.getFieldValue('inlineCompletionModel') || '').trim();
        if (currentInline && !models.includes(currentInline) && !customSet.has(currentInline)) {
          form.setFieldValue('inlineCompletionModel', '');
          patch.inlineCompletionModel = '';
        }
        if (Object.keys(patch).length > 0) {
          onValuesChange?.(patch);
        }
      }
    } catch {
      // Owner reports the localized error; keep current model bubbles unchanged.
    } finally {
      if (request === upstreamRequestRef.current) {
        upstreamSyncRunningRef.current = false;
        setUpstreamModelsLoading(false);
      }
    }
  }, [
    form,
    onSyncProviderModels,
    onValuesChange,
    supportsUpstreamModelSync,
    upstreamScope,
  ]);

  React.useEffect(() => () => { upstreamRequestRef.current += 1; }, []);

  const removedModelSet = new Set<string>(watchedRemovedModels);
  const hasUpstreamModels = !usesLocalCLI && upstreamModels.length > 0;

  // Never dump models.dev preset lists into the provider editor on entry.
  // Only display models returned by the provider ("Fetch models") or explicitly saved/added,
  // and enrich those exact IDs against models.dev for display names & capability badges.
  const rawModelOptions = (
    hasUpstreamModels
      ? buildProviderModelOptions(upstreamModels, watchedCustomModels)
      : buildProviderModelOptions(
        usesLocalCLI ? modelCatalog?.models : undefined,
        [watchedModel, watchedInlineCompletionModel, usesLocalCLI ? activeCLICapability?.defaultModel : undefined],
        watchedCustomModels,
        watchedDisabledModels,
      )
  ).filter((option) => !removedModelSet.has(option.value));

  const modelCatalogResolved = useProviderModelCatalog(
    rawModelOptions,
    hasUpstreamModels ? [] : [
      String(watchedModel || '').trim(),
      String(watchedInlineCompletionModel || '').trim(),
    ],
  );
  const modelOptions = modelCatalogResolved.options;
  const disabledModels = new Set<string>(watchedDisabledModels);
  const enabledModelOptions = modelOptions.filter((option) => !disabledModels.has(option.value));

  const activeCatalogModel = String(watchedModel || modelCatalog?.defaultModel || '').trim();
  const activeModelCapability = activeCatalogModel ? modelCatalog?.modelCapabilities?.[activeCatalogModel] : undefined;
  const activeEffortValues = activeModelCapability?.effortValues?.length
    ? activeModelCapability.effortValues
    : (activeCLICapability?.effortValues || []);
  const effortSelectable = activeEffortValues.length > 0;
  const cursorCLIEffort = String(watchedApiFormat || '').trim().toLowerCase() === 'cursor-cli';

  React.useEffect(() => {
    const effort = String(watchedEffort || '').trim().toLowerCase();
    if (!usesLocalCLI || !effort) return;
    // Wait until CLI capabilities or per-model catalog have resolved before normalizing saved effort.
    if (!activeCLICapability && !activeModelCapability) return;
    if (!activeModelCapability && !cursorCLIEffort) return;
    if (activeEffortValues.includes(effort)) return;
    form.setFieldValue('effort', undefined);
    onValuesChange?.({ effort: undefined });
  }, [activeCLICapability, activeEffortValues, activeModelCapability, cursorCLIEffort, form, onValuesChange, usesLocalCLI, watchedEffort]);

  React.useEffect(() => {
    if (!usesLocalCLI || !cursorCLIEffort) return;
    if (!activeCLICapability && !activeModelCapability) return;
    const model = String(watchedModel || '').trim();
    if (!model) return;
    const parsed = parseCursorCLIModelID(model);
    const nextEffort = parsed.effort && activeEffortValues.includes(parsed.effort) ? parsed.effort : undefined;
    const current = String(watchedEffort || '').trim().toLowerCase() || undefined;
    if (nextEffort === current) return;
    form.setFieldValue('effort', nextEffort);
    onValuesChange?.({ effort: nextEffort });
  }, [activeCLICapability, activeEffortValues, activeModelCapability, cursorCLIEffort, form, onValuesChange, usesLocalCLI, watchedEffort, watchedModel]);

  const modelSourceKey = modelCatalog?.stale ? 'ai_settings.form.model_catalog.stale'
    : modelDiscoveryError ? 'ai_settings.form.models_manual_fallback'
      : upstreamModels.length ? 'ai_settings.form.model_catalog.upstream'
        : !usesLocalCLI ? 'ai_settings.form.model_catalog.saved'
          : `ai_settings.form.model_catalog.${modelCatalog?.source || 'none'}`;

  // Per-model test badges are scoped to transport + credentials + extraBodyJson
  // and cleared whenever provider-level tests are invalidated.
  const modelTestScope = `${upstreamScope}:${watchedExtraBodyJson}`;
  const modelTestScopeRef = React.useRef(modelTestScope);
  modelTestScopeRef.current = modelTestScope;
  const modelTestEpochRef = React.useRef(0);
  const [modelTestStateMap, setModelTestStateMap] = React.useState<{
    scope: string;
    states: Record<string, ModelBubbleTestState>;
  }>({ scope: '', states: {} });

  React.useEffect(() => {
    modelTestEpochRef.current += 1;
    setModelTestStateMap({ scope: modelTestScope, states: {} });
  }, [modelTestScope]);

  const prevTestActiveRef = React.useRef(false);
  React.useEffect(() => {
    const isActive = testStatus !== 'idle' || Boolean(testResult) || testing;
    if (prevTestActiveRef.current && !isActive) {
      modelTestEpochRef.current += 1;
      setModelTestStateMap({ scope: modelTestScopeRef.current, states: {} });
    }
    prevTestActiveRef.current = isActive;
  }, [testStatus, testResult, testing]);

  const activeModelTestStates = modelTestStateMap.scope === modelTestScope ? modelTestStateMap.states : {};

  const handleTestProvider = React.useCallback((modelOverride?: string) => {
    const targetModel = String(modelOverride ?? watchedModel ?? '').trim();
    const scopeAtStart = modelTestScopeRef.current;
    const epochAtStart = modelTestEpochRef.current;
    const startedAt = Date.now();
    if (targetModel) {
      setModelTestStateMap((prev) => ({
        scope: scopeAtStart,
        states: { ...(prev.scope === scopeAtStart ? prev.states : {}), [targetModel]: { status: 'testing' } },
      }));
    }
    const maybePromise = onTestProvider(modelOverride);
    revealFirstErrorSoon();
    if (maybePromise && typeof (maybePromise as Promise<ProviderCheckResult | null | undefined>).then === 'function') {
      void (maybePromise as Promise<ProviderCheckResult | null | undefined>).then((result) => {
        if (!targetModel || epochAtStart !== modelTestEpochRef.current || scopeAtStart !== modelTestScopeRef.current) {
          return;
        }
        const isModelVerifiedSuccess = Boolean(result?.success && (result.modelVerified || usesLocalCLI));
        if (!result || (result.success && !isModelVerifiedSuccess)) {
          setModelTestStateMap((prev) => {
            if (prev.scope !== scopeAtStart) return prev;
            const next = { ...prev.states };
            delete next[targetModel];
            return { scope: scopeAtStart, states: next };
          });
          return;
        }
        const latencyMs = Math.max(1, Date.now() - startedAt);
        setModelTestStateMap((prev) => ({
          scope: scopeAtStart,
          states: {
            ...(prev.scope === scopeAtStart ? prev.states : {}),
            [targetModel]: isModelVerifiedSuccess
              ? { status: 'success', latencyMs }
              : { status: 'error', message: result.message },
          },
        }));
      }).catch(() => {
        if (!targetModel || epochAtStart !== modelTestEpochRef.current || scopeAtStart !== modelTestScopeRef.current) {
          return;
        }
        setModelTestStateMap((prev) => {
          if (prev.scope !== scopeAtStart) return prev;
          const next = { ...prev.states };
          delete next[targetModel];
          return { scope: scopeAtStart, states: next };
        });
      });
    }
  }, [watchedModel, onTestProvider, revealFirstErrorSoon, usesLocalCLI]);

  return {
    watchedModel,
    watchedInlineCompletionModel,
    watchedDisabledModels,
    watchedCustomModels,
    watchedRemovedModels,
    watchedBaseUrl,
    watchedContextWindow,
    watchedApiKey,
    activeContextProfile,
    contextWindowOptions,
    contextWindowSelectable,
    upstreamModels,
    upstreamModelsLoading,
    supportsUpstreamModelSync,
    handleWorkbenchValuesChange: onValuesChange,
    syncUpstreamModels,
    modelCatalogResolved,
    modelOptions,
    disabledModels,
    enabledModelOptions,
    activeEffortValues,
    effortSelectable,
    cursorCLIEffort,
    modelSourceKey,
    activeModelTestStates,
    handleTestProvider,
  };
}
