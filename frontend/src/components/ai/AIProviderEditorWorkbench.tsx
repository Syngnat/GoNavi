import React from 'react';
import { Button, Dropdown, Form, Input } from 'antd';
import { DownOutlined, LeftOutlined } from '@ant-design/icons';
import type { FormInstance } from 'antd/es/form';

import type { AIProviderConfig } from '../../types';
import type { CLIModelCatalog, ProviderCheckResult } from '../../utils/aiProviderManagement';
import { formatContextSize, type AIModelContextProfile } from '../../utils/aiChatRuntime';
import { getProviderEndpointTypes, type ProviderEndpointType } from '../../utils/aiProviderEndpoints';
import type { ProviderPresetEndpoint, ProviderPresetMode } from '../../utils/aiProviderPresets';
import { formatContextTier, modelCatalogEntryFor, type ModelCatalogEntry } from '../../utils/modelsDevCatalog';
import { isProviderSecretRequirementSatisfied } from '../../utils/providerSecretDraft';
import type { ai } from '../../../wailsjs/go/models';
import type { OverlayWorkbenchTheme } from '../../utils/overlayWorkbenchTheme';
import type { AISettingsProviderPresetOption } from './AISettingsProvidersSection';
import AIProviderPresetSelect, { type PartnerOption } from './AIProviderPresetSelect';
import AIProviderModeSegmented from './AIProviderModeSegmented';
import AIProviderEditorEndpointCard from './AIProviderEditorEndpointCard';
import AIProviderEditorModelsCard from './AIProviderEditorModelsCard';
import AIProviderEditorInspector from './AIProviderEditorInspector';
import type { ModelBubbleTestState } from './AIProviderModelBubblePicker';
import { BuiltinAICard } from './BuiltinAICard';
import './AIProviderEditorWorkbench.css';

export interface AIProviderEditorWorkbenchProps {
  form: FormInstance;
  editorScope: string;
  editorScrollRef: React.RefObject<HTMLDivElement>;
  editingProvider: AIProviderConfig | null;
  presetKeyFromForm: string;
  presetFromForm?: AISettingsProviderPresetOption;
  activePresetConnection?: AISettingsProviderPresetOption | ProviderPresetMode;
  providerPresets: AISettingsProviderPresetOption[];
  partners: PartnerOption[];
  canChoosePreset: (preset: { key: string }) => boolean;
  providersLoading: boolean;
  loadError?: string;
  loading: boolean;
  testing: boolean;
  dirty: boolean;
  saveMode: 'save' | 'copy';
  saveActionLabel: string;
  canSaveAsCopy: boolean;
  darkMode: boolean;
  overlayTheme: OverlayWorkbenchTheme;
  builtinAI: boolean;
  usesLocalCLI: boolean;
  duplicateCLI: boolean;
  showAuthMethod: boolean;
  selectedEndpointType?: ProviderEndpointType;
  endpointOptions: ProviderPresetEndpoint[];
  supportsAdvancedEndpoint: boolean;
  codeBuddyUsesOptionalSecret: boolean;
  primaryPasswordVisible: boolean;
  onPrimaryPasswordVisibleChange: (visible: boolean) => void;
  watchedModel: string;
  watchedBaseUrl: string;
  watchedApiKey: string;
  watchedInlineCompletionModel: string;
  watchedContextWindow: number;
  watchedDisabledModels: string[];
  watchedCustomModels: string[];
  watchedRemovedModels: string[];
  cliCommand: string;
  cliPathIsManual: boolean;
  activeCLICapability?: ai.CLICapabilityView;
  activeEffortValues: string[];
  effortSelectable: boolean;
  cursorCLIEffort: boolean;
  modelCatalog: CLIModelCatalog | null;
  modelOptions: Array<{ value: string; label: string }>;
  enabledModelOptions: Array<{ value: string; label: string }>;
  upstreamModels: string[];
  modelsDevIndex: Map<string, ModelCatalogEntry>;
  modelsDevAvailable: boolean;
  modelSourceKey: string;
  modelsLoading: boolean;
  upstreamModelsLoading: boolean;
  supportsUpstreamModelSync: boolean;
  supportsCLIModelSync: boolean;
  catalogNotice: { tone: 'success' | 'error'; text: string } | null;
  modelTestStates: Readonly<Record<string, ModelBubbleTestState>>;
  modelManagementRequest: { scope: string; request: number };
  onOpenModelManagement: () => void;
  onSyncUpstreamModels: () => void;
  onRefreshCLIModels: () => void;
  onPatchModels: (patch: Record<string, string[]>) => void;
  activeContextProfile: AIModelContextProfile | null;
  contextWindowOptions: number[];
  contextWindowSelectable: boolean;
  requiredModelRule: { validator: (_: unknown, value: string) => Promise<void> };
  testStatus: 'idle' | 'success' | 'error';
  testResult?: ProviderCheckResult | null;
  onValuesChange?: (changed: Record<string, unknown>) => void;
  onPresetChange: (presetKey: string, endpointType?: ProviderEndpointType) => void;
  onConnectionModeChange?: (modeKey: string) => void;
  onAuthModeChange: (authMode: NonNullable<AIProviderConfig['authMode']>) => void;
  onCopyPartnerCode?: (code: string) => Promise<void>;
  onApplyPartnerBaseUrl?: (baseUrl: string, label: string) => void | Promise<void>;
  onOpenPartner: (url: string) => void;
  onReloadProviders?: () => void;
  onCancelEdit: () => void;
  onTestProvider: (modelOverride?: string) => void;
  onSaveProvider: () => void;
  onSaveProviderAsCopy?: () => void;
  copy: (key: string, params?: Record<string, string | number>) => string;
}

const AIProviderEditorWorkbench: React.FC<AIProviderEditorWorkbenchProps> = (props) => {
  const {
    form, editorScope, editorScrollRef, editingProvider, presetKeyFromForm, presetFromForm,
    activePresetConnection, providerPresets, partners, canChoosePreset, providersLoading, loadError,
    loading, testing, dirty, saveMode, saveActionLabel, canSaveAsCopy, darkMode, overlayTheme,
    builtinAI, usesLocalCLI, duplicateCLI, showAuthMethod, selectedEndpointType, endpointOptions,
    supportsAdvancedEndpoint, codeBuddyUsesOptionalSecret, primaryPasswordVisible,
    onPrimaryPasswordVisibleChange, watchedModel, watchedBaseUrl, watchedApiKey,
    watchedInlineCompletionModel, watchedContextWindow,
    watchedDisabledModels, watchedCustomModels, watchedRemovedModels, cliCommand, cliPathIsManual,
    activeCLICapability, activeEffortValues, effortSelectable, cursorCLIEffort, modelCatalog,
    modelOptions, enabledModelOptions, upstreamModels, modelsDevIndex, modelsDevAvailable, modelSourceKey,
    modelsLoading, upstreamModelsLoading, supportsUpstreamModelSync, supportsCLIModelSync,
    catalogNotice, modelTestStates, modelManagementRequest, onOpenModelManagement, onSyncUpstreamModels,
    onRefreshCLIModels, onPatchModels, activeContextProfile, contextWindowOptions,
    contextWindowSelectable, requiredModelRule, testStatus, testResult, onValuesChange,
    onPresetChange, onConnectionModeChange, onAuthModeChange, onCopyPartnerCode,
    onApplyPartnerBaseUrl, onOpenPartner, onReloadProviders, onCancelEdit, onTestProvider,
    onSaveProvider, onSaveProviderAsCopy, copy,
  } = props;

  const fieldLabel = (key: string) => (
    <span style={{ fontWeight: 500, color: overlayTheme.titleText }}>{copy(key)}</span>
  );
  const endpointLabel = (endpoint: ProviderEndpointType) => copy(`ai_settings.endpoint.${endpoint}.label`);

  const trimmedModel = String(watchedModel || '').trim();
  const matchedModelEntry = trimmedModel ? modelCatalogEntryFor(modelsDevIndex, trimmedModel) : undefined;
  const modelsDevMatchedCount = modelOptions.reduce(
    (count, option) => (modelCatalogEntryFor(modelsDevIndex, option.value) ? count + 1 : count),
    0,
  );
  const effectiveContextWindow = watchedContextWindow
    || activeContextProfile?.defaultWindow
    || matchedModelEntry?.contextWindow
    || 0;
  const contextDisplay = effectiveContextWindow
    ? (watchedContextWindow || activeContextProfile?.defaultWindow
      ? formatContextSize(effectiveContextWindow)
      : formatContextTier(effectiveContextWindow))
    : '';
  const contextFromModelsDev = Boolean(
    matchedModelEntry?.contextWindow
    && (
      !activeContextProfile?.defaultWindow
      || Math.abs(matchedModelEntry.contextWindow - effectiveContextWindow) / Math.max(effectiveContextWindow, 1) <= 0.08
    ),
  );
  const effectiveEndpointType: ProviderEndpointType = selectedEndpointType || 'openai';
  const availableEndpoints = activePresetConnection ? getProviderEndpointTypes(activePresetConnection) : [effectiveEndpointType];
  const protocolLabel = builtinAI
    ? copy('ai_settings.provider.editor.badge_hosted')
    : usesLocalCLI
      ? cliCommand
      : endpointLabel(availableEndpoints.length <= 1 ? (availableEndpoints[0] || effectiveEndpointType) : effectiveEndpointType);
  const kindBadgeKey = builtinAI
    ? 'ai_settings.provider.editor.badge_hosted'
    : usesLocalCLI
      ? 'ai_settings.provider.editor.badge_local_cli'
      : (presetKeyFromForm === 'custom' || presetKeyFromForm === 'ollama')
        ? 'ai_settings.provider.editor.badge_custom'
        : 'ai_settings.provider.editor.badge_official';
  const hasHeaderConnectionModes = Boolean(presetFromForm?.modes?.length);
  const hasHeaderOpenAIAuth = !hasHeaderConnectionModes && presetKeyFromForm === 'openai' && !builtinAI;
  const hasInlineAuthMode = showAuthMethod && presetKeyFromForm !== 'openai';
  const hasEndpointReady = usesLocalCLI || codeBuddyUsesOptionalSecret || Boolean(watchedBaseUrl.trim());
  const hasSecretReady = usesLocalCLI || isProviderSecretRequirementSatisfied({
    apiKeyInput: watchedApiKey,
    currentAuthMode: 'api-key',
    editingProvider,
    allowEmptySecret: codeBuddyUsesOptionalSecret,
  });
  const hasModelReady = Boolean(trimmedModel) || usesLocalCLI || codeBuddyUsesOptionalSecret;

  return (
    <Form
      form={form}
      layout="vertical"
      size="small"
      onValuesChange={onValuesChange}
      className="gonavi-ai-provider-form gonavi-ai-editor-workbench"
      data-testid="ai-provider-editor-workbench"
    >
      <Form.Item name="presetKey" hidden><Input /></Form.Item>
      <Form.Item name="type" hidden><Input /></Form.Item>
      {!hasHeaderConnectionModes && <Form.Item name="connectionMode" hidden><Input /></Form.Item>}
      {!showAuthMethod && <Form.Item name="authMode" hidden><Input /></Form.Item>}
      <Form.Item name="apiFormat" hidden><Input /></Form.Item>
      {!usesLocalCLI && <Form.Item name="effort" hidden><Input /></Form.Item>}

      <header className="gonavi-ai-editor-header">
        <div className="gonavi-ai-editor-header-left">
          <button type="button" className="gonavi-ai-editor-back-btn" onClick={onCancelEdit}>
            <LeftOutlined aria-hidden="true" />
            <span>{copy('ai_settings.provider.editor.back_to_directory')}</span>
          </button>
          <span className="gonavi-ai-editor-header-sep" aria-hidden="true" />
          <AIProviderPresetSelect
            className="gonavi-ai-editor-preset-picker gonavi-ai-provider-add-preset-select"
            value={presetKeyFromForm}
            presets={providerPresets}
            pluginPresets={[]}
            pluginLabel={copy('plugin.ai_provider.label')}
            pluginUnavailableLabel={copy('plugin.ai_provider.unavailable')}
            canSelect={canChoosePreset}
            disabled={providersLoading || Boolean(loadError) || loading}
            dark={darkMode}
            builtinLabel={copy('ai_settings.provider.builtin')}
            partnerLabel={copy('ai_settings.provider.partners')}
            partnerPromoLabel={copy('ai_settings.provider.partner.promo_label')}
            partnerPromoCopyingLabel={copy('ai_settings.provider.partner.copying')}
            partnerPromoCopyFailedLabel={copy('ai_settings.provider.partner.copy_failed')}
            partnerPromoCopyActionLabel={copy('ai_settings.provider.partner.copy_action')}
            partnerApplyBaseUrlActionLabel={copy('ai_settings.provider.partner.apply_base_url_action')}
            partnerVisitActionLabel={copy('ai_settings.provider.partner.visit_action')}
            partners={partners}
            onCopyPartnerCode={onCopyPartnerCode}
            onApplyPartnerBaseUrl={onApplyPartnerBaseUrl}
            onOpenPartner={onOpenPartner}
            ariaLabel={copy('ai_settings.form.provider')}
            placeholder={copy('ai_settings.form.provider')}
            onChange={(key) => onPresetChange(key)}
          />
          <span className="gonavi-ai-editor-kind-badge">{copy(kindBadgeKey)}</span>
        </div>

        <div className="gonavi-ai-editor-header-right">
          {hasHeaderConnectionModes && (
            <Form.Item
              className="gonavi-ai-provider-auth-method"
              label={
                <span className="gonavi-ai-editor-sr-only">
                  {copy(presetFromForm?.modeLabelKey || 'ai_settings.form.section.service_type')}
                </span>
              }
              name="connectionMode"
            >
              <AIProviderModeSegmented
                ariaLabel={copy(presetFromForm?.modeLabelKey || 'ai_settings.form.section.service_type')}
                options={(presetFromForm?.modes || []).map((mode) => ({ value: mode.key, label: mode.label }))}
                onChange={(modeKey) => onConnectionModeChange?.(modeKey)}
              />
            </Form.Item>
          )}
          {hasHeaderOpenAIAuth && (
            <Form.Item
              className="gonavi-ai-provider-auth-method"
              label={<span className="gonavi-ai-editor-sr-only">{copy('ai_settings.form.auth_method')}</span>}
              name="authMode"
            >
              <AIProviderModeSegmented
                ariaLabel={copy('ai_settings.form.auth_method')}
                options={[
                  { value: 'api-key', label: copy('ai_settings.form.auth_api_key') },
                  { value: 'local-cli', label: copy('ai_settings.form.auth_codex_subscription') },
                ]}
                onChange={(mode) => onAuthModeChange(mode as NonNullable<AIProviderConfig['authMode']>)}
              />
            </Form.Item>
          )}
        </div>
      </header>

      <div ref={editorScrollRef} className="gonavi-ai-provider-editor-scroll">
        <div className="gonavi-ai-editor-split">
          <div className="gonavi-ai-editor-main">
            {duplicateCLI && (
              <div role="alert" className="gonavi-ai-editor-alert">
                {copy('ai_settings.provider.duplicate_cli')}
              </div>
            )}

            {builtinAI ? (
              <BuiltinAICard copy={copy} onChanged={onReloadProviders} />
            ) : (
              <>
                <AIProviderEditorEndpointCard
                  editorScope={editorScope}
                  form={form}
                  editingProvider={editingProvider}
                  presetKeyFromForm={presetKeyFromForm}
                  presetFromForm={presetFromForm}
                  usesLocalCLI={usesLocalCLI}
                  hasInlineAuthMode={hasInlineAuthMode}
                  selectedEndpointType={effectiveEndpointType}
                  availableEndpoints={availableEndpoints}
                  endpointOptions={endpointOptions}
                  supportsAdvancedEndpoint={supportsAdvancedEndpoint}
                  codeBuddyUsesOptionalSecret={codeBuddyUsesOptionalSecret}
                  loading={loading}
                  primaryPasswordVisible={primaryPasswordVisible}
                  onPrimaryPasswordVisibleChange={onPrimaryPasswordVisibleChange}
                  watchedModel={watchedModel}
                  cliCommand={cliCommand}
                  cliPathIsManual={cliPathIsManual}
                  activeCLICapability={activeCLICapability}
                  activeEffortValues={activeEffortValues}
                  effortSelectable={effortSelectable}
                  cursorCLIEffort={cursorCLIEffort}
                  modelCatalog={modelCatalog}
                  onValuesChange={onValuesChange}
                  onPresetChange={onPresetChange}
                  onAuthModeChange={onAuthModeChange}
                  fieldLabel={fieldLabel}
                  endpointLabel={endpointLabel}
                  copy={copy}
                />
                <AIProviderEditorModelsCard
                  editorScope={editorScope}
                  usesLocalCLI={usesLocalCLI}
                  codeBuddyUsesOptionalSecret={codeBuddyUsesOptionalSecret}
                  watchedModel={watchedModel}
                  watchedInlineCompletionModel={watchedInlineCompletionModel}
                  watchedDisabledModels={watchedDisabledModels}
                  watchedCustomModels={watchedCustomModels}
                  watchedRemovedModels={watchedRemovedModels}
                  modelOptions={modelOptions}
                  enabledModelOptions={enabledModelOptions}
                  upstreamModels={upstreamModels}
                  modelsDevIndex={modelsDevIndex}
                  modelsDevAvailable={modelsDevAvailable}
                  modelSourceKey={modelSourceKey}
                  modelsLoading={modelsLoading}
                  upstreamModelsLoading={upstreamModelsLoading}
                  testing={testing}
                  supportsUpstreamModelSync={supportsUpstreamModelSync}
                  supportsCLIModelSync={supportsCLIModelSync}
                  catalogNotice={catalogNotice}
                  modelTestStates={modelTestStates}
                  modelManagementRequest={modelManagementRequest}
                  onOpenModelManagement={onOpenModelManagement}
                  onSyncUpstreamModels={onSyncUpstreamModels}
                  onRefreshCLIModels={onRefreshCLIModels}
                  onTestModel={(modelId) => onTestProvider(modelId)}
                  onSetCompletionModel={(modelId) => {
                    form.setFieldValue('inlineCompletionModel', modelId);
                    onValuesChange?.({ inlineCompletionModel: modelId });
                  }}
                  onCopyModelId={onCopyPartnerCode ? (modelId) => { void onCopyPartnerCode(modelId); } : undefined}
                  onPatchModels={onPatchModels}
                  activeContextProfile={activeContextProfile}
                  contextWindowOptions={contextWindowOptions}
                  contextWindowSelectable={contextWindowSelectable}
                  requiredModelRule={requiredModelRule}
                  fieldLabel={fieldLabel}
                  copy={copy}
                />
              </>
            )}
          </div>

          <AIProviderEditorInspector
            protocolLabel={protocolLabel}
            modelId={trimmedModel}
            matchedModelName={matchedModelEntry?.name || ''}
            contextLabel={contextDisplay}
            contextFromModelsDev={contextFromModelsDev}
            modelsDevAvailable={modelsDevAvailable}
            modelsDevPresetCount={0}
            modelsDevMatchedCount={modelsDevMatchedCount}
            upstreamModelCount={upstreamModels.length}
            totalModelCount={modelOptions.length}
            enabledModelCount={enabledModelOptions.length}
            hasEndpointReady={hasEndpointReady}
            hasSecretReady={hasSecretReady}
            hasModelReady={hasModelReady}
            usesLocalCLI={usesLocalCLI}
            builtinAI={builtinAI}
            testing={testing}
            duplicateCLI={duplicateCLI}
            testStatus={testStatus}
            testResult={testResult}
            onTestProvider={() => onTestProvider()}
            copy={copy}
          />
        </div>
      </div>

      <footer className="gonavi-ai-provider-footer gonavi-ai-editor-footer">
        <div className="gonavi-ai-provider-actions">
          <span className={`gonavi-ai-editor-draft-state${dirty ? ' is-dirty' : ''}`}>
            <span className="gonavi-ai-editor-draft-dot" aria-hidden="true" />
            <span>
              {copy(dirty ? 'ai_settings.provider.editor.draft_unsaved' : 'ai_settings.provider.saved')}
            </span>
          </span>
          <div className="gonavi-ai-provider-save-actions">
            <Button size="middle" onClick={onCancelEdit} disabled={loading}>
              {copy('common.cancel')}
            </Button>
            {canSaveAsCopy ? (
              <Dropdown.Button
                size="middle"
                type="primary"
                onClick={onSaveProvider}
                icon={<DownOutlined />}
                loading={loading && saveMode === 'save'}
                disabled={duplicateCLI || (loading && saveMode === 'copy')}
                placement="topRight"
                trigger={['click']}
                arrow
                overlayClassName="gonavi-ai-provider-save-as-menu"
                getPopupContainer={() => document.body}
                menu={{
                  items: [
                    {
                      key: 'save-as',
                      label: (
                        <span className="gonavi-ai-provider-save-as-item">
                          <strong>{copy('ai_settings.provider.save_as')}</strong>
                          <small>{copy('ai_settings.provider.copy_hint')}</small>
                        </span>
                      ),
                    },
                  ],
                  onClick: () => onSaveProviderAsCopy?.(),
                }}
              >
                {saveActionLabel}
              </Dropdown.Button>
            ) : (
              <Button
                size="middle"
                type="primary"
                onClick={onSaveProvider}
                loading={loading && saveMode === 'save'}
                disabled={duplicateCLI || (loading && saveMode === 'copy')}
              >
                {saveActionLabel}
              </Button>
            )}
          </div>
        </div>
      </footer>
    </Form>
  );
};

export default AIProviderEditorWorkbench;
