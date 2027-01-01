// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AIProviderConfig } from '../../types';
import type { AIModelContextProfile } from '../../utils/aiChatRuntime';
import type { CLIModelCatalog } from '../../utils/aiProviderManagement';

const mocks = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock('../../plugins/aiProvider/api', () => ({ fetchPluginAIProviders: mocks.list }));

import { decodePluginAIProviders } from '../../plugins/aiProvider/decode';
import {
  UNKNOWN_PLUGIN_CONTEXT,
  usePluginProviderModelCatalog,
} from './usePluginProviderModelCatalog';

const TYPE = 'plugin:com.gonavi.a6api-ai:a6api';

const makeCatalog = () =>
  decodePluginAIProviders({
    items: [
      {
        type: TYPE,
        pluginId: 'com.gonavi.a6api-ai',
        id: 'a6api',
        name: 'A6API',
        defaultBaseUrl: 'https://a6api.cc/v1',
        models: [
          { id: 'gpt-5.4', name: 'GPT-5.4', contextWindow: 128000, maxOutputTokens: 16384 },
        ],
        supportsTools: true,
        supportsImages: false,
        version: '1.1.0',
        digest: 'a'.repeat(64),
        generation: 1,
        available: true,
        state: 'running',
      },
    ],
  });

describe('usePluginProviderModelCatalog custom models and catalog context overrides', () => {
  let container: HTMLDivElement;
  let root: Root;
  let providerModels: Record<string, string[]> = {};
  let dynamicModels: string[] = [];
  let contextProfile: AIModelContextProfile | null = null;

  function Harness({ activeProvider }: { activeProvider: AIProviderConfig }) {
    usePluginProviderModelCatalog({
      providers: [activeProvider],
      activeProvider,
      setProviderModels: (update) => {
        providerModels = typeof update === 'function' ? update(providerModels) : update;
      },
      setProviderCatalogs: vi.fn() as unknown as React.Dispatch<React.SetStateAction<Record<string, CLIModelCatalog>>>,
      setDynamicModels: (update) => {
        dynamicModels = typeof update === 'function' ? update(dynamicModels) : update;
      },
      setModelContextProfile: (update) => {
        contextProfile = typeof update === 'function' ? update(contextProfile) : update;
      },
    });
    return null;
  }

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    mocks.list.mockReset().mockResolvedValue(makeCatalog());
    providerModels = {};
    dynamicModels = [];
    contextProfile = null;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it('projects scanned custom model (e.g. gpt-6.2-sol) with 500K context window into AI Chat', async () => {
    const provider: AIProviderConfig = {
      id: 'p-a6',
      type: TYPE,
      name: 'A6API',
      apiKey: '',
      baseUrl: 'https://api-a6api.asia/v1',
      model: 'gpt-6.2-sol',
      customModels: ['gpt-6.2-sol'],
      apiFormat: 'openai-responses',
      contextWindow: 500000,
      maxTokens: 0,
      temperature: 0.7,
    };

    await act(async () => {
      root.render(<Harness activeProvider={provider} />);
    });

    expect(providerModels['p-a6']).toEqual(['gpt-6.2-sol']);
    expect(dynamicModels).toEqual(['gpt-6.2-sol']);
    expect(contextProfile).toEqual({ defaultWindow: 500000, options: [500000] });
  });

  it('falls back to declared manifest models when a plugin provider has no customModels selected', async () => {
    const provider: AIProviderConfig = {
      id: 'p-a6-default',
      type: TYPE,
      name: 'A6API',
      apiKey: '',
      baseUrl: 'https://a6api.cc/v1',
      model: 'gpt-5.4',
      customModels: [],
      maxTokens: 0,
      temperature: 0.7,
    };

    await act(async () => {
      root.render(<Harness activeProvider={provider} />);
    });

    expect(providerModels['p-a6-default']).toEqual(['gpt-5.4']);
    expect(dynamicModels).toEqual(['gpt-5.4']);
  });

  it('retains catalog-sized context overrides (1M) for declared plugin models and falls back when custom window is 0', async () => {
    const declaredBig: AIProviderConfig = {
      id: 'p-a6-big',
      type: TYPE,
      name: 'A6API',
      apiKey: '',
      baseUrl: 'https://a6api.cc/v1',
      model: 'gpt-5.4',
      contextWindow: 1048576,
      maxTokens: 0,
      temperature: 0.7,
    };

    await act(async () => {
      root.render(<Harness activeProvider={declaredBig} />);
    });

    expect(contextProfile).toEqual({ defaultWindow: 128000, options: [128000, 1048576] });

    const customZeroWindow: AIProviderConfig = {
      ...declaredBig,
      model: 'gpt-6.2-sol',
      customModels: ['gpt-6.2-sol'],
      contextWindow: 0,
    };

    await act(async () => {
      root.render(<Harness activeProvider={customZeroWindow} />);
    });

    expect(contextProfile).toEqual({ defaultWindow: 128000, options: [128000] });
  });

  it('still returns UNKNOWN_PLUGIN_CONTEXT for an undeclared model outside customModels', async () => {
    const unknown: AIProviderConfig = {
      id: 'p-unknown',
      type: TYPE,
      name: 'A6API',
      apiKey: '',
      baseUrl: 'https://a6api.cc/v1',
      model: 'not-selected-anywhere',
      customModels: [],
      contextWindow: 500000,
      maxTokens: 0,
      temperature: 0.7,
    };

    await act(async () => {
      root.render(<Harness activeProvider={unknown} />);
    });

    expect(contextProfile).toEqual(UNKNOWN_PLUGIN_CONTEXT);
  });

  it('rejects negative, fractional, or NaN contextWindow and guards non-string customModels entries', async () => {
    for (const invalidWindow of [-100, 0.5, 8_000_000.9, Number.NaN, 512]) {
      const invalid: AIProviderConfig = {
        id: 'p-bad-win',
        type: TYPE,
        name: 'A6API',
        apiKey: '',
        baseUrl: 'https://a6api.cc/v1',
        model: 'gpt-6.2-sol',
        customModels: [null as unknown as string, 'gpt-6.2-sol'],
        contextWindow: invalidWindow,
        maxTokens: 0,
        temperature: 0.7,
      };
      await act(async () => {
        root.render(<Harness activeProvider={invalid} />);
      });
      expect(contextProfile).toEqual(UNKNOWN_PLUGIN_CONTEXT);
    }
  });
});
