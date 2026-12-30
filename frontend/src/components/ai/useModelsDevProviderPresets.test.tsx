import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  decodeProviderPresetResponse,
  setModelsDevProviderCatalogLoaderForTests,
  useModelsDevProviderPresets,
  type ModelsDevProviderPresetResponse,
  type ModelsDevProviderPresetState,
} from './useModelsDevProviderPresets';
import { setModelCatalogLoaderForTests, useModelsDevCatalog, type ModelsDevCatalogState } from './useModelsDevCatalog';

let renderer: ReactTestRenderer | null = null;
let latestPreset: ModelsDevProviderPresetState | null = null;
let latestCatalog: ModelsDevCatalogState | null = null;

const Probe = (props: { enabled: boolean; presetKey: string; connectionMode: string; baseUrl: string }) => {
  latestPreset = useModelsDevProviderPresets(props);
  latestCatalog = useModelsDevCatalog(latestPreset.models.map((item) => item.id));
  return null;
};

afterEach(() => {
  renderer?.unmount();
  renderer = null;
  latestPreset = null;
  latestCatalog = null;
  setModelsDevProviderCatalogLoaderForTests();
  setModelCatalogLoaderForTests();
});

describe('useModelsDevProviderPresets', () => {
  const providerLoader = vi.fn();
  const resolveLoader = vi.fn();

  beforeEach(() => {
    providerLoader.mockReset();
    resolveLoader.mockReset();
    setModelsDevProviderCatalogLoaderForTests(providerLoader);
    setModelCatalogLoaderForTests(resolveLoader);
  });

  it('decodes malformed payloads safely', () => {
    expect(decodeProviderPresetResponse(null).available).toBe(false);
    expect(decodeProviderPresetResponse({ available: true, source: 'invalid', models: ['bad', { id: 'gpt-6.3-astra', contextWindow: 1_050_000 }] })).toEqual({
      available: true,
      stale: false,
      source: 'none',
      providerId: '',
      providerName: '',
      defaultModel: '',
      models: [{
        id: 'gpt-6.3-astra',
        name: 'gpt-6.3-astra',
        family: undefined,
        providerId: undefined,
        contextWindow: 1_050_000,
        releaseDate: undefined,
        toolCall: false,
        reasoning: false,
        vision: false,
        multimodal: false,
        recommended: false,
      }],
    });
    expect(decodeProviderPresetResponse({
      available: true,
      source: 'models-dev-provider',
      models: [{ id: 'gpt-6.3-astra', vision: true }],
    }).models[0]?.multimodal).toBe(true);
  });

  it('loads provider models from models.dev, caches per provider, and seeds label catalog without duplicate RPC', async () => {
    const payload: ModelsDevProviderPresetResponse = {
      available: true,
      stale: false,
      source: 'models-dev-provider',
      providerId: 'zhipuai',
      providerName: 'Zhipu AI',
      defaultModel: 'glm-5.4',
      models: [
        { id: 'glm-5.4', name: 'GLM-5.4', contextWindow: 1_000_000, recommended: true, reasoning: true, toolCall: true },
        { id: 'glm-5.3-flash', name: 'GLM-5.3 Flash', contextWindow: 1_000_000, toolCall: true },
      ],
    };
    providerLoader.mockResolvedValue(payload);
    resolveLoader.mockResolvedValue({ available: true, stale: false, entries: [], error: '' });

    await act(async () => {
      renderer = create(
        <Probe enabled presetKey="zhipu" connectionMode="" baseUrl="https://open.bigmodel.cn/api/paas/v4" />,
      );
    });

    expect(providerLoader).toHaveBeenCalledTimes(1);
    expect(latestPreset?.defaultModel).toBe('glm-5.4');
    expect(latestPreset?.models.map((item) => item.id)).toEqual(['glm-5.4', 'glm-5.3-flash']);
    expect(latestCatalog?.index.get('glm-5.4')?.name).toBe('GLM-5.4');
    // Seeded entries should avoid a duplicate AIResolveModelCatalog call for the same IDs.
    expect(resolveLoader).not.toHaveBeenCalled();

    // Re-mounting the same provider hits the in-memory cache cleanly.
    await act(async () => {
      renderer?.unmount();
      renderer = create(
        <Probe enabled presetKey="zhipu" connectionMode="" baseUrl="https://open.bigmodel.cn/api/paas/v4" />,
      );
    });
    expect(providerLoader).toHaveBeenCalledTimes(1);
  });

  it('skips loading when disabled (e.g. local CLI providers)', async () => {
    await act(async () => {
      renderer = create(
        <Probe enabled={false} presetKey="grok" connectionMode="" baseUrl="" />,
      );
    });
    expect(providerLoader).not.toHaveBeenCalled();
    expect(latestPreset?.models).toEqual([]);
  });
});
