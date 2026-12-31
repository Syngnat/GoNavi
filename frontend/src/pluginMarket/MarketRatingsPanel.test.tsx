import React from 'react';
import { act, create } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MarketRating } from './types';
const runtime = vi.hoisted(() => ({ BrowserOpenURL: vi.fn() }));
vi.mock('../../wailsjs/runtime', () => runtime);
vi.mock('../i18n/provider', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock('@ant-design/icons', () => ({ ExportOutlined: () => null }));
vi.mock('./MarketRatingComposer', () => ({
  MarketRatingComposer: (props: Record<string, unknown>) => <div data-component="composer" {...props} />,
}));
vi.mock('antd', () => {
  const element = (name: string) => ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => React.createElement('div', { ...props, 'data-component': name }, children);
  return { Button: element('button'), Pagination: element('pagination'), Rate: element('rate'), Typography: { Title: element('title'), Text: element('text') } };
});
import { formatMarketTimestamp, MarketRatingsPanel } from './MarketRatingsPanel';
let renderer: ReturnType<typeof create> | undefined;
const elements = (name: string) => renderer!.root.findAllByProps({ 'data-component': name });
async function mount(ratings: MarketRating[] = []) {
  await act(async () => {
    renderer = create(
      <MarketRatingsPanel
        ratings={ratings}
        websiteURL="https://market.test/plugins/test.nginx"
        allowed
        saving={false}
        writeError=""
        onSubmit={vi.fn(async () => true)}
      />,
    );
  });
}
afterEach(() => { if (renderer) act(() => renderer!.unmount()); renderer = undefined; vi.clearAllMocks(); });
describe('desktop anonymous ratings and public reviews', () => {
  it('offers the anonymous composer and source-bound website navigation', async () => {
    await mount(); expect(elements('composer')).toHaveLength(1);
    expect(elements('button')).toHaveLength(1); const link = elements('button')[0];
    expect(link.props.children).toBe('plugin.market.open_website'); expect(link.props.href).toBe('https://market.test/plugins/test.nginx');
    expect(link.props.rel).toContain('noopener');
  });
  it('opens only the source-bound website when clicked', async () => {
    await mount(); const preventDefault = vi.fn(); await act(async () => { elements('button')[0].props.onClick({ preventDefault }); });
    expect(preventDefault).toHaveBeenCalledOnce(); expect(runtime.BrowserOpenURL).toHaveBeenCalledWith('https://market.test/plugins/test.nginx');
  });
  it('retains disabled public stars and ten-review pagination', async () => {
    const ratings = Array.from({ length: 11 }, (_, i) => ({ userId: 'user-' + i, pluginId: 'test.nginx', stars: 4, body: 'Review', version: '1.0.0', updatedAt: 'now' }));
    await mount(ratings); expect(renderer!.root.findAllByProps({ className: 'market-detail-rating' })).toHaveLength(10);
    expect(elements('rate').every((node) => node.props.disabled && !node.props.onChange)).toBe(true);
    await act(async () => { elements('pagination')[0].props.onChange(2); }); expect(renderer!.root.findAllByProps({ className: 'market-detail-rating' })).toHaveLength(1);
  });
  it('shows the public user name instead of the numeric account id', async () => {
    const ratings = [{ userId: '55629071', userName: 'octocat', pluginId: 'test.nginx', stars: 5, body: 'Great', version: '1.0.0', updatedAt: 'now' }];
    await mount(ratings);
    const texts = renderer!.root.findAllByProps({ 'data-component': 'text' });
    expect(texts.some((node) => node.props.children === 'octocat')).toBe(true);
    expect(texts.some((node) => node.props.children === '55629071')).toBe(false);
  });

  it('labels pseudonymous installation reviews without exposing the internal id', async () => {
    await mount([{ userId: 'anon:secret', anonymous: true, pluginId: 'test.nginx', stars: 5, body: 'Anonymous', version: '1.0.0', updatedAt: 'now' }]);
    const texts = renderer!.root.findAllByProps({ 'data-component': 'text' });
    expect(texts.some((node) => node.props.children === 'plugin.market.anonymous_reviewer')).toBe(true);
    expect(texts.some((node) => node.props.children === 'anon:secret')).toBe(false);
  });
  it('falls back to the account id when the name is absent', async () => {
    const ratings = [{ userId: '55629071', pluginId: 'test.nginx', stars: 5, body: 'Great', version: '1.0.0', updatedAt: 'now' }];
    await mount(ratings);
    const texts = renderer!.root.findAllByProps({ 'data-component': 'text' });
    expect(texts.some((node) => node.props.children === '55629071')).toBe(true);
  });
  it('formats RFC3339Nano review timestamps into readable YYYY-MM-DD HH:mm', async () => {
    const formatted = formatMarketTimestamp('2026-10-30T03:25:26.483497Z');
    expect(formatted).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(formatted).not.toContain('T');
    expect(formatted).not.toContain('Z');
    expect(formatMarketTimestamp('now')).toBe('now');
    await mount([{ userId: 'u1', userName: 'Syngnat', pluginId: 'test.ssh', stars: 5, body: 'OK', version: '0.1.1', updatedAt: '2026-10-30T03:25:26.483497Z' }]);
    const meta = renderer!.root.findByProps({ className: 'market-detail-rating-meta' });
    const rendered = Array.isArray(meta.props.children) ? meta.props.children.join('') : String(meta.props.children);
    expect(rendered).toContain(formatted);
    expect(rendered).not.toContain('.483497Z');
  });

  it('formats space-separated and timezone-less nanosecond timestamps cleanly', () => {
    expect(formatMarketTimestamp('2026-10-30 03:25:26.483497Z')).toBe(
      formatMarketTimestamp('2026-10-30T03:25:26.483497Z'),
    );
    expect(formatMarketTimestamp('2026-10-30 03:25:26.483497+08:00')).toBe(
      formatMarketTimestamp('2026-10-30T03:25:26.483497+08:00'),
    );
    expect(formatMarketTimestamp('2026-10-30 03:25:26.483497123')).toBe('2026-10-30 03:25');
    expect(formatMarketTimestamp('2026-10-30T03:25:26.483497123')).toBe('2026-10-30 03:25');
    expect(formatMarketTimestamp('2026-12-31 09:00')).toBe('2026-12-31 09:00');
  });
});
