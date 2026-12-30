import { useMemo } from 'react';
import { applyModelCatalogLabels, type ModelCatalogEntry } from '../../../utils/modelsDevCatalog';
import { useModelsDevCatalog } from '../../ai/useModelsDevCatalog';

export interface ProviderModelCatalogResult {
  options: Array<{ value: string; label: string }>;
  index: Map<string, ModelCatalogEntry>;
  available: boolean;
}

// Enriches built-in provider model candidates with models.dev display names and context tiers.
// Keeps the raw model ID as `value` while exposing the catalog index for live editor diagnostics.
export function useProviderModelCatalog(
  options: Array<{ value: string; label: string }>,
  extraIds: readonly string[] = [],
): ProviderModelCatalogResult {
  const ids = useMemo(() => {
    const merged = options.map((option) => option.value);
    for (const id of extraIds) {
      if (id && !merged.includes(id)) merged.push(id);
    }
    return merged;
  }, [options, extraIds]);
  const catalog = useModelsDevCatalog(ids);
  const labeled = useMemo(() => applyModelCatalogLabels(options, catalog.index), [options, catalog.index]);
  return useMemo(() => ({
    options: labeled,
    index: catalog.index,
    available: catalog.available,
  }), [labeled, catalog.index, catalog.available]);
}

export function useProviderModelCatalogLabels(options: Array<{ value: string; label: string }>) {
  return useProviderModelCatalog(options).options;
}
