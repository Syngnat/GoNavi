import { useEffect, useMemo, useRef, useState } from 'react';
import { seedModelsDevCatalogEntries } from './useModelsDevCatalog';

export type ModelsDevPresetSource =
  | 'models-dev-provider'
  | 'models-dev-host'
  | 'models-dev-flagship'
  | 'none';

export interface ModelsDevProviderModel {
  id: string;
  name: string;
  family?: string;
  providerId?: string;
  contextWindow: number;
  releaseDate?: string;
  toolCall?: boolean;
  reasoning?: boolean;
  vision?: boolean;
  multimodal?: boolean;
  recommended?: boolean;
}

export interface ModelsDevProviderPresetResponse {
  available: boolean;
  stale: boolean;
  source: ModelsDevPresetSource;
  providerId: string;
  providerName: string;
  defaultModel: string;
  models: ModelsDevProviderModel[];
}

export interface ModelsDevProviderPresetState {
  available: boolean;
  loading: boolean;
  source: ModelsDevPresetSource;
  providerId: string;
  providerName: string;
  defaultModel: string;
  models: ModelsDevProviderModel[];
  byId: Map<string, ModelsDevProviderModel>;
}

type ProviderCatalogLoader = (
  presetKey: string,
  connectionMode: string,
  baseUrl: string,
) => Promise<ModelsDevProviderPresetResponse>;

const EMPTY_RESPONSE: ModelsDevProviderPresetResponse = {
  available: false,
  stale: false,
  source: 'none',
  providerId: '',
  providerName: '',
  defaultModel: '',
  models: [],
};

const VALID_SOURCES = new Set<ModelsDevPresetSource>([
  'models-dev-provider',
  'models-dev-host',
  'models-dev-flagship',
  'none',
]);

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

export function decodeProviderPresetResponse(raw: unknown): ModelsDevProviderPresetResponse {
  const rec = asRecord(raw);
  if (!rec) return EMPTY_RESPONSE;
  const rawSource = typeof rec.source === 'string' ? (rec.source as ModelsDevPresetSource) : 'none';
  const source: ModelsDevPresetSource = VALID_SOURCES.has(rawSource) ? rawSource : 'none';
  const models: ModelsDevProviderModel[] = [];
  if (Array.isArray(rec.models)) {
    for (const item of rec.models) {
      const m = asRecord(item);
      const id = typeof m?.id === 'string' ? m.id.trim() : '';
      if (!id) continue;
      const ctx = typeof m?.contextWindow === 'number' && Number.isFinite(m.contextWindow) && m.contextWindow > 0
        ? m.contextWindow
        : 0;
      models.push({
        id,
        name: typeof m?.name === 'string' && m.name.trim() ? m.name.trim() : id,
        family: typeof m?.family === 'string' ? m.family.trim() : undefined,
        providerId: typeof m?.providerId === 'string' ? m.providerId.trim() : undefined,
        contextWindow: ctx,
        releaseDate: typeof m?.releaseDate === 'string' ? m.releaseDate.trim() : undefined,
        toolCall: m?.toolCall === true,
        reasoning: m?.reasoning === true,
        vision: m?.vision === true,
        multimodal: m?.multimodal === true || m?.vision === true,
        recommended: m?.recommended === true,
      });
    }
  }
  return {
    available: rec.available === true,
    stale: rec.stale === true,
    source,
    providerId: typeof rec.providerId === 'string' ? rec.providerId.trim() : '',
    providerName: typeof rec.providerName === 'string' ? rec.providerName.trim() : '',
    defaultModel: typeof rec.defaultModel === 'string' ? rec.defaultModel.trim() : '',
    models,
  };
}

const loadFromRuntimeBridge: ProviderCatalogLoader = async (presetKey, connectionMode, baseUrl) => {
  try {
    const service = typeof window === 'undefined'
      ? undefined
      : (window as unknown as {
        go?: {
          aiservice?: {
            Service?: {
              AIListProviderCatalogModels?: (p: string, m: string, u: string) => Promise<unknown>;
            };
          };
        };
      }).go?.aiservice?.Service;
    if (typeof service?.AIListProviderCatalogModels !== 'function') {
      return EMPTY_RESPONSE;
    }
    return decodeProviderPresetResponse(
      await service.AIListProviderCatalogModels(presetKey, connectionMode, baseUrl),
    );
  } catch {
    return EMPTY_RESPONSE;
  }
};

let loadProviderCatalog: ProviderCatalogLoader = loadFromRuntimeBridge;
const responseCache = new Map<string, ModelsDevProviderPresetResponse>();

export const setModelsDevProviderCatalogLoaderForTests = (loader?: ProviderCatalogLoader) => {
  loadProviderCatalog = loader ?? loadFromRuntimeBridge;
  responseCache.clear();
};

const normalizeCacheBase = (rawUrl: string): string => {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    return `${parsed.hostname.toLowerCase()}${parsed.pathname.replace(/\/+$/, '').toLowerCase()}`;
  } catch {
    return trimmed.toLowerCase();
  }
};

const buildState = (
  response: ModelsDevProviderPresetResponse,
  loading: boolean,
): ModelsDevProviderPresetState => {
  const byId = new Map<string, ModelsDevProviderModel>();
  for (const model of response.models) {
    const key = model.id.toLowerCase();
    if (!byId.has(key)) byId.set(key, model);
    const tail = key.split('/').pop();
    if (tail && tail !== key && !byId.has(tail)) byId.set(tail, model);
  }
  return {
    available: response.available,
    loading,
    source: response.source,
    providerId: response.providerId,
    providerName: response.providerName,
    defaultModel: response.defaultModel,
    models: response.models,
    byId,
  };
};

export interface UseModelsDevProviderPresetsInput {
  enabled: boolean;
  presetKey: string;
  connectionMode: string;
  baseUrl: string;
}

export function useModelsDevProviderPresets({
  enabled,
  presetKey,
  connectionMode,
  baseUrl,
}: UseModelsDevProviderPresetsInput): ModelsDevProviderPresetState {
  const normalizedUrl = normalizeCacheBase(baseUrl);
  const cacheKey = `${presetKey.trim().toLowerCase()}|${connectionMode.trim().toLowerCase()}|${normalizedUrl}`;
  const [result, setResult] = useState<{ key: string; response: ModelsDevProviderPresetResponse; loading: boolean }>(() => {
    const cached = enabled ? responseCache.get(cacheKey) : undefined;
    return { key: cacheKey, response: cached || EMPTY_RESPONSE, loading: false };
  });
  const requestSeq = useRef(0);

  useEffect(() => {
    if (!enabled) {
      setResult({ key: cacheKey, response: EMPTY_RESPONSE, loading: false });
      return undefined;
    }
    const cached = responseCache.get(cacheKey);
    if (cached) {
      setResult({ key: cacheKey, response: cached, loading: false });
      return undefined;
    }
    const seq = ++requestSeq.current;
    let cancelled = false;
    setResult((prev) => ({ key: cacheKey, response: prev.key === cacheKey ? prev.response : EMPTY_RESPONSE, loading: true }));
    void loadProviderCatalog(presetKey, connectionMode, baseUrl.trim()).then((response) => {
      if (cancelled || seq !== requestSeq.current) return;
      if (response.available) {
        if (!response.stale) {
          responseCache.set(cacheKey, response);
        }
        seedModelsDevCatalogEntries(
          response.models.map((item) => ({
            id: item.id,
            name: item.name,
            family: item.family,
            releaseDate: item.releaseDate,
            contextWindow: item.contextWindow,
            reasoning: item.reasoning,
            multimodal: item.multimodal || item.vision,
            toolCall: item.toolCall,
          })),
          true,
        );
      }
      setResult({ key: cacheKey, response, loading: false });
    });
    return () => { cancelled = true; };
  }, [enabled, cacheKey, presetKey, connectionMode, baseUrl]);

  return useMemo(
    () => buildState(result.key === cacheKey ? result.response : EMPTY_RESPONSE, result.key === cacheKey ? result.loading : false),
    [result, cacheKey],
  );
}
