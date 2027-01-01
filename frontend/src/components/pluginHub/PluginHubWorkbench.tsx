import { useCallback, useEffect, useMemo, useState } from 'react';
import { useI18n } from '../../i18n/provider';
import { usePluginManager } from '../../plugins/usePluginManager';
import { notifyPluginLifecycle } from '../../plugins/events';
import { useMarketSources } from '../../pluginMarket/useMarketSources';
import { useInstalledPluginUpdates } from '../../pluginMarket/useInstalledPluginUpdates';
import { useInstalledPluginIconSources } from '../../pluginMarket/useInstalledPluginIconSources';
import { MarketSourceSettings } from '../../pluginMarket/MarketSourceSettings';
import type { InstalledPluginUpdate } from '../../pluginMarket/installedPluginUpdates';
import { isWebRuntime } from '../../utils/browserFileTransfer';
import {
  peekPendingPluginInstall,
  subscribePluginInstallDeeplink,
} from '../pluginManager/pluginInstallDeeplink';
import { PluginHubMarketRail } from './PluginHubMarketRail';
import { PluginHubInstalledRail } from './PluginHubInstalledRail';
import type {
  MarketPluginSelection,
  PluginHubMode,
  PluginHubReviewSession,
} from './pluginHubTypes';
import {
  buildUpgradeReviewSession,
  PluginHubRailFooter,
  PluginHubRailModeSwitch,
  PluginHubStageContent,
} from './PluginHubWorkbenchParts';
import './pluginHubRail.css';
import './pluginHubDetail.css';
import './pluginHubReview.css';
import './pluginHubLiquidGlass.css';

function usePluginHubWorkbenchState() {
  const manager = usePluginManager();
  const marketSources = useMarketSources();
  const [mode, setMode] = useState<PluginHubMode>('market');
  const [marketRefresh, setMarketRefresh] = useState(0);
  const [marketSelection, setMarketSelection] = useState<MarketPluginSelection | null>(null);
  const [installedSelectedId, setInstalledSelectedId] = useState<string | null>(null);
  const [reviewSession, setReviewSession] = useState<PluginHubReviewSession | null>(null);
  const [queuedSafeUpdateIds, setQueuedSafeUpdateIds] = useState<string[]>([]);
  const [localInstallOpen, setLocalInstallOpen] = useState(false);
  const [sourcesModalOpen, setSourcesModalOpen] = useState(false);

  const updates = useInstalledPluginUpdates(manager.plugins, true);
  const marketLogos = useInstalledPluginIconSources(manager.plugins, updates.sources, mode === 'installed');

  const installedMaps = useMemo(() => {
    const versions = new Map<string, string>();
    const permissions = new Map<string, readonly string[]>();
    const manifests = new Map<string, typeof manager.plugins[number]['manifest']>();
    const ids = new Set<string>();
    for (const plugin of manager.plugins) {
      versions.set(plugin.manifest.id, plugin.manifest.version);
      permissions.set(plugin.manifest.id, plugin.manifest.permissions ?? []);
      manifests.set(plugin.manifest.id, plugin.manifest);
      ids.add(plugin.manifest.id);
    }
    return { versions, permissions, manifests, ids };
  }, [manager.plugins]);

  // Open local install stage automatically when a gonavi:// install deeplink arrives.
  useEffect(() => {
    if (!manager.runtime.managementAllowed) return undefined;
    if (peekPendingPluginInstall()) { setReviewSession(null); setLocalInstallOpen(true); }
    return subscribePluginInstallDeeplink(() => { setReviewSession(null); setLocalInstallOpen(true); });
  }, [manager.runtime.managementAllowed]);

  // Keep selected installed plugin valid as list loads or changes.
  useEffect(() => {
    if (manager.plugins.length === 0) { setInstalledSelectedId(null); return; }
    if (!installedSelectedId || !manager.plugins.some((item) => item.manifest.id === installedSelectedId)) {
      setInstalledSelectedId(manager.plugins[0].manifest.id);
    }
  }, [installedSelectedId, manager.plugins]);

  // Clear market selection/review if its market source is disabled or removed.
  useEffect(() => {
    const isAvailable = (sourceId: string) =>
      marketSources.sources.some((source) => source.enabled && source.sourceId === sourceId);
    if (marketSelection && !isAvailable(marketSelection.source.sourceId)) setMarketSelection(null);
    if (reviewSession && !isAvailable(reviewSession.source.sourceId)) {
      setReviewSession(null);
      setQueuedSafeUpdateIds([]);
    }
  }, [marketSelection, marketSources.sources, reviewSession]);

  // Advance batch safe-update queue or close review when the target version finishes installing.
  useEffect(() => {
    if (!reviewSession) return;
    const current = manager.plugins.find((item) => item.manifest.id === reviewSession.request.id);
    if (!current || current.manifest.version !== reviewSession.request.version) return;
    const nextIdx = queuedSafeUpdateIds.findIndex((candidateId) => {
      const candidate = updates.updates.get(candidateId);
      const target = manager.plugins.find((item) => item.manifest.id === candidateId);
      return Boolean(candidate?.plugin.artifact && target && target.manifest.version === candidate.installedVersion);
    });
    if (nextIdx >= 0) {
      const nextCandidate = updates.updates.get(queuedSafeUpdateIds[nextIdx])!;
      const nextSession = buildUpgradeReviewSession(nextCandidate, installedMaps.permissions.get(nextCandidate.plugin.id));
      if (nextSession) {
        setInstalledSelectedId(nextCandidate.plugin.id);
        setReviewSession(nextSession);
        setQueuedSafeUpdateIds(queuedSafeUpdateIds.slice(nextIdx + 1));
        return;
      }
    }
    setReviewSession(null);
    setQueuedSafeUpdateIds([]);
  }, [installedMaps.permissions, manager.plugins, queuedSafeUpdateIds, reviewSession, updates.updates]);

  const handleInstalledChanged = useCallback(() => {
    void manager.refresh();
    void updates.reload();
    notifyPluginLifecycle();
  }, [manager, updates]);

  const handleStartUpgradeCandidate = useCallback((candidate: InstalledPluginUpdate, queueIds: string[] = []) => {
    const nextSession = buildUpgradeReviewSession(candidate, installedMaps.permissions.get(candidate.plugin.id));
    if (!nextSession) return;
    setLocalInstallOpen(false);
    setInstalledSelectedId(candidate.plugin.id);
    setQueuedSafeUpdateIds(queueIds);
    setReviewSession(nextSession);
  }, [installedMaps.permissions]);

  return {
    manager, marketSources, updates, marketLogos, installedMaps,
    mode, setMode, marketRefresh, setMarketRefresh,
    marketSelection, setMarketSelection, installedSelectedId, setInstalledSelectedId,
    reviewSession, setReviewSession, setQueuedSafeUpdateIds,
    localInstallOpen, setLocalInstallOpen, sourcesModalOpen, setSourcesModalOpen,
    handleInstalledChanged, handleStartUpgradeCandidate,
  };
}

export function PluginHubWorkbench() {
  const { t } = useI18n();
  const state = usePluginHubWorkbenchState();
  const { manager, marketSources, updates, installedMaps } = state;

  const selectedInstalledPlugin = manager.plugins.find((item) => item.manifest.id === state.installedSelectedId) ?? null;
  const enabledSourceCount = marketSources.sources.filter((source) => source.enabled).length;

  return (
    <div className="gn-plugin-hub" data-testid="plugin-hub-workbench">
      <aside className="gn-plugin-hub-rail" aria-label={t('plugin.manager.title')}>
        <PluginHubRailModeSwitch
          mode={state.mode}
          installedCount={manager.plugins.length}
          updateCount={updates.updates.size}
          onSelectMode={(next) => { state.setMode(next); state.setLocalInstallOpen(false); state.setReviewSession(null); }}
        />

        <div key={state.mode} className="gn-plugin-hub-rail-stage" data-switch-dir={state.mode === 'installed' ? 'right' : 'left'}>
          {state.mode === 'market' ? (
            <PluginHubMarketRail
              sources={marketSources.sources}
              sourcesLoading={marketSources.loading}
              sourcesBusy={marketSources.busy}
              sourcesError={marketSources.error}
              revision={marketSources.revision + state.marketRefresh}
              installed={installedMaps.versions}
              selected={state.marketSelection}
              onSelect={(next) => { state.setMarketSelection(next); state.setLocalInstallOpen(false); state.setReviewSession(null); }}
              onRefresh={() => { void marketSources.refresh(); state.setMarketRefresh((v) => v + 1); }}
            />
          ) : (
            <PluginHubInstalledRail
              manager={manager}
              updates={updates.updates}
              updatesLoading={updates.loading}
              updatesFailed={updates.failed}
              marketLogos={state.marketLogos}
              selectedId={state.installedSelectedId}
              onSelect={(id) => { state.setInstalledSelectedId(id); state.setLocalInstallOpen(false); state.setReviewSession(null); }}
              onOpenMarket={() => state.setMode('market')}
              onCheckUpdates={() => void updates.reload()}
              onRefresh={() => { void manager.refresh(); void updates.reload(); }}
              onStartBatchSafeUpdate={(safeList) => {
                if (!manager.runtime.managementAllowed || updates.loading || safeList.length === 0) return;
                state.handleStartUpgradeCandidate(safeList[0], safeList.slice(1).map((item) => item.plugin.id));
              }}
            />
          )}
        </div>

        <PluginHubRailFooter
          mode={state.mode}
          localInstallOpen={state.localInstallOpen}
          sourcesLoading={marketSources.loading}
          enabledSourceCount={enabledSourceCount}
          webRuntime={isWebRuntime()}
          onOpenLocalInstall={() => { state.setReviewSession(null); state.setLocalInstallOpen(true); }}
          onOpenSources={() => state.setSourcesModalOpen(true)}
        />
      </aside>

      <PluginHubStageContent
        mode={state.mode}
        manager={manager}
        reviewSession={state.reviewSession}
        localInstallOpen={state.localInstallOpen}
        marketSelection={state.marketSelection}
        selectedInstalledPlugin={selectedInstalledPlugin}
        installedIds={installedMaps.ids}
        installedVersionMap={installedMaps.versions}
        installedPermissionsMap={installedMaps.permissions}
        installedManifestMap={installedMaps.manifests}
        marketLogos={state.marketLogos}
        updatesMap={updates.updates}
        updatesLoading={updates.loading}
        onCancelReview={() => { state.setReviewSession(null); state.setQueuedSafeUpdateIds([]); }}
        onCloseLocalInstall={() => state.setLocalInstallOpen(false)}
        onInstalledChanged={state.handleInstalledChanged}
        onStartMarketReview={(request, plugin) => {
          if (!state.marketSelection) return;
          state.setQueuedSafeUpdateIds([]);
          state.setReviewSession({
            request,
            plugin,
            source: state.marketSelection.source,
            installedVersion: installedMaps.versions.get(plugin.id),
            installedPermissions: installedMaps.permissions.get(plugin.id),
            returnTo: 'market',
          });
        }}
        onManageInstalled={(pluginId) => { state.setInstalledSelectedId(pluginId); state.setMode('installed'); }}
        onStartUpgradeCandidate={(candidate) => state.handleStartUpgradeCandidate(candidate)}
        onOpenMarket={() => state.setMode('market')}
      />

      {state.sourcesModalOpen && (
        <MarketSourceSettings
          manager={marketSources}
          allowed={manager.runtime.managementAllowed}
          onClose={() => state.setSourcesModalOpen(false)}
        />
      )}
    </div>
  );
}
