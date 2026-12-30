import React from 'react';
import { Form } from 'antd';
import { RobotOutlined } from '@ant-design/icons';

import { type AIModelContextProfile } from '../../utils/aiChatRuntime';
import { modelCatalogEntryFor, type ModelCatalogEntry } from '../../utils/modelsDevCatalog';
import AIProviderModelBubblePicker, { type ModelBubbleTestState } from './AIProviderModelBubblePicker';
import AIProviderContextTierSwitch from './AIProviderContextTierSwitch';
import AIProviderCompletionModelBubbles from './AIProviderCompletionModelBubbles';
import SqlAiCompletionToggle from './SqlAiCompletionToggle';

export interface AIProviderEditorModelsCardProps {
  editorScope: string;
  usesLocalCLI: boolean;
  codeBuddyUsesOptionalSecret: boolean;
  watchedModel: string;
  watchedInlineCompletionModel: string;
  watchedDisabledModels: string[];
  watchedCustomModels: string[];
  watchedRemovedModels: string[];
  modelOptions: Array<{ value: string; label: string }>;
  enabledModelOptions: Array<{ value: string; label: string }>;
  upstreamModels: string[];
  modelsDevIndex: Map<string, ModelCatalogEntry>;
  modelsDevAvailable: boolean;
  modelSourceKey: string;
  modelsLoading: boolean;
  upstreamModelsLoading: boolean;
  testing: boolean;
  supportsUpstreamModelSync: boolean;
  supportsCLIModelSync: boolean;
  catalogNotice: { tone: 'success' | 'error'; text: string } | null;
  modelTestStates: Readonly<Record<string, ModelBubbleTestState>>;
  modelManagementRequest: { scope: string; request: number };
  onOpenModelManagement: () => void;
  onSyncUpstreamModels: () => void;
  onRefreshCLIModels: () => void;
  onTestModel: (modelId?: string) => void;
  onSetCompletionModel: (modelId: string) => void;
  onCopyModelId?: (modelId: string) => void;
  onPatchModels: (patch: Record<string, string[]>) => void;
  activeContextProfile: AIModelContextProfile | null;
  contextWindowOptions: number[];
  contextWindowSelectable: boolean;
  requiredModelRule: { validator: (_: unknown, value: string) => Promise<void> };
  fieldLabel: (key: string) => React.ReactNode;
  copy: (key: string, params?: Record<string, string | number>) => string;
}

const AIProviderEditorModelsCard: React.FC<AIProviderEditorModelsCardProps> = ({
  editorScope,
  usesLocalCLI,
  codeBuddyUsesOptionalSecret,
  watchedModel,
  watchedInlineCompletionModel,
  watchedDisabledModels,
  watchedCustomModels,
  watchedRemovedModels,
  modelOptions,
  enabledModelOptions,
  upstreamModels,
  modelsDevIndex,
  modelsDevAvailable: _modelsDevAvailable,
  modelSourceKey: _modelSourceKey,
  modelsLoading,
  upstreamModelsLoading,
  testing,
  supportsUpstreamModelSync,
  supportsCLIModelSync,
  catalogNotice,
  modelTestStates,
  modelManagementRequest,
  onOpenModelManagement,
  onSyncUpstreamModels,
  onRefreshCLIModels,
  onTestModel,
  onSetCompletionModel,
  onCopyModelId,
  onPatchModels,
  activeContextProfile,
  contextWindowOptions,
  contextWindowSelectable,
  requiredModelRule,
  fieldLabel,
  copy,
}) => {
  const upstreamSet = new Set(upstreamModels);
  const hasUpstreamModels = !usesLocalCLI && upstreamModels.length > 0;
  const upstreamMatchedCount = hasUpstreamModels
    ? upstreamModels.reduce((count, modelId) => (modelCatalogEntryFor(modelsDevIndex, modelId) ? count + 1 : count), 0)
    : 0;
  const sourceCaption = hasUpstreamModels
    ? (_modelsDevAvailable
      ? copy('ai_settings.provider.editor.source_upstream_matched', {
        count: upstreamModels.length,
        matched: upstreamMatchedCount,
      })
      : copy('ai_settings.provider.editor.source_upstream', { count: upstreamModels.length }))
    : copy(_modelSourceKey);
  const canRefreshModels = supportsUpstreamModelSync || supportsCLIModelSync;
  const refreshLabel = supportsCLIModelSync
    ? copy('ai_settings.models.sync_cli')
    : copy(
      hasUpstreamModels
        ? 'ai_settings.provider.editor.models_refetch_btn'
        : 'ai_settings.provider.editor.models_fetch_btn',
    );
  const refreshTooltip = supportsCLIModelSync
    ? undefined
    : copy('ai_settings.provider.editor.models_fetch_hint');
  const handleRefreshModels = () => {
    if (supportsUpstreamModelSync) onSyncUpstreamModels();
    else if (supportsCLIModelSync) onRefreshCLIModels();
  };

  const modelFieldExtra = catalogNotice ? (
    <div role="status" className={`gonavi-ai-provider-cli-catalog-status is-${catalogNotice.tone}`}>
      {catalogNotice.text}
    </div>
  ) : undefined;

  return (
    <section
      className="gonavi-ai-editor-card"
      style={{ '--gn-stagger-index': 1 } as React.CSSProperties}
    >
      <div className="gonavi-ai-editor-card-head">
        <div className="gonavi-ai-editor-card-title-group">
          <span className="gonavi-ai-editor-card-icon" aria-hidden="true">
            <RobotOutlined />
          </span>
          <h3 className="gonavi-ai-editor-card-title">
            {copy('ai_settings.provider.editor.section_models')}
          </h3>
        </div>
        <div className="gonavi-ai-editor-card-actions">
          <button
            type="button"
            className="gonavi-ai-provider-model-count"
            aria-haspopup="dialog"
            aria-label={copy('ai_settings.models.manage')}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onOpenModelManagement();
            }}
          >
            {copy('ai_settings.models.enabled_count', {
              enabled: enabledModelOptions.length,
              total: modelOptions.length,
            })}
          </button>
        </div>
      </div>

      <Form.Item
        label={fieldLabel('ai_settings.form.default_model')}
        name="model"
        rules={[requiredModelRule]}
        extra={modelFieldExtra}
      >
        <AIProviderModelBubblePicker
          key={`${editorScope}:default`}
          options={modelOptions}
          catalog={modelsDevIndex}
          upstreamModelIds={upstreamSet}
          strictOptions={hasUpstreamModels}
          loading={modelsLoading || upstreamModelsLoading}
          refreshing={supportsUpstreamModelSync ? upstreamModelsLoading : modelsLoading}
          testing={testing}
          canRefresh={canRefreshModels}
          refreshLabel={refreshLabel}
          refreshTooltip={refreshTooltip}
          sourceCaption={sourceCaption}
          fallbackLabel={copy('ai_settings.form.default_model_placeholder.local_cli')}
          modelTestStates={modelTestStates}
          managementRequest={
            modelManagementRequest.scope === editorScope ? modelManagementRequest.request : 0
          }
          onRefreshModels={handleRefreshModels}
          onTestModel={onTestModel}
          onCopyModelId={onCopyModelId}
          management={{
            disabledModels: watchedDisabledModels,
            defaultModel: watchedModel || '',
            completionModel: watchedInlineCompletionModel || '',
            allowDefaultFallback: Boolean(usesLocalCLI || codeBuddyUsesOptionalSecret),
            onToggle: (model, enabled) =>
              onPatchModels({
                disabledModels: enabled
                  ? watchedDisabledModels.filter((item: string) => item !== model)
                  : [...new Set([...watchedDisabledModels, model])],
              }),
            onBatchSetDisabled: (nextDisabled) =>
              onPatchModels({ disabledModels: nextDisabled }),
            onSetCompletionModel,
            onAdd: (model) =>
              onPatchModels({
                customModels: [...new Set([...watchedCustomModels, model])],
                removedModels: watchedRemovedModels.filter((item: string) => item !== model),
              }),
            onRemove: (model) =>
              onPatchModels({
                removedModels: [...new Set([...watchedRemovedModels, model])],
                customModels: watchedCustomModels.filter((item: string) => item !== model),
                disabledModels: watchedDisabledModels.filter((item: string) => item !== model),
              }),
          }}
          copy={copy}
        />
      </Form.Item>

      {contextWindowSelectable && (
        <Form.Item
          label={fieldLabel('ai_settings.form.context_window')}
          extra={
            <span className="gonavi-ai-provider-field-hint">
              {copy('ai_settings.form.context_window_hint')}
            </span>
          }
          name="contextWindow"
        >
          <AIProviderContextTierSwitch
            ariaLabel={copy('ai_settings.form.context_window')}
            defaultTagLabel={copy('ai_settings.provider.default')}
            options={contextWindowOptions}
            defaultWindow={activeContextProfile?.defaultWindow}
          />
        </Form.Item>
      )}

      <Form.Item
        name="inlineCompletionModel"
        rules={[requiredModelRule]}
        label={fieldLabel('ai_settings.form.inline_completion_model')}
      >
        <AIProviderCompletionModelBubbles
          key={`${editorScope}:completion`}
          options={modelOptions}
          disabledModels={watchedDisabledModels}
          catalog={modelsDevIndex}
          followChatLabel={copy('ai_settings.form.inline_completion_model_placeholder')}
          copy={copy}
        />
      </Form.Item>

      <SqlAiCompletionToggle />
    </section>
  );
};

export default AIProviderEditorModelsCard;
