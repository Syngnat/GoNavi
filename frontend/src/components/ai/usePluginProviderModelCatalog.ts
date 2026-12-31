import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react';
import type { AIProviderConfig } from '../../types';
import type { AIModelContextProfile } from '../../utils/aiChatRuntime';
import type { CLIModelCatalog } from '../../utils/aiProviderManagement';
import { isPluginAIProviderNamespace } from '../../plugins/aiProvider/identity';
import { usePluginAIProviderCatalog } from '../../plugins/aiProvider/useCatalog';
import { subscribePluginAIInvalidation } from '../../plugins/aiProvider/invalidation';
export interface PluginModelProjectionInput {
  providers: AIProviderConfig[]; activeProvider: AIProviderConfig | null;
  setProviderModels: Dispatch<SetStateAction<Record<string, string[]>>>; setProviderCatalogs: Dispatch<SetStateAction<Record<string, CLIModelCatalog>>>;
  setDynamicModels: Dispatch<SetStateAction<string[]>>; setModelContextProfile: Dispatch<SetStateAction<AIModelContextProfile | null>>;
}
export const UNKNOWN_PLUGIN_CONTEXT = { defaultWindow: 0, options: [], unavailable: true };
const MAX_PLUGIN_CONTEXT_WINDOW = 8_000_000;
const MIN_PLUGIN_CONTEXT_WINDOW = 1024;
const DEFAULT_PLUGIN_CUSTOM_CONTEXT_WINDOW = 128_000;

function normalizeModelIds(ids?: readonly string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of ids ?? []) {
    const id = typeof raw === 'string' ? raw.trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    normalized.push(id);
  }
  return normalized;
}

// When the user has explicitly scanned or chosen models for a plugin provider,
// project only that chosen list instead of re-injecting the plugin manifest's
// static fallback models into the chat model picker.
function resolvePluginProviderModels(declaredIds: readonly string[], customModels?: readonly string[]): string[] {
  const chosen = normalizeModelIds(customModels);
  if (chosen.length > 0) return chosen;
  return normalizeModelIds(declaredIds);
}

function resolvePluginContextProfile(
  provider: AIProviderConfig,
  source: ReturnType<ReturnType<typeof usePluginAIProviderCatalog>['find']>,
): AIModelContextProfile {
  if (!source?.available) return UNKNOWN_PLUGIN_CONTEXT;
  const rawWindow = provider.contextWindow;
  let override = 0;
  if (rawWindow !== undefined && rawWindow !== 0) {
    if (
      typeof rawWindow !== 'number'
      || !Number.isInteger(rawWindow)
      || rawWindow < MIN_PLUGIN_CONTEXT_WINDOW
      || rawWindow > MAX_PLUGIN_CONTEXT_WINDOW
    ) {
      return UNKNOWN_PLUGIN_CONTEXT;
    }
    override = rawWindow;
  }
  const modelId = typeof provider.model === 'string' ? provider.model.trim() : '';
  if (!modelId) return UNKNOWN_PLUGIN_CONTEXT;
  const declared = source.models.find((entry) => entry.id === modelId);
  if (declared) {
    const options = override > 0 && override !== declared.contextWindow
      ? [declared.contextWindow, override].sort((a, b) => a - b)
      : [declared.contextWindow];
    return { defaultWindow: declared.contextWindow, options };
  }
  const hasEndpoint = Boolean((provider.baseUrl || source.defaultBaseUrl || '').trim());
  const customModels = Array.isArray(provider.customModels) ? provider.customModels : [];
  const hasCustomModel = customModels.some((entry) => typeof entry === 'string' && entry.trim() === modelId);
  if (hasCustomModel && hasEndpoint) {
    const fallback = (source.models[0]?.contextWindow ?? 0) >= MIN_PLUGIN_CONTEXT_WINDOW
      ? source.models[0].contextWindow
      : DEFAULT_PLUGIN_CUSTOM_CONTEXT_WINDOW;
    const resolvedWindow = override > 0 ? override : fallback;
    return { defaultWindow: resolvedWindow, options: [resolvedWindow] };
  }
  return UNKNOWN_PLUGIN_CONTEXT;
}

export function usePluginProviderModelCatalog(input: PluginModelProjectionInput) {
  const catalog = usePluginAIProviderCatalog(input.providers.some((provider) => isPluginAIProviderNamespace(provider.type)));
  const latest = useRef(input); latest.current = input;
  useEffect(() => {
    const { providers, activeProvider, setProviderModels, setDynamicModels, setModelContextProfile } = latest.current;
    const pluginProviders = providers.filter((provider) => isPluginAIProviderNamespace(provider.type));
    if (pluginProviders.length) setProviderModels((current) => {
      const next = { ...current };
      for (const provider of pluginProviders) {
        const source = catalog.find(provider.type);
        next[provider.id] = source?.available
          ? resolvePluginProviderModels(source.models.map((model) => model.id), provider.customModels)
          : [];
      }
      return next;
    });
    if (activeProvider && isPluginAIProviderNamespace(activeProvider.type)) {
      const source = catalog.find(activeProvider.type);
      setDynamicModels(
        source?.available
          ? resolvePluginProviderModels(source.models.map((entry) => entry.id), activeProvider.customModels)
          : [],
      );
      setModelContextProfile(resolvePluginContextProfile(activeProvider, source));
    }
  }, [catalog.items, catalog.revision, input.providers, input.activeProvider]);
  useEffect(() => subscribePluginAIInvalidation(() => {
    latest.current.setProviderModels((current) => { const next = { ...current }; for (const provider of latest.current.providers) if (isPluginAIProviderNamespace(provider.type)) delete next[provider.id]; return next; });
    if (isPluginAIProviderNamespace(latest.current.activeProvider?.type)) { latest.current.setDynamicModels([]); latest.current.setModelContextProfile(UNKNOWN_PLUGIN_CONTEXT); }
  }), []);
  return catalog;
}
