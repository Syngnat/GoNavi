import { useEffect, useMemo, useRef, useState } from 'react';
import { AIResolveModelCatalog } from '../../../wailsjs/go/aiservice/Service';
import {
  decodeModelCatalogResponse,
  indexModelCatalog,
  type ModelCatalogEntry,
  type ModelCatalogResponse,
} from '../../utils/modelsDevCatalog';

export interface ModelsDevCatalogState {
  // Model ID (including trailing segment alias) to catalog entry lookup index.
  index: Map<string, ModelCatalogEntry>;
  // Whether the catalog was successfully fetched; false falls back to raw model IDs.
  available: boolean;
}

type CatalogLoader = (models: string[]) => Promise<ModelCatalogResponse>;

// 进程内累积：同一个模型 ID 只问一次 Go，多个编辑器共用答案。
const entriesById = new Map<string, ModelCatalogEntry>();
let catalogAvailable = false;
let pending: Promise<void> | null = null;

const loadFromBinding: CatalogLoader = async (models) => {
  try {
    return decodeModelCatalogResponse(await AIResolveModelCatalog([...models]));
  } catch {
    // 绑定不可用（例如独立窗口尚未就绪）只是少一层命名增强，模型区照常可用。
    return { available: false, stale: false, entries: [], error: '' };
  }
};

let loadCatalog: CatalogLoader = loadFromBinding;

// Test injection seam; omitting the loader restores the default Wails binding.
export const setModelCatalogLoaderForTests = (loader?: CatalogLoader) => {
  loadCatalog = loader ?? loadFromBinding;
  entriesById.clear();
  catalogAvailable = false;
  pending = null;
};

// Seeds resolved entries from provider-level models.dev queries so label lookups
// do not trigger a redundant second RPC round-trip for the same models.
export const seedModelsDevCatalogEntries = (
  entries: readonly ModelCatalogEntry[],
  available = true,
) => {
  if (available) catalogAvailable = true;
  for (const entry of entries) {
    const id = entry.id.trim();
    if (!id) continue;
    const key = id.toLowerCase();
    const existing = entriesById.get(key);
    if (
      !existing
      || (!existing.name && entry.name)
      || (!existing.family && entry.family)
      || (!existing.releaseDate && entry.releaseDate)
      || entry.contextWindow > existing.contextWindow
      || (entry.reasoning && !existing.reasoning)
      || (entry.multimodal && !existing.multimodal)
      || (entry.toolCall && !existing.toolCall)
    ) {
      entriesById.set(key, {
        id,
        name: entry.name.trim() || existing?.name || '',
        family: entry.family?.trim() || existing?.family || undefined,
        releaseDate: entry.releaseDate?.trim() || existing?.releaseDate || undefined,
        contextWindow: Math.max(entry.contextWindow, existing?.contextWindow || 0),
        reasoning: Boolean(entry.reasoning || existing?.reasoning),
        multimodal: Boolean(entry.multimodal || existing?.multimodal),
        toolCall: Boolean(entry.toolCall || existing?.toolCall),
      });
    }
  }
};

const snapshot = (): ModelsDevCatalogState => ({
  index: indexModelCatalog([...entriesById.values()]),
  available: catalogAvailable,
});

const unknownIds = (models: readonly string[]): string[] => {
  const missing: string[] = [];
  for (const model of models) {
    const id = model.trim();
    if (!id) continue;
    const key = id.toLowerCase();
    if (entriesById.has(key) || missing.includes(id)) continue;
    missing.push(id);
  }
  return missing;
};

const MAX_CATALOG_BATCH_SIZE = 400;

// 一次只跑一批请求：多个编辑器同时挂载时共享同一次往返；
// 超出后端单批上限时自动分片，且仅在目录真正可用时才缓存未命中占位。
const requestEntries = async (models: readonly string[]): Promise<void> => {
  for (;;) {
    const missing = unknownIds(models);
    if (missing.length === 0) return;
    if (pending) {
      try {
        await pending;
      } catch {
        // Previous batch failed; re-evaluate remaining unknown IDs for this caller.
      }
      continue;
    }
    const batch = missing.slice(0, MAX_CATALOG_BATCH_SIZE);
    let batchFailed = false;
    pending = loadCatalog(batch).then((response) => {
      catalogAvailable = catalogAvailable || response.available;
      for (const entry of response.entries) {
        entriesById.set(entry.id.trim().toLowerCase(), entry);
      }
      // Only cache negative misses when the catalog was actually available;
      // transient unavailability must allow retries on subsequent renders.
      if (response.available) {
        for (const id of batch) {
          const key = id.toLowerCase();
          if (!entriesById.has(key)) entriesById.set(key, { id, name: '', contextWindow: 0 });
        }
      } else {
        batchFailed = true;
      }
    }).catch(() => {
      batchFailed = true;
    }).finally(() => {
      pending = null;
    });
    await pending;
    if (batchFailed) return;
  }
};

// Enriches model IDs with display names and context windows from the Go-backed models.dev catalog.
// Results accumulate per process so only previously unseen IDs trigger RPC calls.
export function useModelsDevCatalog(models: readonly string[]): ModelsDevCatalogState {
  const [state, setState] = useState<ModelsDevCatalogState>(snapshot);
  const ids = useMemo(() => models.filter((model) => typeof model === 'string' && model.trim() !== ''), [models]);
  const idsKey = ids.join('\u0000');
  const requestRef = useRef(0);
  useEffect(() => {
    const request = ++requestRef.current;
    void requestEntries(ids).then(() => {
      if (request !== requestRef.current) return;
      setState(snapshot());
    });
    // 只有 ID 集合变化才重新问：数组字面量每次渲染都是新引用。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey]);
  return state;
}
