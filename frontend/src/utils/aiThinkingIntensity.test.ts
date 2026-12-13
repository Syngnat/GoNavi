import { describe, expect, it } from 'vitest';

import {
  coerceThinkingIntensityForProfile,
  defaultThinkingIntensityForProfile,
  resolveProviderThinkingIntensityControl,
  resolveThinkingIntensityOptions,
  resolveThinkingIntensityProfile,
} from './aiThinkingIntensity';

describe('aiThinkingIntensity', () => {
  it('offers only the five M4 effort levels on both native transports and regions', () => {
    const levels = ['low', 'medium', 'high', 'xhigh', 'max'];
    for (const host of ['api.minimax.io', 'api.minimaxi.com']) {
      for (const type of ['anthropic', 'openai'] as const) {
        const path = type === 'anthropic' ? '/anthropic' : '/v1';
        const config = { type, model: 'MiniMax-M4', baseUrl: `https://${host}${path}` };
        const control = resolveProviderThinkingIntensityControl(config);
        expect(control.options.map(({ value }) => value)).toEqual(levels);
        expect(control.defaultValue).toEqual('medium');
        for (const other of [
          { ...config, baseUrl: `https://${host}.example${path}` },
          { ...config, baseUrl: `https://${host}/custom-gateway` },
          { ...config, model: 'MiniMax-M3' },
        ]) {
          expect(resolveProviderThinkingIntensityControl(other).options[0].value)
            .toBe(type === 'openai' ? 'none' : 'off');
        }
      }
    }
  });

  it('detects OpenAI profile for gpt providers', () => {
    expect(resolveThinkingIntensityProfile({
      type: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-5.2',
    })).toBe('openai');
  });

  it('detects OpenAI profile for the Responses API format', () => {
    expect(resolveThinkingIntensityProfile({
      type: 'custom',
      apiFormat: 'openai-responses',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-5.4',
    })).toBe('openai');
  });

  it('detects DeepSeek even when api format is anthropic', () => {
    expect(resolveThinkingIntensityProfile({
      type: 'custom',
      apiFormat: 'anthropic',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
    })).toBe('deepseek');
  });

  it('keeps GLM models on the OpenAI vocabulary when routed through Responses', () => {
    for (const model of ['glm-4-plus', 'z-ai/glm-5.3-free']) {
      expect(resolveThinkingIntensityProfile({
        type: 'custom',
        apiFormat: 'openai-responses',
        baseUrl: 'https://api.example.com/v1',
        model,
      })).toBe('openai');
    }
    expect(resolveThinkingIntensityOptions('openai').map((item) => item.value))
      .toEqual(['none', 'minimal', 'low', 'medium', 'high', 'xhigh']);
    expect(coerceThinkingIntensityForProfile('max', 'openai')).toBe('xhigh');
    expect(defaultThinkingIntensityForProfile('openai')).toBe('medium');
  });

  it('exposes openai-style levels including xhigh', () => {
    const values = resolveThinkingIntensityOptions('openai').map((item) => item.value);
    expect(values).toEqual(['none', 'minimal', 'low', 'medium', 'high', 'xhigh']);
  });

  it('exposes anthropic-style levels including max', () => {
    const values = resolveThinkingIntensityOptions('anthropic').map((item) => item.value);
    expect(values).toEqual(['off', 'low', 'medium', 'high', 'xhigh', 'max']);
  });

  it('coerces openai none when switching away from deepseek off', () => {
    expect(coerceThinkingIntensityForProfile('off', 'openai')).toBe('none');
    expect(coerceThinkingIntensityForProfile('xhigh', 'deepseek')).toBe('high');
    expect(coerceThinkingIntensityForProfile('max', 'openai')).toBe('xhigh');
  });

  it('uses the active Codex model catalog instead of the generic four levels', () => {
    const control = resolveProviderThinkingIntensityControl({
      type: 'custom', authMode: 'local-cli', apiFormat: 'codex-cli', model: 'gpt-5.6-sol', effort: 'high',
    }, {
      supportsEffort: true,
      effortValues: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
      defaultEffort: 'medium',
    }, {
      models: ['gpt-5.6-sol'], source: 'app-server', stale: false, defaultModel: 'gpt-5.6-sol',
      modelCapabilities: {
        'gpt-5.6-sol': { effortValues: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'], defaultEffort: 'low' },
      },
    });
    expect(control.options.map((item) => item.value)).toEqual(['default', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
    expect(control.defaultValue).toBe('high');
  });

  it('offers no thinking levels for the hosted SQL model, which has no reasoning mode', () => {
    const byId = resolveProviderThinkingIntensityControl({
      id: 'gonavi-ai', type: 'custom', authMode: 'bearer', apiFormat: 'openai', model: 'gonavi-sql',
    });
    expect(byId.options).toEqual([]);
    expect(byId.defaultValue).toBe('');
    // A legacy record under a random id is still recognized by its model.
    const byModel = resolveProviderThinkingIntensityControl({
      type: 'custom', authMode: 'bearer', apiFormat: 'openai', model: 'gonavi-sql',
    });
    expect(byModel.options).toEqual([]);
    // Other OpenAI-compatible providers keep their levels.
    expect(resolveProviderThinkingIntensityControl({
      type: 'custom', authMode: 'bearer', apiFormat: 'openai', model: 'gpt-5',
    }).options.length).toBeGreaterThan(1);
  });

  it('uses Cursor catalog suffixes as the effort selector', () => {
    const control = resolveProviderThinkingIntensityControl({
      type: 'custom', authMode: 'local-cli', apiFormat: 'cursor-cli', model: 'cursor-grok-4.6-xhigh',
    }, {
      supportsEffort: false, effortValues: [],
    }, {
      models: ['cursor-grok-4.6-high', 'cursor-grok-4.6-xhigh'], source: 'cli', stale: false,
      modelCapabilities: {
        'cursor-grok-4.6-xhigh': { effortValues: ['low', 'medium', 'high', 'xhigh'], defaultEffort: 'xhigh' },
      },
    });
    expect(control.options.map((item) => item.value)).toEqual(['default', 'low', 'medium', 'high', 'xhigh']);
    expect(control.defaultValue).toBe('xhigh');
  });
});
