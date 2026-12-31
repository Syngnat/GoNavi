import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MarketInspectionQuote, MarketPlugin, MarketSource } from '../../pluginMarket/types';
import {
  activeMarketFilterCount,
  extractManifestCapabilityItems,
  formatPlatformSummary,
  stripUrlScheme,
  type PluginHubReviewSession,
} from './pluginHubTypes';
import { emptyMarketFilters } from '../../pluginMarket/catalogFilters';
import {
  clearPluginHubDetailCache,
  invalidateCachedMarketDetail,
  peekCachedMarketDetail,
  writeCachedMarketDetail,
} from './pluginHubDetailCache';

const hostMocks = vi.hoisted(() => ({
  PluginMarketInspect: vi.fn(),
  PluginMarketCancelInspection: vi.fn(),
  PluginMarketInstall: vi.fn(),
}));

vi.mock('../../../wailsjs/go/app/App', () => hostMocks);
vi.mock('../../i18n/provider', () => ({
  useI18n: () => ({ t: (key: string) => key, language: 'zh-CN' }),
}));
vi.mock('../pluginManager/PluginLogo', () => ({
  PluginLogo: ({ name }: { name: string }) => <span data-testid="plugin-logo">{name}</span>,
}));
vi.mock('../../pluginMarket/useMarketPluginIcon', () => ({
  useMarketPluginIcon: () => [],
}));
vi.mock('../pluginManager/PluginDataSourceSummary', () => ({ PluginDataSourceSummary: () => null }));
vi.mock('../pluginManager/PluginAIProviderSummary', () => ({ PluginAIProviderSummary: () => null }));
vi.mock('../pluginManager/PluginExporterSummary', () => ({ PluginExporterSummary: () => null }));
vi.mock('../pluginManager/PluginSkillSummary', () => ({ PluginSkillSummary: () => null }));
vi.mock('@ant-design/icons', () => {
  const Icon = () => <span />;
  return {
    ArrowLeftOutlined: Icon,
    CheckCircleFilled: Icon,
    CheckCircleOutlined: Icon,
    CloudUploadOutlined: Icon,
    CopyOutlined: Icon,
    ExclamationCircleFilled: Icon,
    SafetyCertificateOutlined: Icon,
    WarningFilled: Icon,
  };
});
vi.mock('antd', () => {
  const element = (name: string) => ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) =>
    React.createElement('div', { ...props, 'data-component': name }, children);
  return {
    Alert: element('alert'),
    Button: element('button'),
    Checkbox: element('checkbox'),
    Input: element('input'),
    Spin: element('spin'),
    Tag: element('tag'),
    Typography: { Text: element('text'), Paragraph: element('paragraph'), Title: element('title') },
  };
});

import { PluginHubInlineReview } from './PluginHubInlineReview';

const officialSource: MarketSource = {
  sourceId: 'a'.repeat(64),
  baseUrl: 'https://plugin.gonavi.org',
  trustedOfficial: true,
  enabled: true,
};

const thirdPartySource: MarketSource = {
  sourceId: 'b'.repeat(64),
  baseUrl: 'https://community.example.test',
  trustedOfficial: false,
  enabled: true,
};

const basePlugin: MarketPlugin = {
  id: 'com.gonavi.a6api-ai',
  name: 'A6API',
  description: 'AI Token Gateway',
  author: 'GoNavi',
  publisherId: 'com.gonavi',
  official: true,
  version: '1.1.1',
  platforms: ['darwin/arm64', 'windows/amd64'],
  ratingAverage: 5,
  ratingCount: 2,
  downloadCount: 42,
  updatedAt: '2026-12-31 09:00',
  sourceId: officialSource.sourceId,
  sourceUrl: 'https://github.com/Syngnat/GoNavi-Plugin-Market',
  artifact: {
    url: 'https://plugin.gonavi.org/a6api-1.1.1.zip',
    sha256: 'c'.repeat(64),
    sizeBytes: 16 * 1024 * 1024,
    platform: 'darwin/arm64',
    version: '1.1.1',
  },
};

const inspectedQuote: MarketInspectionQuote = {
  sourceId: officialSource.sourceId,
  artifactDigest: 'c'.repeat(64),
  approvalToken: 'one-use-token-1',
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
  inspection: {
    manifest: {
      schemaVersion: 1,
      apiVersion: 1,
      id: 'com.gonavi.a6api-ai',
      name: 'A6API',
      version: '1.1.1',
      permissions: ['ai.providers', 'ui.html-panel'],
    },
    digest: 'd'.repeat(64),
    sourcePath: '/staged/a6api.zip',
    sizeBytes: 16 * 1024 * 1024,
  },
};

let view: ReactTestRenderer | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  hostMocks.PluginMarketInspect.mockResolvedValue({ success: true, data: inspectedQuote });
  hostMocks.PluginMarketCancelInspection.mockResolvedValue({ success: true });
  hostMocks.PluginMarketInstall.mockResolvedValue({
    success: true,
    data: {
      manifest: inspectedQuote.inspection.manifest,
      digest: inspectedQuote.inspection.digest,
      state: 'running',
      desiredEnabled: true,
      generation: 2,
      installedAt: '2026-12-31',
    },
  });
});

afterEach(() => {
  if (view) act(() => view!.unmount());
  view = undefined;
});

describe('pluginHubTypes pure helpers', () => {
  it('counts active market filters, formats platforms, strips URL schemes, and extracts manifest capabilities', () => {
    const filters = emptyMarketFilters();
    expect(activeMarketFilterCount(filters)).toBe(0);
    expect(activeMarketFilterCount({ ...filters, official: 'official', author: 'GoNavi', categories: ['ops'] })).toBe(3);
    expect(formatPlatformSummary(['darwin/arm64', 'darwin/amd64', 'windows/amd64'])).toBe('macOS · Windows');
    expect(formatPlatformSummary(['any'])).toBe('macOS · Windows · Linux');
    expect(stripUrlScheme('https://plugin.gonavi.org/')).toBe('plugin.gonavi.org');
    const caps = extractManifestCapabilityItems({
      schemaVersion: 1,
      apiVersion: 1,
      id: 'com.gonavi.bg',
      name: 'Background',
      version: '1.0.0',
      permissions: [],
      contributes: {
        aiProviders: [{
          id: 'a6api',
          name: 'A6API',
          command: 'provider',
          supportsTools: true,
          supportsImages: true,
          models: [{ id: 'm1', name: 'M1', contextWindow: 128000, maxOutputTokens: 4096 }],
        }],
        panels: [{ id: 'acct', title: 'Account Panel', html: { source: 'ui/index.html' } }],
        pages: [{ id: 'bg', title: 'Appearance Panel', html: { source: 'pages/bg.html' } }],
        commands: [
          { id: 'provider', title: 'Internal Provider' },
          { id: 'account.login', title: 'Internal Login' },
          { id: 'format.sql', title: 'Format SQL' },
        ],
      },
    });
    expect(caps.map((item) => item.title)).toEqual(['A6API', 'Appearance Panel', 'Account Panel', 'Format SQL']);
  });

  it('caches and invalidates market plugin detail entries per sourceId + pluginId', () => {
    clearPluginHubDetailCache();
    expect(peekCachedMarketDetail(officialSource.sourceId, basePlugin.id)).toBeNull();
    writeCachedMarketDetail(officialSource.sourceId, basePlugin, []);
    expect(peekCachedMarketDetail(officialSource.sourceId, basePlugin.id)?.plugin.id).toBe(basePlugin.id);
    expect(peekCachedMarketDetail(thirdPartySource.sourceId, basePlugin.id)).toBeNull();
    invalidateCachedMarketDetail(officialSource.sourceId, basePlugin.id);
    expect(peekCachedMarketDetail(officialSource.sourceId, basePlugin.id)).toBeNull();
  });
});

describe('PluginHubInlineReview security & Git-Diff review workflow', () => {
  it('inspects real bytes, shows Git-Diff safe upgrade for trusted official plugin, and commits on trust check', async () => {
    const onInstalled = vi.fn();
    const session: PluginHubReviewSession = {
      request: {
        id: basePlugin.id,
        version: '1.1.1',
        artifactDigest: 'c'.repeat(64),
        sourceId: officialSource.sourceId,
        sizeBytes: 16 * 1024 * 1024,
      },
      plugin: basePlugin,
      source: officialSource,
      installedVersion: '1.1.0',
      installedPermissions: ['ai.providers', 'ui.html-panel'],
      returnTo: 'installed',
    };

    await act(async () => {
      view = create(<PluginHubInlineReview session={session} allowed onCancel={vi.fn()} onInstalled={onInstalled} />);
    });

    expect(hostMocks.PluginMarketInspect).toHaveBeenCalledWith(
      'com.gonavi.a6api-ai',
      '1.1.1',
      'c'.repeat(64),
      officialSource.sourceId,
    );
    expect(view!.root.findByProps({ 'data-testid': 'plugin-hub-sha-verified' })).toBeTruthy();
    // Official signed plugin from trusted source does not require manual repo re-typing.
    expect(view!.root.findAllByProps({ 'data-testid': 'plugin-hub-thirdparty-verify' })).toHaveLength(0);

    const confirmBtnBefore = view!.root.findByProps({ 'data-testid': 'plugin-hub-review-confirm' });
    expect(confirmBtnBefore.props.disabled).toBe(true);

    const trustCheckbox = view!.root.findByProps({ 'data-component': 'checkbox' });
    await act(async () => {
      trustCheckbox.props.onChange({ target: { checked: true } });
    });

    const confirmBtnAfter = view!.root.findByProps({ 'data-testid': 'plugin-hub-review-confirm' });
    expect(confirmBtnAfter.props.disabled).toBe(false);

    await act(async () => {
      await confirmBtnAfter.props.onClick();
    });
    expect(hostMocks.PluginMarketInstall).toHaveBeenCalledWith(
      'com.gonavi.a6api-ai',
      '1.1.1',
      'c'.repeat(64),
      true,
      'one-use-token-1',
    );
    expect(onInstalled).toHaveBeenCalledOnce();
  });

  it('requires typed repository confirmation for third-party plugins and cancels inspection token on back', async () => {
    const onCancel = vi.fn();
    const communityPlugin: MarketPlugin = {
      ...basePlugin,
      official: false,
      sourceId: thirdPartySource.sourceId,
      sourceUrl: 'https://github.com/community/demo-plugin',
    };
    const communityQuote: MarketInspectionQuote = {
      ...inspectedQuote,
      sourceId: thirdPartySource.sourceId,
      approvalToken: 'community-token-9',
    };
    hostMocks.PluginMarketInspect.mockResolvedValue({ success: true, data: communityQuote });

    const session: PluginHubReviewSession = {
      request: {
        id: communityPlugin.id,
        version: '1.1.1',
        artifactDigest: 'c'.repeat(64),
        sourceId: thirdPartySource.sourceId,
      },
      plugin: communityPlugin,
      source: thirdPartySource,
      returnTo: 'market',
    };

    await act(async () => {
      view = create(<PluginHubInlineReview session={session} allowed onCancel={onCancel} onInstalled={vi.fn()} />);
    });

    expect(view!.root.findByProps({ 'data-testid': 'plugin-hub-thirdparty-verify' })).toBeTruthy();

    // Checking trust alone is insufficient for third-party plugins.
    await act(async () => {
      view!.root.findByProps({ 'data-component': 'checkbox' }).props.onChange({ target: { checked: true } });
    });
    expect(view!.root.findByProps({ 'data-testid': 'plugin-hub-review-confirm' }).props.disabled).toBe(true);

    // Pasting the exact repository unlocks confirmation.
    await act(async () => {
      view!.root.findByProps({ 'data-component': 'input' }).props.onChange({
        target: { value: 'https://github.com/community/demo-plugin' },
      });
    });
    expect(view!.root.findByProps({ 'data-testid': 'plugin-hub-review-confirm' }).props.disabled).toBe(false);

    // Cancelling back revokes the one-use backend approval token.
    const cancelBtn = view!.root
      .findAllByProps({ 'data-component': 'button' })
      .find((btn) => btn.props.children === 'plugin.hub.action.back_to_list')!;
    await act(async () => {
      cancelBtn.props.onClick();
    });
    expect(hostMocks.PluginMarketCancelInspection).toHaveBeenCalledWith('community-token-9');
    expect(onCancel).toHaveBeenCalledOnce();
  });
});
