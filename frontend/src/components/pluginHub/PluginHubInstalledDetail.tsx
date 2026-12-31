import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button } from 'antd';
import { CheckCircleFilled, CopyOutlined } from '@ant-design/icons';
import { useI18n } from '../../i18n/provider';
import type { PluginStatus } from '../../plugins/types';
import type { PluginManagerState } from '../../plugins/usePluginManager';
import type { InstalledPluginUpdate } from '../../pluginMarket/installedPluginUpdates';
import { copyDiagnosticText } from '../pluginManager/PluginInspectorPane';
import { PluginCommandsPanel } from '../pluginManager/PluginCommandsPanel';
import { PluginPageList } from '../pluginManager/PluginPageList';
import { extractManifestCapabilityItems } from './pluginHubTypes';
import {
  InstalledDetailHeader,
  InstalledOverviewTab,
  InstalledSecurityTab,
  type InstalledDetailTab,
} from './PluginHubInstalledTabs';

interface Props {
  plugin: PluginStatus;
  manager: PluginManagerState;
  logoSources?: string[];
  update?: InstalledPluginUpdate;
  updateDisabled: boolean;
  onStartUpgrade: (candidate: InstalledPluginUpdate) => void;
}

function useInstalledDetailControls(plugin: PluginStatus, manager: PluginManagerState) {
  const id = plugin.manifest.id;
  const [restartingPluginId, setRestartingPluginId] = useState<string | null>(null);
  const [pendingReenableIds, setPendingReenableIds] = useState<string[]>([]);
  const [copiedError, setCopiedError] = useState(false);
  const mountedRef = useRef(true);
  const currentIdRef = useRef(id);
  currentIdRef.current = id;
  const copiedErrorTimerRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);

  const clearCopiedErrorTimer = useCallback(() => {
    if (copiedErrorTimerRef.current !== null) {
      globalThis.clearTimeout(copiedErrorTimerRef.current);
      copiedErrorTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearCopiedErrorTimer();
    };
  }, [clearCopiedErrorTimer]);

  useEffect(() => {
    clearCopiedErrorTimer();
    setCopiedError(false);
  }, [clearCopiedErrorTimer, id]);

  useEffect(() => {
    const readyIds = pendingReenableIds.filter((targetId) => !manager.busy[targetId]);
    if (readyIds.length === 0) return;
    setPendingReenableIds((prev) => prev.filter((item) => !readyIds.includes(item)));

    for (const targetId of readyIds) {
      const target = manager.plugins.find((item) => item.manifest.id === targetId);
      const disableSucceeded = Boolean(
        target
        && !manager.error
        && !target.desiredEnabled
        && manager.revoked.has(targetId)
        && target.state !== 'running'
        && target.state !== 'starting',
      );
      if (!disableSucceeded) {
        setRestartingPluginId((prev) => (prev === targetId ? null : prev));
        continue;
      }
      void Promise.resolve(manager.setEnabled(targetId, true)).finally(() => {
        if (mountedRef.current) {
          setRestartingPluginId((prev) => (prev === targetId ? null : prev));
        }
      });
    }
  }, [manager, pendingReenableIds]);

  const restarting = restartingPluginId === id;

  const handleSmoothRestart = useCallback(async (canSmoothRestart: boolean) => {
    if (!canSmoothRestart || restarting) return;
    const targetId = id;
    setRestartingPluginId(targetId);
    try {
      await manager.setEnabled(targetId, false);
      if (mountedRef.current) {
        setPendingReenableIds((prev) => (prev.includes(targetId) ? prev : [...prev, targetId]));
      }
    } catch {
      if (mountedRef.current) {
        setRestartingPluginId((prev) => (prev === targetId ? null : prev));
      }
    }
  }, [id, manager, restarting]);

  const handleCopyError = useCallback(async () => {
    if (!plugin.lastError) return;
    const targetId = id;
    const copied = await copyDiagnosticText(`[${targetId}@${plugin.manifest.version} gen#${plugin.generation}] ${plugin.lastError}`);
    if (!copied || !mountedRef.current || currentIdRef.current !== targetId) return;
    clearCopiedErrorTimer();
    setCopiedError(true);
    copiedErrorTimerRef.current = globalThis.setTimeout(() => {
      copiedErrorTimerRef.current = null;
      if (mountedRef.current && currentIdRef.current === targetId) {
        setCopiedError(false);
      }
    }, 1800);
  }, [clearCopiedErrorTimer, id, plugin.generation, plugin.lastError, plugin.manifest.version]);

  return { restarting, copiedError, handleSmoothRestart, handleCopyError };
}

export function PluginHubInstalledDetail({
  plugin,
  manager,
  logoSources,
  update,
  updateDisabled,
  onStartUpgrade,
}: Props) {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<InstalledDetailTab>('overview');
  const id = plugin.manifest.id;
  const { restarting, copiedError, handleSmoothRestart, handleCopyError } = useInstalledDetailControls(plugin, manager);

  useEffect(() => {
    setActiveTab('overview');
  }, [id]);

  const active = plugin.state === 'running' && plugin.desiredEnabled && !manager.revoked.has(id);
  const webRuntime = manager.runtime.webRuntime === true;
  const hasPages = (plugin.manifest.contributes?.pages?.length ?? 0) > 0;
  const enabled = plugin.desiredEnabled;
  const degraded = Boolean(plugin.manifestDegraded);
  const busy = Boolean(manager.busy[id]);
  const allowed = manager.runtime.managementAllowed;
  const safeMode = manager.runtime.safeMode;
  const canDisable = allowed && !degraded;
  const canEnable = allowed && !safeMode && !busy && !degraded && plugin.state !== 'running' && plugin.state !== 'starting';
  const toggleDisabled = restarting || (enabled ? !canDisable : !canEnable);
  const showSmoothRestart = allowed && !safeMode && !degraded && (enabled || restarting);
  const canSmoothRestart = showSmoothRestart && !busy && enabled;
  const isQuarantined = degraded || manager.revoked.has(id) || safeMode || plugin.state === 'blocked';
  const capabilities = extractManifestCapabilityItems(plugin.manifest);
  const permissionsCount = plugin.manifest.permissions?.length ?? 0;

  return (
    <div className="gn-plugin-hub-detail" key={id} data-testid="plugin-hub-installed-detail">
      <InstalledDetailHeader
        plugin={plugin}
        logoSources={logoSources}
        update={update}
        updateDisabled={updateDisabled}
        enabled={enabled}
        busy={busy}
        allowed={allowed}
        restarting={restarting}
        toggleDisabled={toggleDisabled}
        showSmoothRestart={showSmoothRestart}
        canSmoothRestart={canSmoothRestart}
        activeTab={activeTab}
        capabilitiesCount={capabilities.length}
        permissionsCount={permissionsCount}
        onStartUpgrade={onStartUpgrade}
        onToggleEnabled={() => void manager.setEnabled(id, !enabled)}
        onSmoothRestart={() => void handleSmoothRestart(canSmoothRestart)}
        onRemove={() => void manager.remove(id, false)}
        onSelectTab={setActiveTab}
      />

      <div className="gn-plugin-hub-detail-scroll">
        {degraded && (
          <div className="gn-plugin-hub-stage-alert">
            <Alert showIcon type="warning" message={t('plugin.card.manifest_incompatible')} description={t('plugin.card.manifest_incompatible_hint')} />
          </div>
        )}
        {plugin.lastError && (
          <div className="gn-plugin-hub-stage-alert">
            <Alert
              showIcon
              type="error"
              message={t('plugin.card.last_error')}
              description={plugin.lastError}
              action={
                <Button size="small" data-testid="plugin-hub-copy-error" icon={copiedError ? <CheckCircleFilled /> : <CopyOutlined />} onClick={() => void handleCopyError()}>
                  {copiedError ? t('plugin.inspector.error_copied') : t('plugin.inspector.copy_error')}
                </Button>
              }
            />
          </div>
        )}

        <div key={activeTab} className="gn-plugin-hub-tab-stage">
          {activeTab === 'overview' && (
            <InstalledOverviewTab plugin={plugin} update={update} active={active} allowed={allowed} webRuntime={webRuntime} hasPages={hasPages} />
          )}
          {activeTab === 'security' && (
            <InstalledSecurityTab plugin={plugin} isQuarantined={isQuarantined} />
          )}
          {activeTab === 'commands' && (
            <div className="gn-plugin-hub-single-col">
              <section className="gn-plugin-hub-card">
                <PluginCommandsPanel plugin={plugin} allowed={active && allowed} webRuntime={webRuntime} />
              </section>
              {hasPages && (
                <section className="gn-plugin-hub-card">
                  <PluginPageList plugin={plugin} active={active} managementAllowed={allowed} webRuntime={webRuntime} />
                </section>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
