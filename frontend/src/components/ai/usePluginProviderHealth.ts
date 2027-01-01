import { useCallback, useEffect, useRef, useState } from 'react';

export type PluginProviderLatencyTier = 'fast' | 'medium' | 'slow' | 'probing';

export interface PluginProviderHealth {
  online: boolean;
  probing: boolean;
  reachable: boolean | null;
  latencyMs: number | null;
  latencyTier: PluginProviderLatencyTier;
  probedHost: string;
  viaProxy: boolean;
  error: string;
  reprobe: () => void;
}

interface BackendEndpointLatency {
  host?: string;
  port?: number;
  latencyMs?: number;
  reachable?: boolean;
  samples?: number;
  probedHost?: string;
  viaProxy?: boolean;
  error?: string;
}

interface BackendAppLatencyBridge {
  ProbeAIProviderEndpointLatency?: (rawURL: string) => Promise<BackendEndpointLatency>;
  ForceProbeAIProviderEndpointLatency?: (rawURL: string) => Promise<BackendEndpointLatency>;
}

const getEndpointLatencyProbe = (force: boolean): BackendAppLatencyBridge['ProbeAIProviderEndpointLatency'] => {
  if (typeof window === 'undefined') return undefined;
  const goWindow = window as unknown as { go?: { app?: { App?: BackendAppLatencyBridge } } };
  const app = goWindow.go?.app?.App;
  if (force && typeof app?.ForceProbeAIProviderEndpointLatency === 'function') {
    return app.ForceProbeAIProviderEndpointLatency;
  }
  return typeof app?.ProbeAIProviderEndpointLatency === 'function'
    ? app.ProbeAIProviderEndpointLatency
    : undefined;
};

const normalizeProbeURL = (raw?: string): string => {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  return /^https?:\/\/[^/\s]+/i.test(trimmed) ? trimmed : '';
};

export function resolvePluginProviderLatencyTier(input: {
  online: boolean;
  probing: boolean;
  reachable: boolean | null;
  latencyMs: number | null;
}): PluginProviderLatencyTier {
  if (!input.online) return 'slow';
  if (input.probing) return 'probing';
  if (input.reachable === false) return 'slow';
  if (input.latencyMs === null || input.latencyMs <= 0) return 'fast';
  if (input.latencyMs <= 500) return 'fast';
  if (input.latencyMs <= 1200) return 'medium';
  return 'slow';
}

const URL_CHANGE_DEBOUNCE_MS = 280;

export function usePluginProviderHealth(
  pluginId: string | undefined,
  available: boolean,
  endpointUrl?: string,
): PluginProviderHealth {
  const targetUrl = normalizeProbeURL(endpointUrl);
  const [probing, setProbing] = useState(false);
  const [reachable, setReachable] = useState<boolean | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [probedHost, setProbedHost] = useState('');
  const [viaProxy, setViaProxy] = useState(false);
  const [error, setError] = useState('');
  const [probeNonce, setProbeNonce] = useState(0);
  const seqRef = useRef(0);
  const probingRef = useRef(false);
  const forceNextProbeRef = useRef(false);
  const lastProbedRef = useRef<{ pluginId: string; url: string }>({ pluginId: '', url: '' });

  const reprobe = useCallback(() => {
    if (probingRef.current) return;
    forceNextProbeRef.current = true;
    setProbeNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    seqRef.current += 1;
    const seq = seqRef.current;
    const forceProbe = forceNextProbeRef.current;
    forceNextProbeRef.current = false;

    if (!pluginId || !available || !targetUrl) {
      probingRef.current = false;
      setProbing(false);
      setReachable(null);
      setLatencyMs(null);
      setProbedHost('');
      setViaProxy(false);
      setError('');
      lastProbedRef.current = { pluginId: '', url: '' };
      return undefined;
    }

    const probeFn = getEndpointLatencyProbe(forceProbe);
    if (!probeFn) {
      probingRef.current = false;
      setProbing(false);
      setReachable(null);
      setLatencyMs(null);
      setProbedHost('');
      setViaProxy(false);
      setError('');
      return undefined;
    }

    const prev = lastProbedRef.current;
    const isSamePluginUrlEdit = Boolean(prev.pluginId === pluginId && prev.url && prev.url !== targetUrl);
    const isTargetChanged = prev.pluginId !== pluginId || prev.url !== targetUrl;
    if (isTargetChanged) {
      setReachable(null);
      setLatencyMs(null);
      setProbedHost('');
      setViaProxy(false);
      setError('');
    }
    const delayMs = !forceProbe && isSamePluginUrlEdit ? URL_CHANGE_DEBOUNCE_MS : 0;

    const runProbe = () => {
      if (seq !== seqRef.current) return;
      lastProbedRef.current = { pluginId, url: targetUrl };
      probingRef.current = true;
      setProbing(true);
      void probeFn(targetUrl)
        .then((res) => {
          if (seq !== seqRef.current) return;
          const ok = Boolean(res?.reachable);
          const rawMs = Number(res?.latencyMs);
          setReachable(ok);
          setLatencyMs(ok && Number.isFinite(rawMs) && rawMs > 0 ? Math.trunc(rawMs) : null);
          setProbedHost(String(res?.probedHost || res?.host || ''));
          setViaProxy(Boolean(res?.viaProxy));
          setError(ok ? '' : String(res?.error || '').trim());
          probingRef.current = false;
          setProbing(false);
        })
        .catch((err: unknown) => {
          if (seq !== seqRef.current) return;
          setReachable(false);
          setLatencyMs(null);
          setProbedHost('');
          setViaProxy(false);
          setError(err instanceof Error ? err.message : '');
          probingRef.current = false;
          setProbing(false);
        });
    };

    if (delayMs > 0) {
      const timer = setTimeout(runProbe, delayMs);
      return () => {
        seqRef.current += 1;
        probingRef.current = false;
        clearTimeout(timer);
      };
    }

    runProbe();
    return () => {
      seqRef.current += 1;
      probingRef.current = false;
    };
  }, [pluginId, available, targetUrl, probeNonce]);

  const online = available && (probing || reachable !== false);
  const effectiveLatencyMs = available && reachable !== false ? latencyMs : null;
  const latencyTier = resolvePluginProviderLatencyTier({
    online,
    probing: available && probing,
    reachable,
    latencyMs: effectiveLatencyMs,
  });

  return {
    online,
    probing: available && probing,
    reachable,
    latencyMs: effectiveLatencyMs,
    latencyTier,
    probedHost,
    viaProxy,
    error,
    reprobe,
  };
}
