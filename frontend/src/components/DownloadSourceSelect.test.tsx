// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, create } from 'react-test-renderer';
import { Select } from 'antd';

import { t } from '../i18n';
import {
  DOWNLOAD_SOURCE_LATENCY_TTL_MS,
  invalidateDownloadSourceLatencies,
  resetDownloadSourceLatencyStoreForTest,
} from '../hooks/useDownloadSourceLatencies';
import { DOWNLOAD_SOURCE_CHANGED_EVENT } from '../utils/driverManagerTab';
import DownloadSourceSelect, {
  DOWNLOAD_SOURCE_META,
  resolveDownloadSourceMeta,
} from './DownloadSourceSelect';

vi.mock('../i18n/provider', () => ({
  useI18n: () => ({ t }),
}));

const LOCALES = ['de-DE', 'en-US', 'ja-JP', 'ru-RU', 'zh-CN', 'zh-TW'];

const textContent = (node: any): string => {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map((item) => textContent(item)).join('');
  return textContent(node.children || []);
};

const renderSelect = (props: Partial<React.ComponentProps<typeof DownloadSourceSelect>> = {}) => {
  const onChange = vi.fn();
  let renderer!: ReturnType<typeof create>;
  act(() => {
    renderer = create(
      <DownloadSourceSelect value="bero" darkMode={false} onChange={onChange} {...props} />,
    );
  });
  return { renderer, onChange, select: renderer.root.findByType(Select as any) };
};

describe('DownloadSourceSelect', () => {
  afterEach(() => {
    resetDownloadSourceLatencyStoreForTest();
    delete (window as any).go;
  });

  it('covers aliyun / bero / github with i18n text in every locale', () => {
    expect(DOWNLOAD_SOURCE_META.map((item) => item.id)).toEqual(['aliyun', 'bero', 'github']);

    for (const locale of LOCALES) {
      const messages = JSON.parse(readFileSync(
        fileURLToPath(new globalThis.URL(`../../../shared/i18n/${locale}.json`, import.meta.url)),
        'utf8',
      )) as Record<string, string>;
      expect(messages['app.download_source.latency.timeout'], `${locale} timeout`).toBeTruthy();
      expect(messages['app.download_source.latency.direct'], `${locale} direct`).toBeTruthy();
      expect(messages['app.download_source.latency.via_proxy'], `${locale} via proxy`).toBeTruthy();
      for (const source of DOWNLOAD_SOURCE_META) {
        for (const key of [source.labelKey, source.descKey, source.guideKey, source.tagKey]) {
          expect(messages[key], `${locale} ${key}`).toBeTruthy();
        }
      }
    }
  });

  it('falls back to the default source for blank or unknown values and ignores case', () => {
    expect(resolveDownloadSourceMeta(undefined).id).toBe('aliyun');
    expect(resolveDownloadSourceMeta('').id).toBe('aliyun');
    expect(resolveDownloadSourceMeta('onie').id).toBe('aliyun');
    expect(resolveDownloadSourceMeta('cst').id).toBe('aliyun');
    expect(resolveDownloadSourceMeta('mystery').id).toBe('aliyun');
    expect(resolveDownloadSourceMeta(' GitHub ').id).toBe('github');
    expect(resolveDownloadSourceMeta('BERO').id).toBe('bero');
    expect(resolveDownloadSourceMeta('ALIYUN').id).toBe('aliyun');
  });

  it('shows the current source and forwards the chosen one to onChange', () => {
    const { renderer, onChange, select } = renderSelect({ value: 'github' });

    expect(select.props.value).toBe('github');
    expect(textContent(renderer.toJSON())).toContain(t('app.download_source.option.github'));
    expect(select.props.options.map((item: { value: string }) => item.value)).toEqual([
      'aliyun',
      'bero',
      'github',
    ]);

    act(() => {
      select.props.onChange('bero');
    });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('bero');
  });

  it('disables the select while a save is in flight so clicks cannot race', () => {
    expect(renderSelect({ saving: false }).select.props.disabled).toBe(false);
    expect(renderSelect({ saving: true }).select.props.disabled).toBe(true);
  });

  it('renders name, tag and an info icon per option; the icon never selects the option', () => {
    const { select } = renderSelect();

    for (const source of DOWNLOAD_SOURCE_META) {
      let optionRenderer!: ReturnType<typeof create>;
      act(() => {
        optionRenderer = create(select.props.optionRender({ value: source.id }));
      });
      const text = textContent(optionRenderer.toJSON());
      expect(text).toContain(t(source.labelKey));
      expect(text).toContain(t(source.tagKey));

      const info = optionRenderer.root.findByProps({ className: 'gn-download-source-option-info' });
      expect(info.props['aria-label']).toBe(t(source.guideKey));
      // 冒泡到 rc-select 会被当成选中该项，弹层随之关闭，说明就看不成了。
      const stop = vi.fn();
      info.props.onMouseDown({ stopPropagation: stop });
      info.props.onClick({ stopPropagation: stop });
      expect(stop).toHaveBeenCalledTimes(2);
    }
  });

  it('displays tcping ms in both collapsed label and expanded options, and renders timeout when unreachable', () => {
    const latencies = {
      aliyun: { source: 'aliyun' as const, latencyMs: 28, reachable: true },
      bero: { source: 'bero' as const, latencyMs: 210, reachable: true },
      github: { source: 'github' as const, latencyMs: -1, reachable: false },
    };
    const { select } = renderSelect({ value: 'aliyun', latencies });

    let labelRenderer!: ReturnType<typeof create>;
    act(() => {
      labelRenderer = create(select.props.labelRender());
    });
    expect(textContent(labelRenderer.toJSON())).toContain('28ms');

    const expectedTexts: Record<string, string> = {
      aliyun: '28ms',
      bero: '210ms',
      github: t('app.download_source.latency.timeout'),
    };
    for (const source of DOWNLOAD_SOURCE_META) {
      let optionRenderer!: ReturnType<typeof create>;
      act(() => {
        optionRenderer = create(select.props.optionRender({ value: source.id }));
      });
      expect(textContent(optionRenderer.toJSON())).toContain(expectedTexts[source.id]);
    }
  });

  it('throttles dropdown re-probes within TTL and refreshes once TTL expires while broadcasting auto-switch', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-03T10:00:00Z'));

    const probeMock = vi.fn().mockResolvedValue({
      items: [
        { source: 'aliyun', latencyMs: 120, reachable: true },
        { source: 'bero', latencyMs: 280, reachable: true },
        { source: 'github', latencyMs: 36, reachable: true },
      ],
      fastestSource: 'github',
      activeSource: 'github',
      autoSwitched: true,
      manual: false,
    });
    (window as any).go = {
      app: {
        App: {
          ProbeDownloadSourceLatencies: probeMock,
        },
      },
    };

    const syncedSources: string[] = [];
    const onSourceChanged = (event: Event) => {
      syncedSources.push(String((event as CustomEvent<{ source?: string }>).detail?.source || ''));
    };
    window.addEventListener(DOWNLOAD_SOURCE_CHANGED_EVENT, onSourceChanged);
    try {
      const { select } = renderSelect({ value: 'aliyun' });
      await act(async () => {
        await Promise.resolve();
      });
      expect(probeMock).toHaveBeenCalledTimes(1);
      expect(probeMock).toHaveBeenLastCalledWith(false);
      expect(syncedSources).toContain('github');

      await act(async () => {
        select.props.onOpenChange(true);
        await Promise.resolve();
      });
      expect(probeMock).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(DOWNLOAD_SOURCE_LATENCY_TTL_MS + 1000);
      await act(async () => {
        select.props.onOpenChange(true);
        await Promise.resolve();
      });
      expect(probeMock).toHaveBeenCalledTimes(2);
      expect(probeMock).toHaveBeenLastCalledWith(false);
    } finally {
      window.removeEventListener(DOWNLOAD_SOURCE_CHANGED_EVENT, onSourceChanged);
      vi.useRealTimers();
    }
  });

  it('re-probes immediately after invalidateDownloadSourceLatencies clears the cache', async () => {
    const probeMock = vi.fn().mockResolvedValue({
      items: [
        { source: 'aliyun', latencyMs: 18, reachable: true, viaProxy: false },
        { source: 'bero', latencyMs: 180, reachable: true, viaProxy: false },
        { source: 'github', latencyMs: 260, reachable: true, viaProxy: false },
      ],
      fastestSource: 'aliyun',
      activeSource: 'aliyun',
      autoSwitched: false,
      manual: false,
    });
    (window as any).go = {
      app: {
        App: {
          ProbeDownloadSourceLatencies: probeMock,
        },
      },
    };

    const { select } = renderSelect({ value: 'aliyun' });
    await act(async () => {
      await Promise.resolve();
    });
    expect(probeMock).toHaveBeenCalledTimes(1);

    // Within TTL, reopening dropdown does not re-probe until proxy change invalidates cache.
    await act(async () => {
      select.props.onOpenChange(true);
      await Promise.resolve();
    });
    expect(probeMock).toHaveBeenCalledTimes(1);

    act(() => {
      invalidateDownloadSourceLatencies();
    });

    await act(async () => {
      select.props.onOpenChange(true);
      await Promise.resolve();
    });
    expect(probeMock).toHaveBeenCalledTimes(2);
  });
});
