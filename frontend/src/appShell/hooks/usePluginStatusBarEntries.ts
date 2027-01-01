import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n/provider';
import { openPluginPageTab } from '../../pluginPages/openPluginPageTab';
import { pluginAPI } from '../../plugins/api';
import { PLUGIN_LIFECYCLE_EVENT } from '../../plugins/events';
import type { PluginPage, PluginStatus } from '../../plugins/types';
import { useStore } from '../../store';
import { isWebRuntime } from '../../utils/browserFileTransfer';

export interface PluginStatusBarEntry {
  key: string;
  pluginID: string;
  title: string;
  target: 'page' | 'window';
  pageID?: string;
  pageTitle?: string;
}

export type PluginStatusBarWidgetTone = 'default' | 'info' | 'success' | 'warning' | 'danger';

export interface PluginStatusBarWidgetPayload {
  text: string;
  badge?: string;
  tone: PluginStatusBarWidgetTone;
  tooltip?: string;
}

export interface PluginStatusBarWidgetClickTarget {
  target: 'page' | 'window';
  pageID?: string;
  pageTitle?: string;
}

export interface PluginStatusBarWidgetDescriptor {
  key: string;
  pluginID: string;
  widgetID: string;
  generation: number;
  title?: string;
  command: string;
  refreshMs: number;
  order: number;
  clickTarget: PluginStatusBarWidgetClickTarget | null;
}

export interface PluginStatusBarWidgetEntry extends PluginStatusBarWidgetDescriptor {
  payload: PluginStatusBarWidgetPayload | null;
  revision: number;
}

interface StatusBarWidgetTargetLike {
  type?: string;
  page?: string;
}

interface StatusBarWidgetContributionLike {
  id?: unknown;
  title?: unknown;
  command?: unknown;
  refreshSeconds?: unknown;
  order?: unknown;
  page?: unknown;
  target?: 'page' | 'window' | StatusBarWidgetTargetLike | null;
}

type WidgetStateMap = Record<
  string,
  { payload: PluginStatusBarWidgetPayload | null; revision: number }
>;

const MIN_WIDGET_REFRESH_SECONDS = 5;
const MAX_WIDGET_REFRESH_SECONDS = 3600;
const DEFAULT_WIDGET_REFRESH_SECONDS = 30;
const MAX_LOCAL_ID_LENGTH = 128;
const MAX_WIDGET_TEXT_LENGTH = 80;
const MAX_WIDGET_BADGE_LENGTH = 24;
const MAX_WIDGET_TOOLTIP_LENGTH = 240;

export const clampStatusBarWidgetRefreshSeconds = (value: unknown): number => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return DEFAULT_WIDGET_REFRESH_SECONDS;
  }
  return Math.min(
    MAX_WIDGET_REFRESH_SECONDS,
    Math.max(MIN_WIDGET_REFRESH_SECONDS, Math.round(parsed)),
  );
};

const normalizeBoundedText = (value: unknown, maxLength: number): string =>
  typeof value === 'string' ? value.trim().slice(0, maxLength) : '';

const normalizeWidgetTone = (value: unknown): PluginStatusBarWidgetTone =>
  value === 'info' || value === 'success' || value === 'warning' || value === 'danger'
    ? value
    : 'default';

export const parseStatusBarWidgetPayload = (
  raw: unknown,
  fallbackTitle?: string,
): PluginStatusBarWidgetPayload | null => {
  const safeFallback = normalizeBoundedText(fallbackTitle, MAX_WIDGET_TEXT_LENGTH);
  if (typeof raw === 'string') {
    const text = normalizeBoundedText(raw, MAX_WIDGET_TEXT_LENGTH) || safeFallback;
    return text ? { text, tone: 'default' } : null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return safeFallback ? { text: safeFallback, tone: 'default' } : null;
  }
  const record = raw as Record<string, unknown>;
  const text = normalizeBoundedText(record.text, MAX_WIDGET_TEXT_LENGTH) || safeFallback;
  const badge = normalizeBoundedText(record.badge, MAX_WIDGET_BADGE_LENGTH) || undefined;
  const tooltip = normalizeBoundedText(record.tooltip, MAX_WIDGET_TOOLTIP_LENGTH) || undefined;
  const tone = normalizeWidgetTone(record.tone);
  if (!text && !badge) {
    return null;
  }
  return { text, badge, tone, tooltip };
};

const isPluginRunning = (plugin: PluginStatus): boolean =>
  plugin.desiredEnabled && plugin.state === 'running' && !plugin.manifestDegraded;

const resolveWidgetClickTarget = (
  plugin: PluginStatus,
  widget: StatusBarWidgetContributionLike,
  pages: readonly PluginPage[],
  web: boolean,
): PluginStatusBarWidgetClickTarget | null => {
  const rawTarget = widget.target;
  if (!rawTarget) return null;
  const targetType = typeof rawTarget === 'string' ? rawTarget : rawTarget.type;
  const targetPageId =
    typeof rawTarget === 'object' && typeof rawTarget.page === 'string'
      ? rawTarget.page
      : typeof widget.page === 'string'
        ? widget.page
        : undefined;

  if (targetType === 'window') {
    if (!plugin.manifest.window || web) return null;
    return { target: 'window' };
  }
  if (targetType === 'page' && targetPageId) {
    const page = pages.find((candidate) => candidate.id === targetPageId);
    if (!page) return null;
    return { target: 'page', pageID: page.id, pageTitle: page.title };
  }
  return null;
};

const areClickTargetsEqual = (
  left: PluginStatusBarWidgetClickTarget | null,
  right: PluginStatusBarWidgetClickTarget | null,
): boolean =>
  left === right ||
  (left !== null &&
    right !== null &&
    left.target === right.target &&
    left.pageID === right.pageID &&
    left.pageTitle === right.pageTitle);

const areWidgetDescriptorsEqual = (
  prev: readonly PluginStatusBarWidgetDescriptor[],
  next: readonly PluginStatusBarWidgetDescriptor[],
): boolean =>
  prev.length === next.length &&
  prev.every((item, idx) => {
    const other = next[idx];
    return (
      item.key === other.key &&
      item.pluginID === other.pluginID &&
      item.widgetID === other.widgetID &&
      item.generation === other.generation &&
      item.title === other.title &&
      item.command === other.command &&
      item.refreshMs === other.refreshMs &&
      item.order === other.order &&
      areClickTargetsEqual(item.clickTarget, other.clickTarget)
    );
  });

const collectPluginStatusBarItems = (
  items: readonly PluginStatus[],
  web: boolean,
): {
  entries: PluginStatusBarEntry[];
  widgetDescriptors: PluginStatusBarWidgetDescriptor[];
} => {
  const entries: PluginStatusBarEntry[] = [];
  const widgetDescriptors: PluginStatusBarWidgetDescriptor[] = [];

  for (const plugin of items) {
    if (!isPluginRunning(plugin)) continue;
    const contributes = plugin.manifest.contributes as
      | (NonNullable<PluginStatus['manifest']['contributes']> & {
          statusBarWidgets?: ReadonlyArray<StatusBarWidgetContributionLike>;
        })
      | undefined;
    const pages = contributes?.pages ?? [];
    const navigation = [...(contributes?.navigation ?? [])]
      .filter((item) => item.location === 'statusbar')
      .sort((left, right) => (left.order ?? 0) - (right.order ?? 0));

    for (const item of navigation) {
      if ((item.target ?? 'page') === 'window') {
        if (!plugin.manifest.window || web) continue;
        entries.push({
          key: `${plugin.manifest.id}:${item.id}`,
          pluginID: plugin.manifest.id,
          title: item.title,
          target: 'window',
        });
        continue;
      }
      const page = pages.find((candidate) => candidate.id === item.page);
      if (!page) continue;
      entries.push({
        key: `${plugin.manifest.id}:${item.id}`,
        pluginID: plugin.manifest.id,
        title: item.title,
        target: 'page',
        pageID: page.id,
        pageTitle: page.title,
      });
    }

    const rawWidgets = Array.isArray(contributes?.statusBarWidgets)
      ? contributes.statusBarWidgets
      : [];
    const sortedWidgets = [...rawWidgets].sort(
      (left, right) => (Number(left?.order) || 0) - (Number(right?.order) || 0),
    );
    for (const widget of sortedWidgets) {
      if (!widget || typeof widget !== 'object') continue;
      const widgetID = normalizeBoundedText(widget.id, MAX_LOCAL_ID_LENGTH);
      const command = normalizeBoundedText(widget.command, MAX_LOCAL_ID_LENGTH);
      if (!widgetID || !command) continue;
      widgetDescriptors.push({
        key: `${plugin.manifest.id}:widget:${widgetID}`,
        pluginID: plugin.manifest.id,
        widgetID,
        generation: plugin.generation,
        title: normalizeBoundedText(widget.title, MAX_WIDGET_TEXT_LENGTH) || undefined,
        command,
        refreshMs: clampStatusBarWidgetRefreshSeconds(widget.refreshSeconds) * 1000,
        order: Number(widget.order) || 0,
        clickTarget: resolveWidgetClickTarget(plugin, widget, pages, web),
      });
    }
  }

  return { entries, widgetDescriptors };
};

const isDocumentVisible = (): boolean =>
  typeof document === 'undefined' || document.visibilityState !== 'hidden';

const payloadSignature = (payload: PluginStatusBarWidgetPayload | null): string =>
  payload ? `${payload.text}\u0000${payload.badge ?? ''}\u0000${payload.tone}` : '';

const pruneWidgetStateMap = (
  prev: WidgetStateMap,
  descriptors: readonly PluginStatusBarWidgetDescriptor[],
): WidgetStateMap => {
  if (descriptors.length === 0) {
    return Object.keys(prev).length === 0 ? prev : {};
  }
  const activeKeys = new Set(descriptors.map((item) => item.key));
  let pruned = false;
  const next: WidgetStateMap = {};
  for (const [key, value] of Object.entries(prev)) {
    if (activeKeys.has(key)) {
      next[key] = value;
    } else {
      pruned = true;
    }
  }
  return pruned ? next : prev;
};

function usePolledStatusBarWidgets(
  widgetDescriptors: readonly PluginStatusBarWidgetDescriptor[],
): PluginStatusBarWidgetEntry[] {
  const [widgetStates, setWidgetStates] = useState<WidgetStateMap>({});
  const inFlightTokensRef = useRef<Set<string>>(new Set());
  const pendingFollowUpTokensRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setWidgetStates((prev) => pruneWidgetStateMap(prev, widgetDescriptors));
    if (widgetDescriptors.length === 0) {
      return undefined;
    }
    let disposed = false;

    const pollOne = async (descriptor: PluginStatusBarWidgetDescriptor) => {
      if (disposed || !isDocumentVisible()) return;
      const pollToken = `${descriptor.key}@${descriptor.generation}`;
      if (inFlightTokensRef.current.has(pollToken)) {
        pendingFollowUpTokensRef.current.add(pollToken);
        return;
      }
      inFlightTokensRef.current.add(pollToken);
      try {
        const raw = await pluginAPI.invoke(descriptor.pluginID, descriptor.command, {});
        if (disposed) return;
        const parsed = parseStatusBarWidgetPayload(raw, descriptor.title);
        setWidgetStates((prev) => {
          const current = prev[descriptor.key];
          const prevSig = payloadSignature(current?.payload ?? null);
          const nextSig = payloadSignature(parsed);
          if (current && prevSig === nextSig && current.payload?.tooltip === parsed?.tooltip) {
            return prev;
          }
          const nextRevision =
            current && current.payload !== null && prevSig !== nextSig
              ? current.revision + 1
              : current?.revision ?? 0;
          return { ...prev, [descriptor.key]: { payload: parsed, revision: nextRevision } };
        });
      } catch {
        // Keep last known widget payload when an individual poll fails.
      } finally {
        inFlightTokensRef.current.delete(pollToken);
        if (!disposed && pendingFollowUpTokensRef.current.delete(pollToken)) {
          void pollOne(descriptor);
        }
      }
    };

    const pollAllVisible = () => {
      if (!isDocumentVisible()) return;
      for (const descriptor of widgetDescriptors) {
        void pollOne(descriptor);
      }
    };

    pollAllVisible();
    const timers = widgetDescriptors.map((descriptor) =>
      globalThis.setInterval(() => {
        void pollOne(descriptor);
      }, descriptor.refreshMs),
    );
    const handleVisibilityChange = () => {
      if (isDocumentVisible()) pollAllVisible();
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      disposed = true;
      for (const timer of timers) {
        globalThis.clearInterval(timer);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [widgetDescriptors]);

  return widgetDescriptors
    .map((descriptor) => {
      const state = widgetStates[descriptor.key];
      const fallbackPayload =
        state === undefined && descriptor.title
          ? { text: descriptor.title, tone: 'default' as const }
          : null;
      return {
        ...descriptor,
        payload: state ? state.payload : fallbackPayload,
        revision: state?.revision ?? 0,
      };
    })
    .filter((widget) => widget.payload !== null);
}

export function usePluginStatusBarEntries() {
  const { language } = useI18n();
  const theme = useStore((state) => state.theme);
  const [entries, setEntries] = useState<PluginStatusBarEntry[]>([]);
  const [widgetDescriptors, setWidgetDescriptors] = useState<PluginStatusBarWidgetDescriptor[]>([]);
  const mountedRef = useRef(true);
  const refreshSeqRef = useRef(0);
  const web = isWebRuntime();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    const requestSeq = ++refreshSeqRef.current;
    try {
      const [items, runtime] = await Promise.all([pluginAPI.list(), pluginAPI.runtimeInfo()]);
      if (!mountedRef.current || requestSeq !== refreshSeqRef.current) return;
      if (runtime.safeMode || !runtime.managementAllowed) {
        setEntries([]);
        setWidgetDescriptors((prev) => (prev.length === 0 ? prev : []));
        return;
      }
      const collected = collectPluginStatusBarItems(items, web);
      setEntries(collected.entries);
      setWidgetDescriptors((prev) =>
        areWidgetDescriptorsEqual(prev, collected.widgetDescriptors)
          ? prev
          : collected.widgetDescriptors,
      );
    } catch {
      if (!mountedRef.current || requestSeq !== refreshSeqRef.current) return;
      setEntries([]);
      setWidgetDescriptors((prev) => (prev.length === 0 ? prev : []));
    }
  }, [web]);

  useEffect(() => {
    void refresh();
    if (typeof window === 'undefined') return undefined;
    const onRefreshSignal = () => {
      void refresh();
    };
    window.addEventListener('focus', onRefreshSignal);
    window.addEventListener(PLUGIN_LIFECYCLE_EVENT, onRefreshSignal);
    return () => {
      window.removeEventListener('focus', onRefreshSignal);
      window.removeEventListener(PLUGIN_LIFECYCLE_EVENT, onRefreshSignal);
    };
  }, [refresh]);

  const widgets = usePolledStatusBarWidgets(widgetDescriptors);

  const open = useCallback(
    async (entry: PluginStatusBarEntry) => {
      if (entry.target === 'page' && entry.pageID) {
        openPluginPageTab({
          pluginID: entry.pluginID,
          pageID: entry.pageID,
          title: entry.pageTitle || entry.title,
        });
        return;
      }
      try {
        await pluginAPI.openWindow(entry.pluginID, language, theme);
      } catch {
        // The plugin manager reports window failures; the status bar stays quiet.
      }
    },
    [language, theme],
  );

  const openWidget = useCallback(
    async (widget: PluginStatusBarWidgetEntry) => {
      const clickTarget = widget.clickTarget;
      if (!clickTarget) return;
      if (clickTarget.target === 'page' && clickTarget.pageID) {
        openPluginPageTab({
          pluginID: widget.pluginID,
          pageID: clickTarget.pageID,
          title: clickTarget.pageTitle || widget.title || widget.payload?.text || widget.widgetID,
        });
        return;
      }
      try {
        await pluginAPI.openWindow(widget.pluginID, language, theme);
      } catch {
        // The plugin manager reports window failures; the status bar stays quiet.
      }
    },
    [language, theme],
  );

  return { entries, widgets, open, openWidget };
}
