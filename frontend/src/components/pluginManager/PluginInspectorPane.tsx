import { useEffect, useRef, useState } from 'react';
import { Button, Tag, Typography } from 'antd';
import { useI18n } from '../../i18n/provider';
import type { PluginManifest, PluginStatus } from '../../plugins/types';
import type { PluginManagerState } from '../../plugins/usePluginManager';
import { pluginStateTag } from '../../plugins/pluginStateTag';
import { pluginPermissionText } from '../../plugins/permissionLabel';
import { publicPluginCommands } from '../../plugins/dataSource/reservedCommands';
import { PluginCommandsPanel } from './PluginCommandsPanel';
import { PluginWindowAction } from './PluginWindowAction';
import { PluginDataSourceSummary } from './PluginDataSourceSummary';
import { PluginAIProviderSummary } from './PluginAIProviderSummary';
import { PluginExporterSummary } from './PluginExporterSummary';
import { PluginSkillSummary } from './PluginSkillSummary';
import { PluginPageList } from './PluginPageList';

interface NamedContribution {
  id?: string;
  name?: string;
  title?: string;
}

interface WorkbenchExtensionContributes {
  queryEditorActions?: readonly NamedContribution[];
  dataGridCellRenderers?: readonly NamedContribution[];
  statusBarWidgets?: readonly NamedContribution[];
}

export const SENSITIVE_HOST_PERMISSIONS = new Set<string>([
  'host.connections.credentials',
  'ui.html-panel',
  'host.schema.write',
  'host.ai.providers.write',
  'host.appearance.write',
  'system.open-external',
  'host.files',
]);

const ISOLATION_CHECKPOINTS: readonly string[] = [
  'host.connections.credentials',
  'host.schema.write',
  'ui.html-panel',
  'ui.editor-actions',
  'ui.datagrid-renderers',
  'system.open-external',
  'host.files',
];

function readNamedItems(list: readonly NamedContribution[] | undefined): string[] {
  if (!Array.isArray(list)) return [];
  return list
    .map((entry) => (entry?.title ?? entry?.name ?? entry?.id ?? '').trim())
    .filter((value) => value.length > 0);
}

interface CapabilityRow {
  key: string;
  label: string;
  items: string[];
}

function buildCapabilityRows(
  manifest: PluginManifest,
  t: (key: string, params?: Record<string, string | number>) => string,
): CapabilityRow[] {
  const contributes = manifest.contributes;
  const workbench = (contributes ?? {}) as WorkbenchExtensionContributes;
  const pages = readNamedItems(contributes?.pages);
  if (manifest.window) {
    pages.push(manifest.window.title?.trim() || manifest.window.entry);
  }
  const editorAndGrid = [
    ...readNamedItems(workbench.queryEditorActions),
    ...readNamedItems(workbench.dataGridCellRenderers),
    ...readNamedItems(workbench.statusBarWidgets),
    ...readNamedItems(contributes?.connectionActions),
  ];
  return [
    { key: 'datasources', label: t('plugin.inspector.cap.datasources', { defaultValue: 'Data Sources' }), items: readNamedItems(contributes?.dataSources) },
    { key: 'aiProviders', label: t('plugin.inspector.cap.ai_providers', { defaultValue: 'AI Providers' }), items: readNamedItems(contributes?.aiProviders) },
    { key: 'skills', label: t('plugin.inspector.cap.skills', { defaultValue: 'Skills' }), items: readNamedItems(contributes?.skills) },
    { key: 'exporters', label: t('plugin.inspector.cap.exporters', { defaultValue: 'Exporters' }), items: readNamedItems(contributes?.exporters) },
    { key: 'pages', label: t('plugin.inspector.cap.pages', { defaultValue: 'Pages & Windows' }), items: pages },
    { key: 'commands', label: t('plugin.inspector.cap.commands', { defaultValue: 'Commands' }), items: readNamedItems(publicPluginCommands(manifest)) },
    { key: 'workbenchSlots', label: t('plugin.inspector.cap.workbench_slots', { defaultValue: 'Editor & Grid Slots' }), items: editorAndGrid },
  ];
}

export async function copyDiagnosticText(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

function InspectorMatrices({
  plugin,
  isQuarantined,
}: {
  plugin: PluginStatus;
  isQuarantined: boolean;
}) {
  const { t } = useI18n();
  const permissions = plugin.manifest.permissions ?? [];
  const grantedSet = new Set(permissions);
  const isolatedBoundaries = isQuarantined
    ? Array.from(new Set([...ISOLATION_CHECKPOINTS, ...permissions]))
    : ISOLATION_CHECKPOINTS.filter((boundary) => !grantedSet.has(boundary));
  const capabilityRows = buildCapabilityRows(plugin.manifest, t);

  return (
    <>
      <section className="plugin-inspector-section" data-testid="plugin-capability-matrix">
        <strong className="plugin-inspector-section-title">
          {t('plugin.inspector.capability_matrix', { defaultValue: 'Capability Contribution Matrix' })}
        </strong>
        <div className="plugin-capability-grid">
          {capabilityRows.map((row) => (
            <div
              key={row.key}
              className="plugin-capability-cell"
              data-capability={row.key}
              data-active={row.items.length > 0 ? 'true' : undefined}
            >
              <div className="plugin-capability-cell-head">
                <span>{row.label}</span>
                <span className="plugin-capability-count">{row.items.length}</span>
              </div>
              {row.items.length > 0 && (
                <div className="plugin-capability-items">
                  {row.items.slice(0, 4).map((item) => (
                    <code key={item}>{item}</code>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      <section className="plugin-inspector-section" data-testid="plugin-security-matrix">
        <strong className="plugin-inspector-section-title">
          {t('plugin.inspector.security_matrix', { defaultValue: 'Security & Permission Transparency' })}
        </strong>
        <div className="plugin-security-columns">
          <div className="plugin-security-box" data-scope="granted">
            <span className="plugin-security-box-label">
              {t('plugin.inspector.permissions_granted', {
                count: isQuarantined ? 0 : permissions.length,
                defaultValue: 'Granted Capabilities ({{count}})',
              })}
            </span>
            {!isQuarantined && permissions.length > 0 ? (
              <div className="plugin-permissions">
                {permissions.map((permission) => (
                  <Tag
                    key={permission}
                    data-sensitive={SENSITIVE_HOST_PERMISSIONS.has(permission) ? 'true' : undefined}
                  >
                    {pluginPermissionText(permission, t, plugin.manifest.permissionNotes?.[permission])}
                  </Tag>
                ))}
              </div>
            ) : (
              <span className="plugin-security-empty">{t('plugin.install.no_permissions')}</span>
            )}
          </div>
          <div className="plugin-security-box" data-scope="isolated">
            <span className="plugin-security-box-label">
              {t('plugin.inspector.permissions_isolated', {
                count: isolatedBoundaries.length,
                defaultValue: 'Isolated Boundaries ({{count}})',
              })}
            </span>
            <div className="plugin-isolated-chips">
              {isolatedBoundaries.map((boundary) => (
                <code key={boundary} className="plugin-isolated-chip">
                  {boundary}
                </code>
              ))}
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

interface Props {
  plugin: PluginStatus;
  manager: PluginManagerState;
  active: boolean;
  webRuntime: boolean;
  update?: { version: string; sourceLabel: string };
  onOpenWindow: () => void;
}

export function PluginInspectorPane({ plugin, manager, active, webRuntime, update, onOpenWindow }: Props) {
  const { t } = useI18n();
  const [restarting, setRestarting] = useState(false);
  const [copiedError, setCopiedError] = useState(false);
  const mountedRef = useRef(true);
  const copySeqRef = useRef(0);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const id = plugin.manifest.id;

  useEffect(() => {
    copySeqRef.current += 1;
    setCopiedError(false);
    if (copiedTimerRef.current !== null) {
      globalThis.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  }, [plugin.lastError]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      copySeqRef.current += 1;
      if (copiedTimerRef.current !== null) globalThis.clearTimeout(copiedTimerRef.current);
    };
  }, []);
  const stateTag = pluginStateTag(plugin.state, plugin.desiredEnabled);
  const isQuarantined =
    Boolean(plugin.manifestDegraded)
    || manager.revoked.has(id)
    || manager.runtime.safeMode
    || plugin.state === 'blocked';
  const canSmoothRestart =
    manager.runtime.managementAllowed
    && !manager.runtime.safeMode
    && !manager.busy[id]
    && !plugin.manifestDegraded
    && plugin.desiredEnabled;

  const handleSmoothRestart = async () => {
    if (!canSmoothRestart || restarting) return;
    setRestarting(true);
    try {
      await manager.setEnabled(id, false);
      await manager.setEnabled(id, true);
    } finally {
      setRestarting(false);
    }
  };

  const handleCopyDiagnostic = async () => {
    if (!plugin.lastError) return;
    const seq = ++copySeqRef.current;
    const diagnostic = `[${id}@${plugin.manifest.version} gen#${plugin.generation}] ${plugin.lastError}`;
    const ok = await copyDiagnosticText(diagnostic);
    if (!ok || !mountedRef.current || seq !== copySeqRef.current) return;
    if (copiedTimerRef.current !== null) globalThis.clearTimeout(copiedTimerRef.current);
    setCopiedError(true);
    copiedTimerRef.current = globalThis.setTimeout(() => {
      copiedTimerRef.current = null;
      if (mountedRef.current && seq === copySeqRef.current) setCopiedError(false);
    }, 2000);
  };

  return (
    <div className="plugin-card-details" data-testid="plugin-inspector-pane">
      <section className="plugin-inspector-runtime-bar">
        <div className="plugin-inspector-runtime-badges">
          <span
            className="plugin-live-status-badge"
            data-state={stateTag.key}
            data-pulse={plugin.state === 'running' || plugin.state === 'starting' ? 'true' : undefined}
          >
            <span className="plugin-live-status-dot" aria-hidden="true" />
            <span>{t('plugin.state.' + stateTag.key)}</span>
          </span>
          <span className="plugin-generation-chip" data-testid="plugin-generation-badge">
            {t('plugin.inspector.generation', { generation: plugin.generation, defaultValue: 'Gen #{{generation}}' })}
          </span>
          {plugin.digest && (
            <code className="plugin-digest-chip" title={plugin.digest}>
              {plugin.digest.slice(0, 12)}
            </code>
          )}
        </div>
        <Button size="small" disabled={!canSmoothRestart || restarting} onClick={() => void handleSmoothRestart()}>
          {t('plugin.action.smooth_restart', { defaultValue: 'Smooth Restart' })}
        </Button>
      </section>

      {plugin.manifest.description && <Typography.Paragraph type="secondary">{plugin.manifest.description}</Typography.Paragraph>}
      {update && <p className="plugin-update-source">{t('plugin.update.source', { source: update.sourceLabel })}</p>}

      {plugin.lastError && (
        <section className="plugin-inspector-error-box" data-testid="plugin-inspector-error">
          <div className="plugin-inspector-error-head">
            <strong>{t('plugin.card.last_error')}</strong>
            <button type="button" className="plugin-error-copy-btn" data-testid="plugin-inspector-copy-error" onClick={() => void handleCopyDiagnostic()}>
              {copiedError ? t('plugin.inspector.error_copied', { defaultValue: 'Copied' }) : t('plugin.inspector.copy_error', { defaultValue: 'Copy Diagnostics' })}
            </button>
          </div>
          <code className="plugin-break">{plugin.lastError}</code>
        </section>
      )}

      <InspectorMatrices plugin={plugin} isQuarantined={isQuarantined} />
      <PluginDataSourceSummary manifest={plugin.manifest} />
      <PluginAIProviderSummary manifest={plugin.manifest} />
      <PluginExporterSummary manifest={plugin.manifest} />
      <PluginSkillSummary manifest={plugin.manifest} />
      <PluginPageList plugin={plugin} active={active} managementAllowed={manager.runtime.managementAllowed} webRuntime={webRuntime} />
      {plugin.manifest.window && !webRuntime && <PluginWindowAction disabled={!active || !manager.runtime.managementAllowed} onOpen={onOpenWindow} />}
      {publicPluginCommands(plugin.manifest).length > 0 && <PluginCommandsPanel key={id + ':' + plugin.generation} plugin={plugin} allowed={manager.runtime.managementAllowed} webRuntime={webRuntime} />}
    </div>
  );
}
