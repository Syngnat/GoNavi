import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PLUGIN_LIFECYCLE_EVENT } from '../../../plugins/events';
import type { JSONValue, PluginStatus } from '../../../plugins/types';

export const QUERY_EDITOR_ACTIONS_PERMISSION = 'ui.editor-actions';

export type PluginQueryEditorManifestMode = 'replace-selection' | 'inspect-result';

export interface PluginQueryEditorActionSpec {
  id: string;
  title: string;
  command: string;
  description?: string;
  dialects?: string[];
  requireSelection?: boolean;
  mode?: PluginQueryEditorManifestMode;
}

export interface ResolvedPluginQueryEditorAction {
  key: string;
  pluginId: string;
  pluginName: string;
  generation: number;
  action: PluginQueryEditorActionSpec;
}

export interface QueryEditorPluginBridge {
  list: () => Promise<PluginStatus[]>;
  invoke: (id: string, command: string, args: JSONValue) => Promise<JSONValue>;
}

export interface SqlDiffLine {
  type: 'same' | 'remove' | 'add';
  text: string;
}

export type ParsedQueryEditorActionOutput =
  | {
      kind: 'replacement';
      replacementSql: string;
      mode: 'replace-selection' | 'replace-sql';
      summary: string;
    }
  | {
      kind: 'diagnostic';
      formattedText: string;
    };

function normalizeDialectToken(dialect: string | undefined): string {
  const raw = (dialect ?? '').trim().toLowerCase();
  if (!raw) return '';
  if (raw === 'postgres' || raw === 'pgsql') return 'postgresql';
  if (raw === 'mssql') return 'sqlserver';
  if (raw === 'es') return 'elasticsearch';
  return raw;
}

export function matchesQueryEditorActionDialect(
  declaredDialects: readonly string[] | undefined,
  currentDialect: string | undefined,
): boolean {
  if (!declaredDialects || declaredDialects.length === 0) return true;
  const normalizedTarget = normalizeDialectToken(currentDialect);
  if (!normalizedTarget) return false;
  for (const item of declaredDialects) {
    if (normalizeDialectToken(item) === normalizedTarget) {
      return true;
    }
  }
  return false;
}

function decodeActionSpec(raw: unknown): PluginQueryEditorActionSpec | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const id = typeof record.id === 'string' ? record.id.trim() : '';
  const title = typeof record.title === 'string' ? record.title.trim() : '';
  const command = typeof record.command === 'string' ? record.command.trim() : '';
  if (!id || !title || !command) return null;
  if (
    record.mode !== undefined
    && record.mode !== null
    && record.mode !== 'replace-selection'
    && record.mode !== 'inspect-result'
  ) {
    return null;
  }
  const description = typeof record.description === 'string' ? record.description.trim() : undefined;
  const dialects = Array.isArray(record.dialects)
    ? record.dialects.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
    : undefined;
  const requireSelection = typeof record.requireSelection === 'boolean' ? record.requireSelection : undefined;
  const mode: PluginQueryEditorManifestMode | undefined =
    record.mode === 'replace-selection' || record.mode === 'inspect-result'
      ? record.mode
      : undefined;
  return { id, title, command, description, dialects, requireSelection, mode };
}

export function collectPluginQueryEditorActions(
  plugins: readonly PluginStatus[],
  currentDialect?: string,
  revoked?: ReadonlySet<string>,
): ResolvedPluginQueryEditorAction[] {
  const collected: ResolvedPluginQueryEditorAction[] = [];
  for (const plugin of plugins) {
    const pluginId = plugin.manifest?.id ?? '';
    const permissions = plugin.manifest?.permissions ?? [];
    if (
      !pluginId
      || plugin.state !== 'running'
      || !plugin.desiredEnabled
      || plugin.manifestDegraded
      || revoked?.has(pluginId)
      || !permissions.includes(QUERY_EDITOR_ACTIONS_PERMISSION)
    ) {
      continue;
    }
    const rawContributes = (plugin.manifest.contributes ?? {}) as { queryEditorActions?: unknown };
    if (!Array.isArray(rawContributes.queryEditorActions)) continue;
    for (const candidate of rawContributes.queryEditorActions) {
      const action = decodeActionSpec(candidate);
      if (!action || !matchesQueryEditorActionDialect(action.dialects, currentDialect)) continue;
      collected.push({
        key: `${pluginId}:${action.id}`,
        pluginId,
        pluginName: plugin.manifest.name || pluginId,
        generation: plugin.generation,
        action,
      });
    }
  }
  return collected.sort((left, right) => {
    const pluginDiff = left.pluginName.localeCompare(right.pluginName);
    if (pluginDiff !== 0) return pluginDiff;
    return left.action.title.localeCompare(right.action.title);
  });
}

export function parsePluginQueryEditorOutput(
  result: JSONValue,
  declaredMode?: PluginQueryEditorManifestMode,
): ParsedQueryEditorActionOutput {
  if (result && typeof result === 'object' && !Array.isArray(result)) {
    const record = result as Record<string, JSONValue>;
    if (typeof record.replacementSql === 'string') {
      const mode: 'replace-selection' | 'replace-sql' =
        record.mode === 'replace-selection'
          ? 'replace-selection'
          : record.mode === 'replace-sql'
            ? 'replace-sql'
            : declaredMode === 'replace-selection'
              ? 'replace-selection'
              : 'replace-sql';
      const summary = typeof record.message === 'string' ? record.message : '';
      return {
        kind: 'replacement',
        replacementSql: record.replacementSql,
        mode,
        summary,
      };
    }
  }
  if (declaredMode === 'replace-selection' && typeof result === 'string') {
    return {
      kind: 'replacement',
      replacementSql: result,
      mode: 'replace-selection',
      summary: '',
    };
  }
  if (typeof result === 'string') {
    return { kind: 'diagnostic', formattedText: result };
  }
  return {
    kind: 'diagnostic',
    formattedText: JSON.stringify(result, null, 2) ?? 'null',
  };
}

export function buildSqlLineDiff(beforeSql: string, afterSql: string): SqlDiffLine[] {
  const beforeLines = beforeSql.split('\n');
  const afterLines = afterSql.split('\n');
  if (beforeLines.length * afterLines.length > 40000) {
    return [
      ...beforeLines.map((text): SqlDiffLine => ({ type: 'remove', text })),
      ...afterLines.map((text): SqlDiffLine => ({ type: 'add', text })),
    ];
  }
  const rows = beforeLines.length;
  const cols = afterLines.length;
  const dp: number[][] = Array.from({ length: rows + 1 }, () => Array<number>(cols + 1).fill(0));
  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = cols - 1; j >= 0; j -= 1) {
      dp[i][j] =
        beforeLines[i] === afterLines[j]
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const diff: SqlDiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < rows && j < cols) {
    if (beforeLines[i] === afterLines[j]) {
      diff.push({ type: 'same', text: beforeLines[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      diff.push({ type: 'remove', text: beforeLines[i] });
      i += 1;
    } else {
      diff.push({ type: 'add', text: afterLines[j] });
      j += 1;
    }
  }
  while (i < rows) {
    diff.push({ type: 'remove', text: beforeLines[i] });
    i += 1;
  }
  while (j < cols) {
    diff.push({ type: 'add', text: afterLines[j] });
    j += 1;
  }
  return diff;
}

async function resolveDefaultBridge(): Promise<QueryEditorPluginBridge> {
  const mod = await import('../../../plugins/api');
  return mod.pluginAPI;
}

export function usePluginQueryEditorActions(
  dialect: string | undefined,
  bridgeOverride?: QueryEditorPluginBridge,
) {
  const [plugins, setPlugins] = useState<PluginStatus[]>([]);
  const aliveRef = useRef(true);
  const reloadSeqRef = useRef(0);
  const bridgeRef = useRef(bridgeOverride);
  bridgeRef.current = bridgeOverride;

  const reload = useCallback(async () => {
    const seq = ++reloadSeqRef.current;
    try {
      const bridge = bridgeRef.current ?? (await resolveDefaultBridge());
      const list = await bridge.list();
      if (aliveRef.current && seq === reloadSeqRef.current) {
        const next = Array.isArray(list) ? list : [];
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

  const invokeAction = useCallback(
    async (
      entry: ResolvedPluginQueryEditorAction,
      payload: { dialect: string; sql: string; selectedSql: string; readOnly: boolean },
    ): Promise<JSONValue> => {
      const bridge = bridgeRef.current ?? (await resolveDefaultBridge());
      return bridge.invoke(entry.pluginId, entry.action.command, payload);
    },
    [],
  );

  const actions = useMemo(
    () => collectPluginQueryEditorActions(plugins, dialect),
    [plugins, dialect],
  );
  return { actions, reload, invokeAction };
}
