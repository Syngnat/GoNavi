import React from 'react';
import { readFileSync } from 'node:fs';
import { act, create } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

vi.mock('antd', () => ({
  Input: (props: Record<string, unknown>) => <input data-search-input="true" {...props} />,
}));

vi.mock('@ant-design/icons', () => ({
  CheckOutlined: () => <i aria-hidden="true" />,
  CopyOutlined: () => <i aria-hidden="true" />,
  ExportOutlined: () => <i aria-hidden="true" />,
  PlusOutlined: () => <i aria-hidden="true" />,
  SearchOutlined: () => <i aria-hidden="true" />,
  SyncOutlined: () => <i aria-hidden="true" />,
}));

import AIProviderDirectoryGallery from './AIProviderDirectoryGallery';
import { AI_PROVIDER_PARTNERS } from './aiProviderPartners';

const dict: Record<string, string> = {
  'app.about.project.hualong.title': '華龍算力',
  'ai_settings.provider.partner.a6api.title': 'A6API',
  'ai_settings.provider.partner.hualong.benefit': '注册送 2U 额度',
  'ai_settings.provider.partner.a6api.benefit': '每天免费 1000 万 Token',
  'ai_settings.provider.partner.hualong.description': '官方源直连 · Codex / GPT 低至 0.08 倍率',
  'ai_settings.provider.partner.a6api.description': 'AI Token 交易平台 · GPT 低至 0.01 倍率',
  'ai_settings.provider.partner.promo_label': '兑换码',
  'ai_settings.provider.directory.title': '选择或新增模型供应商',
  'ai_settings.provider.directory.subtitle': '支持内置协议、赞助商高速通道与账号登录插件',
  'ai_settings.provider.directory.search_placeholder': '搜索服务商...',
  'ai_settings.provider.directory.custom_action': '自定义 OpenAI 兼容',
  'ai_settings.provider.directory.sponsors_title': '赞助商精选',
  'ai_settings.provider.directory.sponsors_badge': '高速中转通道',
  'ai_settings.provider.directory.plugins_title': '账号登录插件',
  'ai_settings.provider.directory.plugins_badge': 'OAuth 与浏览器账号登录',
  'ai_settings.provider.directory.plugin_use_action': '使用插件配置',
  'ai_settings.provider.directory.builtin_count': '{{count}} 个主流大模型提供商',
  'ai_settings.provider.directory.sponsor_visit_action': '前往注册',
  'ai_settings.provider.directory.sponsor_apply_action': '一键填入 API 地址',
  'ai_settings.provider.directory.promo_copied': '已复制',
  'ai_settings.provider.builtin': '内置支持',
  'ai_settings.provider.no_matches': '没有匹配的供应商',
  'plugin.ai_provider.unavailable': '不可用',
  'plugin.action.refresh': '刷新',
};

const copy = (key: string, params?: Record<string, string | number>) => {
  let text = dict[key] ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      text = text.replace(`{{${k}}}`, String(v));
    }
  }
  return text;
};

const partners = AI_PROVIDER_PARTNERS.map((partner) => ({
  key: partner.key,
  label: copy(partner.labelKey),
  logoSrc: partner.logoSrc,
  url: partner.url,
  baseUrl: partner.baseUrl,
  endpointDisplay: partner.endpointDisplay,
  benefit: copy(partner.benefitKey),
  description: copy(partner.descriptionKey),
  promoCode: partner.promoCode,
}));

const presets = [
  { key: 'openai', label: 'OpenAI', desc: 'GPT-4o / GPT-5' },
  { key: 'deepseek', label: 'DeepSeek', desc: 'DeepSeek V3 / R1' },
  { key: 'custom', label: 'Custom', desc: 'OpenAI Compatible' },
];

const pluginPresets = [
  { key: 'plugin:com.gonavi.hualong-ai:hualong', label: '華龍算力', available: true, detail: '浏览器登录与余额管理' },
  { key: 'plugin:com.gonavi.a6api-ai:a6api', label: 'A6API', available: false, detail: '尚未启动' },
];

describe('AIProviderDirectoryGallery (Proposal B)', () => {
  it('renders HuaLongAI and A6API spotlight cards and wires promo copy, register, and baseUrl apply', async () => {
    const onSelectPreset = vi.fn();
    const onCopyPartnerCode = vi.fn().mockResolvedValue(undefined);
    const onApplyPartnerBaseUrl = vi.fn();
    const onOpenPartner = vi.fn();

    const renderer = create(
      <AIProviderDirectoryGallery
        presets={presets}
        canSelect={() => true}
        partners={partners}
        pluginPresets={pluginPresets}
        copy={copy}
        onSelectPreset={onSelectPreset}
        onCopyPartnerCode={onCopyPartnerCode}
        onApplyPartnerBaseUrl={onApplyPartnerBaseUrl}
        onOpenPartner={onOpenPartner}
      />,
    );

    const hualongCard = renderer.root.findByProps({ 'data-sponsor-card': 'hualong' });
    const a6Card = renderer.root.findByProps({ 'data-sponsor-card': 'a6api' });

    const promoButton = hualongCard.findByProps({ className: 'gonavi-ai-dir-sponsor-meta-btn' });
    await act(async () => { await promoButton.props.onClick(); });
    expect(onCopyPartnerCode).toHaveBeenCalledWith('GONAVI&HUALONG');

    const a6Primary = a6Card.findByProps({ className: 'gonavi-ai-dir-btn is-primary' });
    act(() => a6Primary.props.onClick());
    expect(onApplyPartnerBaseUrl).toHaveBeenCalledWith('https://a6api.cc/v1', 'A6API');

    const a6Visit = a6Card.findByProps({ className: 'gonavi-ai-dir-btn is-secondary' });
    act(() => a6Visit.props.onClick());
    expect(onOpenPartner).toHaveBeenCalledWith('https://a6api.ai/?auth=register&aff=oGEr');

    const customButton = renderer.root.findByProps({ 'data-testid': 'ai-provider-directory-custom' });
    act(() => customButton.props.onClick());
    expect(onSelectPreset).toHaveBeenCalledWith('custom');

    const pluginCard = renderer.root.findByProps({ 'data-dir-plugin': 'plugin:com.gonavi.hualong-ai:hualong' });
    act(() => pluginCard.findByType('button').props.onClick());
    expect(onSelectPreset).toHaveBeenCalledWith('plugin:com.gonavi.hualong-ai:hualong');
  });

  it('labels already-configured plugin providers with the edit action in the directory', () => {
    const bothAvailablePlugins = pluginPresets.map((item) => ({ ...item, available: true }));
    const renderer = create(
      <AIProviderDirectoryGallery
        presets={presets}
        canSelect={() => true}
        partners={partners}
        pluginPresets={bothAvailablePlugins}
        configuredPluginTypes={new Set(['plugin:com.gonavi.a6api-ai:a6api'])}
        copy={copy}
        onSelectPreset={vi.fn()}
      />,
    );

    const configuredCard = renderer.root.findByProps({ 'data-dir-plugin': 'plugin:com.gonavi.a6api-ai:a6api' });
    const freshCard = renderer.root.findByProps({ 'data-dir-plugin': 'plugin:com.gonavi.hualong-ai:hualong' });
    expect(configuredCard.findByType('button').findByType('span').children.join('')).toBe('ai_settings.provider.action.edit');
    expect(freshCard.findByType('button').findByType('span').children.join('')).toBe('使用插件配置');
  });

  it('filters sponsors, plugins, and built-in cards by search query', () => {
    const renderer = create(
      <AIProviderDirectoryGallery
        presets={presets}
        canSelect={() => true}
        partners={partners}
        pluginPresets={pluginPresets}
        copy={copy}
        onSelectPreset={vi.fn()}
      />,
    );

    const searchInput = renderer.root.findByProps({ 'data-search-input': 'true' });
    act(() => {
      searchInput.props.onChange({ target: { value: 'a6api' } });
    });

    expect(renderer.root.findAllByProps({ 'data-sponsor-card': 'a6api' })).toHaveLength(1);
    expect(renderer.root.findAllByProps({ 'data-sponsor-card': 'hualong' })).toHaveLength(0);
    expect(renderer.root.findAllByProps({ 'data-dir-plugin': 'plugin:com.gonavi.a6api-ai:a6api' })).toHaveLength(1);
    expect(renderer.root.findAllByProps({ 'data-dir-preset': 'openai' })).toHaveLength(0);
  });

  it('scopes Liquid Glass styling under body[data-liquid-glass="on"] without nested blur', () => {
    const css = readFileSync(new URL('./AIProviderDirectoryGallery.css', import.meta.url), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).toContain('body[data-liquid-glass="on"]');
    expect(css).not.toContain('backdrop-filter');
    expect(css).not.toContain('transition: all');
    expect(css).not.toContain('background: var(--gn-bg-panel);');
  });
});
