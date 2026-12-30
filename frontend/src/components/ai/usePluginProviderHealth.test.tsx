// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  resolvePluginProviderLatencyTier,
  usePluginProviderHealth,
  type PluginProviderHealth,
} from './usePluginProviderHealth';

describe('usePluginProviderHealth & mirror-aligned latency tiers', () => {
  let container: HTMLDivElement;
  let root: Root;
  let latest: PluginProviderHealth | null = null;
  const probeMock = vi.fn();

  function ProbeHarness({
    pluginId,
    available,
    endpointUrl,
  }: {
    pluginId?: string;
    available: boolean;
    endpointUrl?: string;
  }) {
    latest = usePluginProviderHealth(pluginId, available, endpointUrl);
    return null;
  }

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    probeMock.mockReset();
    (window as unknown as { go?: unknown }).go = {
      app: { App: { ProbeAIProviderEndpointLatency: probeMock } },
    };
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    latest = null;
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    delete (window as unknown as { go?: unknown }).go;
    vi.unstubAllGlobals();
  });

  it('classifies latency into fast, medium, slow, and probing tiers matching mirror probing', () => {
    expect(resolvePluginProviderLatencyTier({ online: true, probing: true, reachable: null, latencyMs: null })).toBe('probing');
    expect(resolvePluginProviderLatencyTier({ online: true, probing: false, reachable: true, latencyMs: 120 })).toBe('fast');
    expect(resolvePluginProviderLatencyTier({ online: true, probing: false, reachable: true, latencyMs: 500 })).toBe('fast');
    expect(resolvePluginProviderLatencyTier({ online: true, probing: false, reachable: true, latencyMs: 501 })).toBe('medium');
    expect(resolvePluginProviderLatencyTier({ online: true, probing: false, reachable: true, latencyMs: 1200 })).toBe('medium');
    expect(resolvePluginProviderLatencyTier({ online: true, probing: false, reachable: true, latencyMs: 1201 })).toBe('slow');
    expect(resolvePluginProviderLatencyTier({ online: true, probing: false, reachable: false, latencyMs: null })).toBe('slow');
    expect(resolvePluginProviderLatencyTier({ online: false, probing: false, reachable: false, latencyMs: null })).toBe('slow');
  });

  it('probes the endpoint via Go httptrace bridge and supports manual reprobe', async () => {
    probeMock.mockResolvedValueOnce({
      host: 'a6api.cc',
      port: 443,
      latencyMs: 96,
      reachable: true,
      samples: 3,
    });

    await act(async () => {
      root.render(
        <ProbeHarness pluginId="com.gonavi.a6api-ai" available endpointUrl="https://a6api.cc/v1" />,
      );
    });

    expect(probeMock).toHaveBeenCalledWith('https://a6api.cc/v1');
    expect(latest).toMatchObject({
      online: true,
      probing: false,
      reachable: true,
      latencyMs: 96,
      latencyTier: 'fast',
      probedHost: 'a6api.cc',
    });

    probeMock.mockResolvedValueOnce({
      host: 'a6api.cc',
      port: 443,
      latencyMs: 680,
      reachable: true,
      samples: 3,
    });

    await act(async () => {
      latest!.reprobe();
    });

    expect(probeMock).toHaveBeenCalledTimes(2);
    expect(latest).toMatchObject({
      online: true,
      latencyMs: 680,
      latencyTier: 'medium',
    });
  });

  it('marks unreachable endpoints as slow and offline cleanly', async () => {
    probeMock.mockResolvedValueOnce({
      host: 'bad.invalid',
      port: 443,
      latencyMs: -1,
      reachable: false,
      error: 'timeout',
    });

    await act(async () => {
      root.render(
        <ProbeHarness pluginId="com.gonavi.a6api-ai" available endpointUrl="https://bad.invalid/v1" />,
      );
    });

    expect(latest).toMatchObject({
      online: false,
      probing: false,
      reachable: false,
      latencyMs: null,
      latencyTier: 'slow',
    });
  });

  it('prevents concurrent reprobe storms while probing and clears stale host metadata on failure', async () => {
    let resolveFirst!: (value: unknown) => void;
    probeMock.mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }));

    await act(async () => {
      root.render(
        <ProbeHarness pluginId="com.gonavi.a6api-ai" available endpointUrl="https://a6api.cc/v1" />,
      );
    });

    expect(latest?.probing).toBe(true);
    await act(async () => {
      latest!.reprobe();
      latest!.reprobe();
    });
    expect(probeMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveFirst({ host: 'a6api.cc', port: 443, latencyMs: 88, reachable: true, samples: 3 });
    });
    expect(latest?.probedHost).toBe('a6api.cc');

    probeMock.mockRejectedValueOnce(new Error('network error'));
    await act(async () => {
      latest!.reprobe();
    });
    expect(latest).toMatchObject({
      online: false,
      reachable: false,
      latencyMs: null,
      probedHost: '',
      viaProxy: false,
    });
  });

  it('routes manual reprobe through ForceProbeAIProviderEndpointLatency to bypass TTL cache', async () => {
    const forceMock = vi.fn().mockResolvedValueOnce({
      host: 'a6api.cc',
      port: 443,
      latencyMs: 52,
      reachable: true,
      samples: 3,
    });
    probeMock.mockResolvedValueOnce({
      host: 'a6api.cc',
      port: 443,
      latencyMs: 140,
      reachable: true,
      samples: 3,
    });
    (window as unknown as { go?: unknown }).go = {
      app: {
        App: {
          ProbeAIProviderEndpointLatency: probeMock,
          ForceProbeAIProviderEndpointLatency: forceMock,
        },
      },
    };

    await act(async () => {
      root.render(
        <ProbeHarness pluginId="com.gonavi.a6api-ai" available endpointUrl="https://a6api.cc/v1" />,
      );
    });
    expect(probeMock).toHaveBeenCalledTimes(1);
    expect(forceMock).not.toHaveBeenCalled();

    await act(async () => {
      latest!.reprobe();
    });
    expect(forceMock).toHaveBeenCalledWith('https://a6api.cc/v1');
    expect(latest?.latencyMs).toBe(52);
  });
});
