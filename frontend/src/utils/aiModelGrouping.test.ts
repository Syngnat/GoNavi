import { describe, expect, it } from 'vitest';

import {
  groupModelsByBrand,
  inferModelBrand,
  selectLatestPerFamily,
  type GroupableModelItem,
} from './aiModelGrouping';

describe('aiModelGrouping', () => {
  it('infers brand groups from IDs, vendor prefixes, and families', () => {
    expect(inferModelBrand({ id: 'gpt-6.3-astra', name: 'GPT-6.3 Astra' })).toBe('openai');
    expect(inferModelBrand({ id: 'ollama/deepseek-v4.1-flash:1214', name: 'DeepSeek V4.1 Flash' })).toBe('deepseek');
    expect(inferModelBrand({ id: 'gemma-4-31b-it', name: 'Gemma 4 31B IT' })).toBe('google');
    expect(inferModelBrand({ id: 'kimi-k3.2-flash', name: 'Kimi K3.2 Flash' })).toBe('moonshot');
    expect(inferModelBrand({ id: 'anthropic/claude-sonnet-5-6', name: 'Claude Sonnet 5.6' })).toBe('anthropic');
    expect(inferModelBrand({ id: 'qwen4-max', name: 'Qwen4 Max' })).toBe('qwen');
    expect(inferModelBrand({ id: 'glm-5.4', name: 'GLM-5.4' })).toBe('zhipu');
    expect(inferModelBrand({ id: 'MiniMax-M4', name: 'MiniMax M4' })).toBe('minimax');
  });

  it('groups models cleanly in canonical brand order', () => {
    const items: GroupableModelItem[] = [
      { id: 'kimi-k3', name: 'Kimi K3' },
      { id: 'gpt-6.3-astra', name: 'GPT-6.3 Astra' },
      { id: 'deepseek-flash', name: 'DeepSeek V4.1 Flash' },
      { id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol' },
    ];
    const groups = groupModelsByBrand(items);
    expect(groups.map((g) => g.brandKey)).toEqual(['openai', 'deepseek', 'moonshot']);
    expect(groups[0].items.map((i) => i.id)).toEqual(['gpt-6.3-astra', 'gpt-6.2-sol']);
  });

  it('selects the newest entry per model family while preserving active model', () => {
    const items: GroupableModelItem[] = [
      { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', family: 'claude-sonnet', releaseDate: '2026-09-28' },
      { id: 'claude-sonnet-5-6', name: 'Claude Sonnet 5.6', family: 'claude-sonnet', releaseDate: '2026-12-21' },
      { id: 'claude-opus-5-6', name: 'Claude Opus 5.6', family: 'claude-opus', releaseDate: '2026-12-21' },
      { id: 'claude-haiku-4-5', name: 'Claude Haiku 4.5', family: 'claude-haiku', releaseDate: '2025-10-15' },
    ];
    const latest = selectLatestPerFamily(items);
    expect(latest.map((item) => item.id)).toEqual(['claude-sonnet-5-6', 'claude-opus-5-6', 'claude-haiku-4-5']);

    const withActiveOlder = selectLatestPerFamily(items, 'claude-sonnet-5-5');
    expect(withActiveOlder[0].id).toBe('claude-sonnet-5-5');
  });
});
