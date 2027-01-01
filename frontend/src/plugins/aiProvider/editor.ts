import type { AIProviderConfig } from '../../types';
import type { ProviderEditorSession } from '../../utils/aiProviderEditorState';
import { rowsFromRecord } from '../../utils/aiProviderKeyValue';
import { normalizeProviderModels } from '../../utils/aiProviderManagement';
import { PluginAPIError } from '../apiResult';
import { clearedPluginProviderSettings, hasForeignPluginProviderSettings, pluginProviderHeaders, validatePluginProviderConfig } from './configValidation';
import type { PluginAIProviderView } from './types';

export function pluginProviderEditorSession(provider: AIProviderConfig, source?: PluginAIProviderView): ProviderEditorSession {
  // The shipped gateway is a real default, not a placeholder: an empty field would silently
  // depend on the plugin's own fallback, so prefill it and let the user overwrite it.
  const baseUrl = provider.baseUrl || source?.defaultBaseUrl || '';
  const customModels = normalizeProviderModels(provider.customModels);
  const contextWindow = typeof provider.contextWindow === 'number' && Number.isFinite(provider.contextWindow)
    ? provider.contextWindow
    : 0;
  return { editingProvider: { ...provider, baseUrl, customModels, contextWindow, presetKey: provider.type },
    formValues: { ...provider, baseUrl, customModels, contextWindow, presetKey: provider.type,
      apiFormat: provider.apiFormat ?? '', headerRows: rowsFromRecord(provider.headers), cliEnvRows: rowsFromRecord(provider.cliEnv) }, isEditing: true, testStatus: 'idle' };
}
export function newPluginProviderSession(provider: PluginAIProviderView): ProviderEditorSession {
  return pluginProviderEditorSession({ id: '', type: provider.type, name: provider.name, apiKey: '', baseUrl: provider.defaultBaseUrl || '', model: provider.models[0].id,
    ...clearedPluginProviderSettings, authMode: 'api-key', maxTokens: 0, temperature: 0.7, customModels: [], contextWindow: 0 });
}
export function buildPluginProviderPayload(values: Record<string, unknown>, editing: AIProviderConfig | null, purpose: 'save' | 'test', source?: PluginAIProviderView): AIProviderConfig {
  const raw: Record<string, unknown> = { ...editing, ...values };
  if (['type', 'name', 'apiKey', 'baseUrl', 'model', 'inlineCompletionModel'].some((key) => raw[key] !== undefined && typeof raw[key] !== 'string')) throw new PluginAPIError('plugin.ai_provider.error.config');
  // Fields the plugin surface never renders are rejected rather than silently
  // discarded; the editor retries once after clearing them.
  if (hasForeignPluginProviderSettings(raw, source?.supportsImages === true)) throw new PluginAPIError('plugin.ai_provider.error.unsupported_settings');
  const text = (key: string, fallback = '') => typeof raw[key] === 'string' ? raw[key] as string : fallback;
  const type = text('type');
  if (editing?.id && editing.type !== type) throw new PluginAPIError('plugin.ai_provider.error.identity');
  const apiKey = text('apiKey');
  const rawFormat = text('apiFormat');
  const apiFormat = rawFormat === 'openai'
    || rawFormat === 'openai-responses'
    || rawFormat === 'anthropic'
    || rawFormat === 'gemini'
    ? rawFormat
    : '';
  const headers = pluginProviderHeaders(values.headerRows, raw.headers as Record<string, string> | undefined);
  const sendHeaders = Object.keys(headers).length > 0 || !editing?.id || raw.pluginUnsupportedCleared === true || Object.keys(editing.headers ?? {}).length > 0;
  const customModels = normalizeProviderModels(raw.customModels);
  const rawModel = text('model');
  const resolvedModel = customModels.length > 0 && !customModels.includes(rawModel)
    ? customModels[0]
    : rawModel;
  const result: AIProviderConfig = { id: editing?.id || text('id'), type, name: text('name'), apiKey,
    hasSecret: apiKey !== '' || Boolean(editing?.hasSecret || editing?.secretRef || editing?.apiKey), secretRef: editing?.secretRef,
    baseUrl: text('baseUrl'), apiFormat, cliPath: '', cliEnv: raw.pluginUnsupportedCleared === true ? {} : undefined,
    effort: '', thinkingIntensity: '', headerTimeoutSeconds: 0, model: resolvedModel, inlineCompletionModel: text('inlineCompletionModel'), authMode: 'api-key',
    headers: sendHeaders ? headers : undefined, supportsImages: source?.supportsImages ?? false, models: [], maxTokens: 0,
    temperature: raw.temperature === undefined ? 0.7 : Number(raw.temperature), contextWindow: raw.contextWindow === undefined ? 0 : Number(raw.contextWindow),
    customModels };
  validatePluginProviderConfig(result);
  if (purpose === 'test') {
    const model = source?.models.find((item) => item.id === result.model);
    const isSelectedCustomModel = customModels.includes(result.model)
      && Boolean(result.baseUrl || source?.defaultBaseUrl);
    if (!source?.available || source.type !== type || (!model && !isSelectedCustomModel)) {
      throw new PluginAPIError('plugin.ai_provider.error.unavailable');
    }
    // Declared window is a default, not a cap: gateway aliases in models.dev may
    // exceed the manifest default, bounded by validatePluginProviderConfig.
  }
  return result;
}
