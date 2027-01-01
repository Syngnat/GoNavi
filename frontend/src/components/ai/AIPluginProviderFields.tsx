import { useRef } from 'react';
import { Button, Form, Input } from 'antd';
import type { PluginAIModel } from '../../plugins/aiProvider/types';
import { normalizePluginAPIFormat, type PluginProviderAPIFormat } from '../../plugins/aiProvider/configValidation';
import { GonaviSlidingActivePill } from '../../ui-kit/primitives/SlidingActivePill';
import type { AccountKeyItem } from './aiPluginProviderAccountApi';
import AIPluginProviderKeyPicker from './AIPluginProviderKeyPicker';
import { modelCatalogWindowFor, type ModelCatalogEntry } from '../../utils/modelsDevCatalog';

type CopyText = (key: string, params?: Record<string, string | number>) => string;

interface PluginAPIFormatSwitchProps {
  value?: string;
  onChange?: (next: PluginProviderAPIFormat) => void;
  t: CopyText;
}

const PLUGIN_API_FORMAT_OPTIONS: ReadonlyArray<{ value: PluginProviderAPIFormat; labelKey: string }> = [
  { value: 'openai', labelKey: 'ai_settings.endpoint.openai.label' },
  { value: 'openai-responses', labelKey: 'ai_settings.endpoint.openai-responses.label' },
  { value: 'anthropic', labelKey: 'ai_settings.endpoint.anthropic.label' },
  { value: 'gemini', labelKey: 'ai_settings.endpoint.gemini.label' },
];

export const pluginAPIFormatLabelKey = (format?: string): string =>
  `ai_settings.endpoint.${normalizePluginAPIFormat(format)}.label`;

const pluginAPIFormatHintKey = (format?: string): string =>
  `ai_settings.endpoint.${normalizePluginAPIFormat(format)}.hint`;

function PluginAPIFormatSwitch({ value, onChange, t }: PluginAPIFormatSwitchProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const activeFormat = normalizePluginAPIFormat(value);

  return (
    <div
      ref={trackRef}
      className="gn-plugin-api-format-switch"
      role="radiogroup"
      aria-label={t('ai_settings.form.api_format')}
      data-testid="plugin-provider-api-format-switch"
    >
      <GonaviSlidingActivePill
        containerRef={trackRef}
        activeSelector=".gn-plugin-format-btn.is-active"
        deps={[activeFormat]}
        className="gn-plugin-api-format-pill"
      />
      {PLUGIN_API_FORMAT_OPTIONS.map((option) => {
        const active = activeFormat === option.value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            data-api-format={option.value}
            className={`gn-plugin-format-btn${active ? ' is-active' : ''}`}
            onClick={() => {
              if (!active) onChange?.(option.value);
            }}
          >
            {t(option.labelKey)}
          </button>
        );
      })}
    </div>
  );
}

interface AIPluginProviderFieldsProps {
  t: CopyText;
  model?: PluginAIModel;
  apiFormat?: string;
  hasSavedKey: boolean;
  savedKeyHint: string;
  replacingKey: boolean;
  onReplaceKey: () => void;
  onPickedKey?: () => void;
  keyChoices?: AccountKeyItem[];
  // Optional models.dev public catalog index for window sizing.
  catalog?: Map<string, ModelCatalogEntry>;
}

export default function AIPluginProviderFields({
  t, model, apiFormat, hasSavedKey, savedKeyHint, replacingKey, onReplaceKey, onPickedKey, keyChoices, catalog,
}: AIPluginProviderFieldsProps) {
  const showSavedKey = hasSavedKey && !replacingKey;
  const choices = (keyChoices ?? []).filter((item) => item.key);
  const contextWindow = model ? modelCatalogWindowFor(catalog, model.id) || model.contextWindow : 0;
  const activeFormat = normalizePluginAPIFormat(apiFormat);
  return (
    <div className="gn-field-grid">
      <div className="gn-field is-wide">
        <Form.Item name="name" label={t('plugin.ai_provider.name')}>
          <Input maxLength={256} />
        </Form.Item>
      </div>

      <div className="gn-field is-wide">
        <Form.Item
          name="apiFormat"
          label={t('ai_settings.form.api_format')}
          extra={t(pluginAPIFormatHintKey(activeFormat))}
        >
          <PluginAPIFormatSwitch t={t} />
        </Form.Item>
      </div>

      <div className="gn-field">
        <Form.Item name="baseUrl" label={t('plugin.ai_provider.base_url_short')} extra={t('plugin.ai_provider.base_url_hint')}>
          <Input autoComplete="off" maxLength={4096} />
        </Form.Item>
      </div>

      <div className="gn-field">
        <Form.Item name="apiKey" label={t('plugin.ai_provider.api_key')}>
          {showSavedKey ? (
            <div className="gn-key-saved">
              <span className="gn-key-saved-dot" aria-hidden="true" />
              <span className="gn-key-saved-text">{t('plugin.ai_provider.api_key_saved', { hint: savedKeyHint ? ' ····' + savedKeyHint : '' })}</span>
              <Button type="link" size="small" className="gn-key-replace" onClick={onReplaceKey}>
                {t('plugin.ai_provider.api_key_replace')}
              </Button>
            </div>
          ) : (
            <AIPluginProviderKeyPicker
              choices={choices}
              autoOpen={replacingKey}
              onPicked={() => onPickedKey?.()}
            />
          )}
        </Form.Item>
      </div>

      {model && (
        <p className="gn-field-note is-wide">
          {t('plugin.ai_provider.model_limits', { context: contextWindow, output: model.maxOutputTokens })}
        </p>
      )}
    </div>
  );
}
