// Pure model brand grouping and latest-per-family selection for the model bubble picker.

export type ModelBrandKey =
  | 'openai'
  | 'anthropic'
  | 'google'
  | 'deepseek'
  | 'moonshot'
  | 'qwen'
  | 'zhipu'
  | 'minimax'
  | 'xai'
  | 'xiaomi'
  | 'bytedance'
  | 'meta'
  | 'other';

export interface GroupableModelItem {
  id: string;
  name: string;
  family?: string;
  providerId?: string;
  releaseDate?: string;
}

export interface ModelBrandGroup<T extends GroupableModelItem> {
  brandKey: ModelBrandKey;
  items: T[];
}

const BRAND_ORDER: readonly ModelBrandKey[] = [
  'openai',
  'anthropic',
  'google',
  'deepseek',
  'moonshot',
  'qwen',
  'zhipu',
  'minimax',
  'xai',
  'xiaomi',
  'bytedance',
  'meta',
  'other',
];

const BRAND_LABEL_KEYS: Record<ModelBrandKey, string> = {
  openai: 'ai_settings.provider.editor.brand.openai',
  anthropic: 'ai_settings.provider.editor.brand.anthropic',
  google: 'ai_settings.provider.editor.brand.google',
  deepseek: 'ai_settings.provider.editor.brand.deepseek',
  moonshot: 'ai_settings.provider.editor.brand.moonshot',
  qwen: 'ai_settings.provider.editor.brand.qwen',
  zhipu: 'ai_settings.provider.editor.brand.zhipu',
  minimax: 'ai_settings.provider.editor.brand.minimax',
  xai: 'ai_settings.provider.editor.brand.xai',
  xiaomi: 'ai_settings.provider.editor.brand.xiaomi',
  bytedance: 'ai_settings.provider.editor.brand.bytedance',
  meta: 'ai_settings.provider.editor.brand.meta',
  other: 'ai_settings.provider.editor.brand.other',
};

export function brandLabelKeyFor(brand: ModelBrandKey): string {
  return BRAND_LABEL_KEYS[brand];
}

export function inferModelBrand(item: GroupableModelItem): ModelBrandKey {
  const raw = item.id.trim().toLowerCase();
  const tail = raw.includes('/') ? raw.slice(raw.lastIndexOf('/') + 1) : raw;
  const family = (item.family || '').trim().toLowerCase();
  const probe = `${tail} ${family} ${raw}`;

  if (/(^|[\s/:_-])(gpt|chatgpt|o1|o3|o4|codex)([\s.:/_-]|$)/.test(probe) || tail.startsWith('gpt-') || tail.startsWith('gpt')) {
    return 'openai';
  }
  if (tail.startsWith('claude') || family.startsWith('claude') || raw.startsWith('anthropic/')) {
    return 'anthropic';
  }
  if (tail.startsWith('gemini') || tail.startsWith('gemma') || family.startsWith('gemini') || family.startsWith('gemma') || raw.startsWith('google/')) {
    return 'google';
  }
  if (tail.startsWith('deepseek') || family.startsWith('deepseek') || raw.includes('/deepseek')) {
    return 'deepseek';
  }
  if (tail.startsWith('kimi') || tail.startsWith('moonshot') || family.startsWith('kimi') || raw.startsWith('kimi/') || raw.startsWith('moonshot')) {
    return 'moonshot';
  }
  if (tail.startsWith('qwen') || tail.startsWith('qwq') || family.startsWith('qwen')) {
    return 'qwen';
  }
  if (tail.startsWith('glm') || family.startsWith('glm') || raw.startsWith('zhipu/') || raw.startsWith('z-ai/')) {
    return 'zhipu';
  }
  if (tail.startsWith('minimax') || family.startsWith('minimax') || raw.startsWith('minimax/')) {
    return 'minimax';
  }
  if (tail.startsWith('grok') || family.startsWith('grok') || raw.startsWith('x-ai/') || raw.startsWith('xai/')) {
    return 'xai';
  }
  if (tail.startsWith('mimo') || family.startsWith('mimo') || raw.startsWith('xiaomi/')) {
    return 'xiaomi';
  }
  if (tail.startsWith('doubao') || tail.startsWith('coze') || tail.startsWith('seed-') || family.startsWith('seed')) {
    return 'bytedance';
  }
  if (tail.startsWith('llama') || family.startsWith('llama') || raw.startsWith('meta-llama/')) {
    return 'meta';
  }

  const prov = (item.providerId || '').trim().toLowerCase();
  if (prov === 'openai') return 'openai';
  if (prov === 'anthropic') return 'anthropic';
  if (prov === 'google') return 'google';
  if (prov === 'deepseek') return 'deepseek';
  if (prov.startsWith('moonshot')) return 'moonshot';
  if (prov.startsWith('alibaba')) return 'qwen';
  if (prov.startsWith('zhipu') || prov.startsWith('zai')) return 'zhipu';
  if (prov.startsWith('minimax')) return 'minimax';
  if (prov === 'xai') return 'xai';
  if (prov.startsWith('xiaomi')) return 'xiaomi';
  if (prov.startsWith('volcengine')) return 'bytedance';
  return 'other';
}

export function inferModelFamilyKey(item: GroupableModelItem): string {
  const brand = inferModelBrand(item);
  const explicitFamily = (item.family || '').trim().toLowerCase();
  if (explicitFamily) {
    return `${brand}:${explicitFamily}`;
  }
  const raw = item.id.trim().toLowerCase();
  const tail = raw.includes('/') ? raw.slice(raw.lastIndexOf('/') + 1) : raw;
  // Strip trailing dates, quantization tags, and minor patch numbers to group siblings.
  const stripped = tail
    .replace(/:[^/]+$/, '')
    .replace(/-(20\d{6}|20\d{2}-\d{2}-\d{2}|\d{4}|\d{6})$/, '')
    .replace(/\d+(?:\.\d+)+/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return `${brand}:${stripped || tail}`;
}

export function selectLatestPerFamily<T extends GroupableModelItem>(
  items: readonly T[],
  activeId?: string,
): T[] {
  const bestByFamily = new Map<string, T>();
  const order: string[] = [];

  for (const item of items) {
    const key = inferModelFamilyKey(item);
    const existing = bestByFamily.get(key);
    if (!existing) {
      bestByFamily.set(key, item);
      order.push(key);
      continue;
    }
    // Prefer newer releaseDate when present; otherwise preserve existing higher-ranked entry.
    if (item.releaseDate && (!existing.releaseDate || item.releaseDate > existing.releaseDate)) {
      bestByFamily.set(key, item);
    }
  }

  const picked = order.map((key) => bestByFamily.get(key)!);
  if (activeId && !picked.some((item) => item.id === activeId)) {
    const activeItem = items.find((item) => item.id === activeId);
    if (activeItem) picked.unshift(activeItem);
  }
  return picked;
}

export function groupModelsByBrand<T extends GroupableModelItem>(
  items: readonly T[],
): ModelBrandGroup<T>[] {
  const buckets = new Map<ModelBrandKey, T[]>();
  for (const item of items) {
    const brand = inferModelBrand(item);
    const list = buckets.get(brand);
    if (list) list.push(item);
    else buckets.set(brand, [item]);
  }
  const groups: ModelBrandGroup<T>[] = [];
  for (const brand of BRAND_ORDER) {
    const list = buckets.get(brand);
    if (list && list.length > 0) {
      groups.push({ brandKey: brand, items: list });
    }
  }
  return groups;
}
