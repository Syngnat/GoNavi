import React from 'react';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { t as catalogTranslate } from '../../i18n/catalog';
import { indexModelCatalog } from '../../utils/modelsDevCatalog';
import AIProviderModelBubblePicker from './AIProviderModelBubblePicker';

const bubbleCss = readFileSync(new URL('./AIProviderModelBubblePicker.css', import.meta.url), 'utf8');
const copy = (key: string, params?: Record<string, string | number>) => catalogTranslate('en-US', key, params);

describe('AIProviderModelBubblePicker', () => {
  it('groups bubbles by brand, displays full names with reasoning/context/multimodal/test badges, and renders bottom action bar', () => {
    const catalog = indexModelCatalog([
      { id: 'gpt-6.3-astra', name: 'GPT-6.3 Astra', family: 'gpt-astra', contextWindow: 1_050_000, reasoning: true, multimodal: true },
      { id: 'deepseek-flash', name: 'DeepSeek V4.1 Flash 1214', family: 'deepseek-flash', contextWindow: 1_048_576, reasoning: true, multimodal: true },
      { id: 'kimi-k3.2-flash', name: 'Kimi K3.2 Flash', family: 'kimi-flash', contextWindow: 1_048_576, reasoning: true, multimodal: false },
    ]);

    const markup = renderToStaticMarkup(
      <AIProviderModelBubblePicker
        value="deepseek-flash"
        options={[
          { value: 'gpt-6.3-astra', label: 'GPT-6.3 Astra · 1M' },
          { value: 'deepseek-flash', label: 'DeepSeek V4.1 Flash 1214 · 1M' },
          { value: 'kimi-k3.2-flash', label: 'Kimi K3.2 Flash · 1M' },
        ]}
        catalog={catalog}
        upstreamModelIds={new Set(['deepseek-flash'])}
        canRefresh
        sourceCaption="models.dev live (3)"
        modelTestStates={{ 'deepseek-flash': { status: 'success', latencyMs: 245 } }}
        management={{
          disabledModels: [],
          defaultModel: 'deepseek-flash',
          completionModel: '',
          allowDefaultFallback: false,
          onToggle: () => {},
          onBatchSetDisabled: () => {},
          onSetCompletionModel: () => {},
          onAdd: () => {},
          onRemove: () => {},
        }}
        onRefreshModels={() => {}}
        onTestModel={() => {}}
        copy={copy}
      />,
    );

    expect(markup).toContain('OpenAI');
    expect(markup).toContain('DeepSeek');
    expect(markup).toContain('Moonshot AI');
    expect(markup).toContain('DeepSeek V4.1 Flash 1214');
    expect(markup).toContain('Reasoning');
    expect(markup).toContain('Multimodal');
    expect(markup).toContain('1M');
    expect(markup).toContain('245ms');
    expect(markup).toContain('All models');
    expect(markup).toContain('Enabled only');
    expect(markup).toContain('Latest per family');
    expect(markup).toContain('Select all');
    expect(markup).toContain('Deselect all');
    expect(markup).toContain('Add model');
    expect(markup).toContain('Refetch models');
    expect(markup).toContain('Test model');
  });

  it('strictly hides non-option values in upstream mode, disambiguates colliding names with raw provider IDs, and shows Fetch models before upstream sync', () => {
    const catalog = indexModelCatalog([
      { id: 'deepseek-r1', name: 'DeepSeek R1', family: 'deepseek-thinking', contextWindow: 128_000, reasoning: true },
      { id: 'deepseek-r1:free', name: 'DeepSeek R1', family: 'deepseek-thinking', contextWindow: 128_000, reasoning: true },
      { id: 'vendor/custom-v2', name: '', contextWindow: 0 },
    ]);

    const strictMarkup = renderToStaticMarkup(
      <AIProviderModelBubblePicker
        value="stale-preset-model"
        options={[
          { value: 'deepseek-r1', label: 'DeepSeek R1 · 128K' },
          { value: 'deepseek-r1:free', label: 'DeepSeek R1 · 128K' },
          { value: 'vendor/custom-v2', label: 'vendor/custom-v2' },
        ]}
        catalog={catalog}
        upstreamModelIds={new Set(['deepseek-r1', 'deepseek-r1:free', 'vendor/custom-v2'])}
        strictOptions
        canRefresh
        management={{
          disabledModels: [],
          defaultModel: 'deepseek-r1',
          completionModel: '',
          allowDefaultFallback: false,
          onToggle: () => {},
          onBatchSetDisabled: () => {},
          onSetCompletionModel: () => {},
          onAdd: () => {},
          onRemove: () => {},
        }}
        onRefreshModels={() => {}}
        copy={copy}
      />,
    );

    expect(strictMarkup).not.toContain('stale-preset-model');
    expect(strictMarkup).toContain('deepseek-r1:free');
    expect(strictMarkup).toContain('vendor/custom-v2');
    expect(strictMarkup).toContain('Refetch models');

    const defaultMarkup = renderToStaticMarkup(
      <AIProviderModelBubblePicker
        value="deepseek-r1"
        options={[{ value: 'deepseek-r1', label: 'DeepSeek R1 · 128K' }]}
        catalog={catalog}
        canRefresh
        management={{
          disabledModels: [],
          defaultModel: 'deepseek-r1',
          completionModel: '',
          allowDefaultFallback: false,
          onToggle: () => {},
          onBatchSetDisabled: () => {},
          onSetCompletionModel: () => {},
          onAdd: () => {},
          onRemove: () => {},
        }}
        onRefreshModels={() => {}}
        copy={copy}
      />,
    );
    expect(defaultMarkup).toContain('Fetch models');
  });

  it('keeps Liquid Glass strictly gated behind body[data-liquid-glass="on"] with zero backdrop-filter or transition:all', () => {
    const stripped = bubbleCss.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(stripped).toContain('body[data-liquid-glass="on"]');
    expect(stripped).not.toMatch(/backdrop-filter/i);
    expect(stripped).not.toMatch(/transition\s*:\s*all\b/i);
    expect(stripped).not.toContain('background: var(--gn-bg-panel);');
  });
});
