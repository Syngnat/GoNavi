import React from 'react';
import { Form, Input, Select } from 'antd';
import { KeyOutlined } from '@ant-design/icons';
import type { FormInstance } from 'antd/es/form';

import type { AIProviderConfig } from '../../types';
import type { CLIModelCatalog } from '../../utils/aiProviderManagement';
import type { ProviderEndpointType } from '../../utils/aiProviderEndpoints';
import type { ProviderPresetEndpoint } from '../../utils/aiProviderPresets';
import { isProviderSecretRequirementSatisfied } from '../../utils/providerSecretDraft';
import { applyCursorCLIModelEffort } from '../../utils/cursorCLIModelEffort';
import { parseExtraBodyJson } from '../../utils/aiProviderExtraBody';
import type { ai } from '../../../wailsjs/go/models';
import type { AISettingsProviderPresetOption } from './AISettingsProvidersSection';
import AIProviderKeyValueRows from './AIProviderKeyValueRows';
import AIProviderExtraBodyEditor from './AIProviderExtraBodyEditor';
import AIProviderModeSegmented from './AIProviderModeSegmented';

export interface AIProviderEditorEndpointCardProps {
  editorScope: string;
  form: FormInstance;
  editingProvider: AIProviderConfig | null;
  presetKeyFromForm: string;
  presetFromForm?: AISettingsProviderPresetOption;
  usesLocalCLI: boolean;
  hasInlineAuthMode: boolean;
  selectedEndpointType: ProviderEndpointType;
  availableEndpoints: ProviderEndpointType[];
  endpointOptions: ProviderPresetEndpoint[];
  supportsAdvancedEndpoint: boolean;
  codeBuddyUsesOptionalSecret: boolean;
  loading: boolean;
  primaryPasswordVisible: boolean;
  onPrimaryPasswordVisibleChange: (visible: boolean) => void;
  watchedModel: string;
  cliCommand: string;
  cliPathIsManual: boolean;
  activeCLICapability?: ai.CLICapabilityView;
  activeEffortValues: string[];
  effortSelectable: boolean;
  cursorCLIEffort: boolean;
  modelCatalog: CLIModelCatalog | null;
  onValuesChange?: (changed: Record<string, unknown>) => void;
  onPresetChange: (presetKey: string, endpointType?: ProviderEndpointType) => void;
  onAuthModeChange: (authMode: NonNullable<AIProviderConfig['authMode']>) => void;
  fieldLabel: (key: string) => React.ReactNode;
  endpointLabel: (endpoint: ProviderEndpointType) => string;
  copy: (key: string, params?: Record<string, string | number>) => string;
}

const AIProviderEditorEndpointCard: React.FC<AIProviderEditorEndpointCardProps> = ({
  editorScope,
  form,
  editingProvider,
  presetKeyFromForm,
  presetFromForm,
  usesLocalCLI,
  hasInlineAuthMode,
  selectedEndpointType,
  availableEndpoints,
  endpointOptions,
  supportsAdvancedEndpoint,
  codeBuddyUsesOptionalSecret,
  loading,
  primaryPasswordVisible,
  onPrimaryPasswordVisibleChange,
  watchedModel,
  cliCommand,
  cliPathIsManual,
  activeCLICapability,
  activeEffortValues,
  effortSelectable,
  cursorCLIEffort,
  modelCatalog,
  onValuesChange,
  onPresetChange,
  onAuthModeChange,
  fieldLabel,
  endpointLabel,
  copy,
}) => (
  <section
    className="gonavi-ai-editor-card"
    style={{ '--gn-stagger-index': 0 } as React.CSSProperties}
  >
    <div className="gonavi-ai-editor-card-head">
      <div className="gonavi-ai-editor-card-title-group">
        <span className="gonavi-ai-editor-card-icon" aria-hidden="true">
          <KeyOutlined />
        </span>
        <h3 className="gonavi-ai-editor-card-title">
          {copy(usesLocalCLI
            ? 'ai_settings.provider.editor.section_cli'
            : 'ai_settings.provider.editor.section_endpoint')}
        </h3>
      </div>
      <span className="gonavi-ai-editor-card-subtitle">
        {copy(usesLocalCLI
          ? 'ai_settings.provider.editor.section_cli_hint'
          : 'ai_settings.provider.editor.section_endpoint_hint')}
      </span>
    </div>

    {usesLocalCLI ? (
      <>
        <div className="gonavi-ai-editor-row-wide-narrow">
          <Form.Item label={fieldLabel('ai_settings.form.display_name')} name="name">
            <Input placeholder={copy('ai_settings.form.provider_name_placeholder')} size="middle" />
          </Form.Item>
          <Form.Item label={fieldLabel('ai_settings.form.effort')} name="effort">
            {effortSelectable ? (
              <Select
                allowClear={Boolean(activeCLICapability?.supportsEffort)}
                size="middle"
                placeholder={copy('ai_settings.form.effort_placeholder_empty')}
                popupMatchSelectWidth={false}
                classNames={{ popup: { root: 'gonavi-ai-provider-form-popup' } }}
                options={activeEffortValues.map((value) => ({ label: value, value }))}
                onChange={(value) => {
                  if (!cursorCLIEffort) return;
                  const nextModel = applyCursorCLIModelEffort(
                    String(watchedModel || ''),
                    String(value || ''),
                    modelCatalog?.models,
                  );
                  if (nextModel && nextModel !== String(watchedModel || '').trim()) {
                    form.setFieldValue('model', nextModel);
                    onValuesChange?.({ model: nextModel });
                  }
                }}
              />
            ) : (
              <Input
                size="middle"
                disabled
                placeholder={copy(
                  activeCLICapability?.supportsEffort === false || cursorCLIEffort
                    ? 'ai_settings.form.effort_unsupported'
                    : 'ai_settings.form.effort_placeholder_empty',
                )}
              />
            )}
          </Form.Item>
        </div>

        <Form.Item
          className="gonavi-ai-provider-cli-path-field"
          name="cliPath"
          label={
            <span className="gonavi-ai-provider-cli-path-label">
              {fieldLabel('ai_settings.form.cli_path')}
              <span className={`gonavi-ai-provider-cli-path-mode ${cliPathIsManual ? 'is-manual' : 'is-auto'}`}>
                {copy(cliPathIsManual ? 'ai_settings.form.cli_path_manual' : 'ai_settings.form.cli_path_auto')}
              </span>
            </span>
          }
          extra={
            <span className="gonavi-ai-provider-cli-path-help">
              {copy(
                cliPathIsManual ? 'ai_settings.form.cli_path_hint_manual' : 'ai_settings.form.cli_path_hint',
                { command: cliCommand },
              )}
            </span>
          }
        >
          <Input
            size="middle"
            placeholder={copy('ai_settings.form.cli_path_placeholder', { command: cliCommand })}
          />
        </Form.Item>

        <div className="gonavi-ai-editor-headers-block">
          <Form.Item label={fieldLabel('ai_settings.form.cli_env')} name="cliEnvRows">
            <AIProviderKeyValueRows
              namePlaceholder={copy('ai_settings.form.custom_headers_name')}
              valuePlaceholder={copy('ai_settings.form.custom_headers_value')}
              addLabel={copy('ai_settings.form.cli_env_add')}
              removeLabel={copy('common.cancel')}
            />
          </Form.Item>
        </div>
      </>
    ) : (
      <>
        <div className="gonavi-ai-editor-row-2">
          <Form.Item label={fieldLabel('ai_settings.form.display_name')} name="name">
            <Input placeholder={copy('ai_settings.form.provider_name_placeholder')} size="middle" />
          </Form.Item>
          <Form.Item className="gonavi-ai-provider-field-format" label={fieldLabel('ai_settings.form.api_format')}>
            {availableEndpoints.length <= 1 ? (
              <Input
                className="gonavi-ai-provider-fixed-value"
                size="middle"
                readOnly
                tabIndex={-1}
                aria-label={copy('ai_settings.form.api_format')}
                value={endpointLabel(availableEndpoints[0] || selectedEndpointType)}
              />
            ) : (
              <Select
                className="gonavi-ai-provider-endpoint-select"
                aria-label={copy('ai_settings.form.api_format')}
                size="middle"
                popupMatchSelectWidth={false}
                classNames={{ popup: { root: 'gonavi-ai-provider-form-popup' } }}
                value={selectedEndpointType}
                disabled={loading}
                options={availableEndpoints.map((endpoint) => ({ value: endpoint, label: endpointLabel(endpoint) }))}
                onChange={(endpoint) => onPresetChange(presetKeyFromForm, endpoint)}
              />
            )}
          </Form.Item>
        </div>

        {hasInlineAuthMode && (
          <Form.Item
            className="gonavi-ai-editor-auth-inline"
            label={fieldLabel('ai_settings.form.auth_method')}
            name="authMode"
          >
            <AIProviderModeSegmented
              ariaLabel={copy('ai_settings.form.auth_method')}
              options={[
                { value: 'api-key', label: copy('ai_settings.form.auth_api_key') },
                { value: 'bearer', label: copy('ai_settings.form.auth_bearer') },
              ]}
              onChange={(mode) => onAuthModeChange(mode as NonNullable<AIProviderConfig['authMode']>)}
            />
          </Form.Item>
        )}

        <Form.Item
          className="gonavi-ai-provider-field-url"
          label={fieldLabel('ai_settings.form.api_endpoint')}
          name="baseUrl"
          rules={
            codeBuddyUsesOptionalSecret
              ? []
              : [{ required: true, message: copy('ai_settings.form.api_endpoint_required') }]
          }
        >
          {endpointOptions.length > 0 ? (
            <Select
              showSearch
              optionFilterProp="label"
              size="middle"
              popupMatchSelectWidth={false}
              classNames={{ popup: { root: 'gonavi-ai-provider-form-popup' } }}
              options={endpointOptions.map((endpoint) => ({ label: endpoint.baseUrl, value: endpoint.baseUrl }))}
              onChange={(baseUrl) => {
                const endpoint = endpointOptions.find((item) => item.baseUrl === baseUrl);
                if (endpoint) form.setFieldValue('type', endpoint.backendType);
              }}
            />
          ) : (
            <Input
              size="middle"
              readOnly={!supportsAdvancedEndpoint}
              placeholder={
                codeBuddyUsesOptionalSecret
                  ? copy('ai_settings.form.api_endpoint_placeholder.codebuddy')
                  : presetFromForm?.defaultBaseUrl || 'https://...'
              }
            />
          )}
        </Form.Item>

        <Form.Item
          className="gonavi-ai-provider-field-key"
          label={fieldLabel(
            codeBuddyUsesOptionalSecret
              ? 'ai_settings.form.api_key.codebuddy_optional'
              : 'ai_settings.form.api_key',
          )}
          name="apiKey"
          rules={[
            {
              validator: (_, value) =>
                isProviderSecretRequirementSatisfied({
                  apiKeyInput: value,
                  currentAuthMode: 'api-key',
                  editingProvider,
                  allowEmptySecret: codeBuddyUsesOptionalSecret,
                })
                  ? Promise.resolve()
                  : Promise.reject(new Error(copy('ai_settings.form.api_key_required'))),
            },
          ]}
        >
          <Input.Password
            size="middle"
            placeholder={copy(
              codeBuddyUsesOptionalSecret
                ? 'ai_settings.form.api_key_placeholder.codebuddy'
                : 'ai_settings.form.api_key_placeholder',
            )}
            visibilityToggle={{
              visible: primaryPasswordVisible,
              onVisibleChange: onPrimaryPasswordVisibleChange,
            }}
          />
        </Form.Item>

        <div className="gonavi-ai-editor-extra-block">
          <Form.Item
            label={fieldLabel('ai_settings.form.custom_headers')}
            name="headerRows"
            extra={copy('ai_settings.form.custom_headers_hint')}
          >
            <AIProviderKeyValueRows
              namePlaceholder={copy('ai_settings.form.custom_headers_name')}
              valuePlaceholder={copy('ai_settings.form.custom_headers_value')}
              addLabel={copy('ai_settings.form.custom_headers_add')}
              removeLabel={copy('common.cancel')}
            />
          </Form.Item>

          <Form.Item
            label={fieldLabel('ai_settings.form.custom_body')}
            name="extraBodyJson"
            extra={copy('ai_settings.form.custom_body_hint')}
            rules={[
              {
                validator: (_, rawValue: string) => {
                  const parsed = parseExtraBodyJson(rawValue);
                  if (parsed.ok) return Promise.resolve();
                  return Promise.reject(
                    new Error(
                      copy(
                        parsed.reason === 'not-object'
                          ? 'ai_settings.form.custom_body_error_object'
                          : 'ai_settings.form.custom_body_error_json',
                      ),
                    ),
                  );
                },
              },
            ]}
          >
            <AIProviderExtraBodyEditor
              key={`${editorScope}:extra-body`}
              ariaLabel={copy('ai_settings.form.custom_body')}
              addLabel={copy('ai_settings.form.custom_body_add')}
              formatLabel={copy('ai_settings.form.custom_body_format')}
              clearLabel={copy('ai_settings.form.custom_body_clear')}
              validLabel={copy('ai_settings.form.custom_body_valid')}
              placeholder={copy('ai_settings.form.custom_body_placeholder')}
            />
          </Form.Item>
        </div>
      </>
    )}
  </section>
);

export default AIProviderEditorEndpointCard;
