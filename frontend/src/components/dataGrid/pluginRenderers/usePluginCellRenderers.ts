import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PLUGIN_LIFECYCLE_EVENT } from '../../../plugins/events';
import type { JSONValue, PluginStatus } from '../../../plugins/types';

export const DATAGRID_CELL_RENDERERS_PERMISSION = 'ui.datagrid-renderers';

export interface PluginCellRendererSpec {
  id: string;
  title: string;
  command: string;
  description?: string;
  formatHints?: string[];
}

export interface ResolvedPluginCellRenderer {
  key: string;
  pluginId: string;
  pluginName: string;
  generation: number;
  renderer: PluginCellRendererSpec;
}

export interface CellRendererPluginBridge {
  list: () => Promise<PluginStatus[]>;
  invoke: (id: string, command: string, args: JSONValue) => Promise<JSONValue>;
}

export interface NormalizedDecodedCellOutput {
  kind: 'key-value' | 'json' | 'text';
  entries: { key: string; value: string }[];
  formattedText: string;
}

function decodeRendererSpec(raw: unknown): PluginCellRendererSpec | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const id = typeof record.id === 'string' ? record.id.trim() : '';
  const title = typeof record.title === 'string' ? record.title.trim() : '';
  const command = typeof record.command === 'string' ? record.command.trim() : '';
  if (!id || !title || !command) return null;
  const description = typeof record.description === 'string' ? record.description.trim() : undefined;
  const formatHints = Array.isArray(record.formatHints)
    ? record.formatHints.filter((hint): hint is string => typeof hint === 'string' && hint.trim().length > 0)
    : undefined;
  return { id, title, command, description, formatHints };
}

export function collectPluginCellRenderers(
  plugins: readonly PluginStatus[],
  revoked?: ReadonlySet<string>,
): ResolvedPluginCellRenderer[] {
  const list: ResolvedPluginCellRenderer[] = [];
  for (const plugin of plugins) {
    const pluginId = plugin.manifest?.id ?? '';
    const permissions = plugin.manifest?.permissions ?? [];
    if (
      !pluginId
      || plugin.state !== 'running'
      || !plugin.desiredEnabled
      || plugin.manifestDegraded
      || revoked?.has(pluginId)
      || !permissions.includes(DATAGRID_CELL_RENDERERS_PERMISSION)
    ) {
      continue;
    }
    const rawContributes = (plugin.manifest.contributes ?? {}) as { dataGridCellRenderers?: unknown };
    if (!Array.isArray(rawContributes.dataGridCellRenderers)) continue;
    for (const candidate of rawContributes.dataGridCellRenderers) {
      const renderer = decodeRendererSpec(candidate);
      if (!renderer) continue;
      list.push({
        key: `${pluginId}:${renderer.id}`,
        pluginId,
        pluginName: plugin.manifest.name || pluginId,
        generation: plugin.generation,
        renderer,
      });
    }
  }
  return list.sort((left, right) => {
    const pluginDiff = left.pluginName.localeCompare(right.pluginName);
    if (pluginDiff !== 0) return pluginDiff;
    return left.renderer.title.localeCompare(right.renderer.title);
  });
}

function stringifyScalarOrNested(value: JSONValue): string {
  if (value === null) return 'null';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

export function normalizeDecodedCellOutput(result: JSONValue): NormalizedDecodedCellOutput {
  if (typeof result === 'string') {
    return { kind: 'text', entries: [], formattedText: result };
  }
  if (result === null || typeof result === 'number' || typeof result === 'boolean') {
    return { kind: 'text', entries: [], formattedText: String(result) };
  }
  if (Array.isArray(result)) {
    return {
      kind: 'json',
      entries: [],
      formattedText: JSON.stringify(result, null, 2),
    };
  }
  const record = result as Record<string, JSONValue>;
  if (typeof record.decodedText === 'string' && Object.keys(record).length === 1) {
    return { kind: 'text', entries: [], formattedText: record.decodedText };
  }
  const keys = Object.keys(record);
  const allSimpleEntries =
    keys.length > 0
    && keys.length <= 32
    && keys.every((key) => {
      const val = record[key];
      return val === null || typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean';
    });
  const formattedText = JSON.stringify(record, null, 2);
  if (allSimpleEntries) {
    return {
      kind: 'key-value',
      entries: keys.map((key) => ({ key, value: stringifyScalarOrNested(record[key]) })),
      formattedText,
    };
  }
  return {
    kind: 'json',
    entries: [],
    formattedText,
  };
}

async function resolveDefaultBridge(): Promise<CellRendererPluginBridge> {
  const mod = await import('../../../plugins/api');
  return mod.pluginAPI;
}

export function usePluginCellRenderers(bridgeOverride?: CellRendererPluginBridge) {
  const [plugins, setPlugins] = useState<PluginStatus[]>([]);
  const aliveRef = useRef(true);
  const reloadSeqRef = useRef(0);
  const bridgeRef = useRef(bridgeOverride);
  bridgeRef.current = bridgeOverride;

  const reload = useCallback(async () => {
    const seq = ++reloadSeqRef.current;
    try {
      const bridge = bridgeRef.current ?? (await resolveDefaultBridge());
      const items = await bridge.list();
      if (aliveRef.current && seq === reloadSeqRef.current) {
        const next = Array.isArray(items) ? items : [];
        setPlugins((prev) => (prev.length === 0 && next.length === 0 ? prev : next));
      }
    } catch {
      if (aliveRef.current && seq === reloadSeqRef.current) {
        setPlugins((prev) => (prev.length === 0 ? prev : []));
      }
    }
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    void reload();
    const targetWindow = typeof window !== 'undefined' ? window : null;
    if (!targetWindow || typeof targetWindow.addEventListener !== 'function') {
      return () => {
        aliveRef.current = false;
        reloadSeqRef.current += 1;
      };
    }
    const onLifecycle = () => {
      void reload();
    };
    targetWindow.addEventListener(PLUGIN_LIFECYCLE_EVENT, onLifecycle);
    targetWindow.addEventListener('focus', onLifecycle);
    return () => {
      aliveRef.current = false;
      reloadSeqRef.current += 1;
      targetWindow.removeEventListener(PLUGIN_LIFECYCLE_EVENT, onLifecycle);
      targetWindow.removeEventListener('focus', onLifecycle);
    };
  }, [reload]);

  const invokeRenderer = useCallback(
    async (
      entry: ResolvedPluginCellRenderer,
      payload: {
        columnName: string;
        rawValue: string;
        formatHint: string;
        dbType?: string;
        tableName?: string;
      },
    ): Promise<JSONValue> => {
      const bridge = bridgeRef.current ?? (await resolveDefaultBridge());
      return bridge.invoke(entry.pluginId, entry.renderer.command, {
        columnName: payload.columnName,
        rawValue: payload.rawValue,
        formatHint: payload.formatHint,
        dbType: payload.dbType ?? '',
        tableName: payload.tableName ?? '',
      });
    },
    [],
  );

  const renderers = useMemo(() => collectPluginCellRenderers(plugins), [plugins]);
  return { renderers, reload, invokeRenderer };
}
