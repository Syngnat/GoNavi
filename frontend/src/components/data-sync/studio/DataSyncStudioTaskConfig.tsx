import React, { useEffect, useRef, useState } from 'react';

import { isWebRPCAbortError } from '../../../utils/webRpc';
import { repairCompareTargetObjects } from '../dataSyncCompareTargets';
import type { DataSyncWorkbenchGateway } from '../gateway';
import {
  autoMatchDataSyncFields,
  buildDataSyncMappingsFromSelection,
  clearDataSyncTargetModeExplicitMarks,
  createDataSyncTableMapping,
  migrationAllowTargetCreate,
  repairMigrationTargetModes,
  type DataSyncConnectionTreeItem,
  type DataSyncDeliveryPolicy,
  type DataSyncFieldMetadata,
  type DataSyncRouteCapability,
  type DataSyncTableMapping,
  type DataSyncTaskDefinition,
} from '../model';
import { normalizeName } from '../mappingTable/dataSyncMappingStatus';
import { type TaskPatchUpdater, updateMapping } from '../taskEditor/taskEditorModel';
import type { DataSyncWorkbenchTranslate } from '../text';
import { useDataSyncObjects } from '../useDataSyncMetadata';
import { DataSyncCdcReadinessBanner } from './DataSyncCdcReadinessBanner';
import { DataSyncStudioObjectList } from './DataSyncStudioObjectList';
import { DataSyncStudioPipelineBar } from './DataSyncStudioPipelineBar';
import { DataSyncStudioTableInspector } from './DataSyncStudioTableInspector';

export interface DataSyncStudioTaskConfigProps {
  task: DataSyncTaskDefinition;
  gateway: DataSyncWorkbenchGateway;
  connectionTree?: DataSyncConnectionTreeItem[];
  capability: DataSyncRouteCapability;
  syncStarting?: boolean;
  t: DataSyncWorkbenchTranslate;
  onPatch: (patch: TaskPatchUpdater) => void;
  onCopySql?: (sql: string) => Promise<boolean> | void;
  onReprobeCapability?: () => void;
  onCreateHistorySync?: () => void;
}

const MAPPING_PROBE_CONCURRENCY = 6;

// Unified single-screen Page 1 Task Config workbench (no multi-step wizard, no preflight ceremony).
export const DataSyncStudioTaskConfig: React.FC<DataSyncStudioTaskConfigProps> = ({
  task,
  gateway,
  connectionTree = [],
  capability,
  syncStarting = false,
  t,
  onPatch,
  onCopySql,
  onReprobeCapability,
  onCreateHistorySync,
}) => {
  const sourceObjects = useDataSyncObjects(gateway, task.source, task.kind !== 'querySink');
  const targetObjects = useDataSyncObjects(gateway, task.target, true);
  const currentTaskRef = useRef(task);
  currentTaskRef.current = task;
  const syncStartingRef = useRef(syncStarting);
  syncStartingRef.current = syncStarting;
  const userSelectedTargetModeIdsRef = useRef<Set<string>>(new Set());
  const mappingProbeEpochRef = useRef(0);
  const mappingProbeAbortRef = useRef<AbortController | null>(null);
  const [mappingProbeRunning, setMappingProbeRunning] = useState(false);
  const [selectedMappingId, setSelectedMappingId] = useState(task.mappings[0]?.id || '');

  const endpointScope = JSON.stringify([
    task.source.connectionId,
    task.source.type,
    task.source.database,
    task.source.schema,
    task.target.connectionId,
    task.target.type,
    task.target.database,
    task.target.schema,
  ]);
  const endpointScopeRef = useRef({ taskId: task.id, value: endpointScope });

  useEffect(() => {
    mappingProbeEpochRef.current += 1;
    mappingProbeAbortRef.current?.abort();
    mappingProbeAbortRef.current = null;
    setMappingProbeRunning(false);
    return () => {
      mappingProbeEpochRef.current += 1;
      mappingProbeAbortRef.current?.abort();
      mappingProbeAbortRef.current = null;
    };
  }, [endpointScope, task.id]);

  useEffect(() => {
    const previous = endpointScopeRef.current;
    if (previous.taskId !== task.id) {
      endpointScopeRef.current = { taskId: task.id, value: endpointScope };
      userSelectedTargetModeIdsRef.current.clear();
      return;
    }
    if (previous.value === endpointScope) return;
    endpointScopeRef.current = { taskId: task.id, value: endpointScope };
    userSelectedTargetModeIdsRef.current.clear();
    const mappings = clearDataSyncTargetModeExplicitMarks(task.mappings);
    if (mappings !== task.mappings) onPatch({ mappings });
  }, [endpointScope, onPatch, task.id, task.mappings]);

  // Keep selectedMappingId valid as user checks/unchecks tables or switches tasks.
  useEffect(() => {
    if (task.mappings.some((mapping) => mapping.id === selectedMappingId)) return;
    setSelectedMappingId(task.mappings[0]?.id || '');
  }, [selectedMappingId, task.mappings]);

  // Abort any background PK metadata probe when a direct sync starts so background hydration
  // cannot bump editEpoch mid-preflight and falsely abort the user's sync launch.
  useEffect(() => {
    if (!syncStarting) return;
    mappingProbeEpochRef.current += 1;
    mappingProbeAbortRef.current?.abort();
    mappingProbeAbortRef.current = null;
    setMappingProbeRunning(false);
  }, [syncStarting]);

  const repairedMappings = repairMigrationTargetModes(
    task.mappings,
    task.kind,
    capability,
    targetObjects.items,
    targetObjects.status === 'ready',
    userSelectedTargetModeIdsRef.current,
    task.source.type,
  );
  useEffect(() => {
    if (syncStartingRef.current) return;
    if (repairedMappings !== task.mappings) onPatch({ mappings: repairedMappings });
  }, [onPatch, repairedMappings, task.mappings]);

  const repairedCompareMappings = repairCompareTargetObjects(task.kind, task.mappings);
  useEffect(() => {
    if (syncStartingRef.current) return;
    if (repairedCompareMappings !== task.mappings) onPatch({ mappings: repairedCompareMappings });
  }, [onPatch, repairedCompareMappings, task.mappings]);

  const changeMapping = (mapping: DataSyncTableMapping) => {
    const current = task.mappings.find((item) => item.id === mapping.id);
    if (current && current.targetMode !== mapping.targetMode) {
      if (mapping.targetMode === 'existing_only') {
        userSelectedTargetModeIdsRef.current.add(mapping.id);
        mapping = { ...mapping, targetModeExplicit: true };
      } else {
        userSelectedTargetModeIdsRef.current.delete(mapping.id);
        mapping = { ...mapping, targetModeExplicit: undefined };
      }
    }
    onPatch({ mappings: updateMapping(task, mapping) });
  };

  const hydrateSelectedMappings = (
    requestTask: DataSyncTaskDefinition,
    added: DataSyncTableMapping[],
  ) => {
    if (added.length === 0 || syncStartingRef.current) return;

    const probeEpoch = ++mappingProbeEpochRef.current;
    mappingProbeAbortRef.current?.abort();
    const controller = new AbortController();
    mappingProbeAbortRef.current = controller;
    setMappingProbeRunning(true);

    void (async () => {
      const detectedById = new Map<
        string,
        { keyColumns: string[]; sourceFields: DataSyncFieldMetadata[]; targetFields: DataSyncFieldMetadata[] }
      >();
      let cursor = 0;
      const workerCount = Math.min(MAPPING_PROBE_CONCURRENCY, added.length);
      const runWorker = async () => {
        while (cursor < added.length && !controller.signal.aborted) {
          const mapping = added[cursor++];
          if (!mapping) break;
          try {
            const sourceFields = await gateway.listFields(requestTask.source, mapping.sourceObject, {
              signal: controller.signal,
            });
            let targetFields: DataSyncFieldMetadata[] = [];
            if (requestTask.kind === 'cdc' && requestTask.target.connectionId.trim() && mapping.targetObject.trim()) {
              targetFields = await gateway
                .listFields(requestTask.target, mapping.targetObject, { signal: controller.signal })
                .catch(() => []);
            }
            detectedById.set(mapping.id, {
              keyColumns: sourceFields
                .filter((field) => field.key)
                .sort((a, b) => a.ordinal - b.ordinal)
                .map((field) => field.name),
              sourceFields,
              targetFields,
            });
          } catch (error) {
            if (controller.signal.aborted || isWebRPCAbortError(error)) return;
          }
        }
      };
      try {
        await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
      } finally {
        if (mappingProbeEpochRef.current === probeEpoch) {
          setMappingProbeRunning(false);
        }
      }
      if (
        controller.signal.aborted ||
        mappingProbeEpochRef.current !== probeEpoch ||
        syncStartingRef.current
      ) {
        return;
      }
      if (currentTaskRef.current.id !== requestTask.id) return;
      onPatch((latest) => ({
        mappings: latest.mappings.map((mapping) => {
          const detected = detectedById.get(mapping.id);
          if (!detected) return mapping;
          return {
            ...mapping,
            keyColumns: mapping.keyColumns.length > 0 ? mapping.keyColumns : detected.keyColumns,
            fields:
              requestTask.kind === 'cdc' &&
              mapping.fields.length === 0 &&
              detected.sourceFields.length > 0 &&
              detected.targetFields.length > 0
                ? autoMatchDataSyncFields(
                    mapping.id,
                    detected.sourceFields,
                    detected.targetFields,
                    mapping.fields,
                  )
                : mapping.fields,
          };
        }),
      }));
    })();
  };

  // Auto-hydrate CDC keyColumns and explicit fields once target objects become ready
  // (for example, when the user selected source tables before choosing a target DB).
  const cdcAutoHydratedKeyRef = useRef('');
  useEffect(() => {
    if (
      task.kind !== 'cdc' ||
      syncStartingRef.current ||
      !task.source.connectionId.trim() ||
      !task.target.connectionId.trim() ||
      targetObjects.status !== 'ready'
    ) {
      return;
    }
    const targetNameSet = new Set(targetObjects.items.map((item) => normalizeName(item.name)));
    const needingHydration = task.mappings.filter((mapping) => {
      if (!mapping.enabled) return false;
      const hasExistingTarget = targetNameSet.has(normalizeName(mapping.targetObject));
      return (
        mapping.keyColumns.length === 0 ||
        (hasExistingTarget && mapping.fields.length === 0)
      );
    });
    if (needingHydration.length === 0) return;
    const signature = `${endpointScope}|${needingHydration.map((m) => `${m.id}:${m.targetObject}`).join(',')}`;
    if (cdcAutoHydratedKeyRef.current === signature) return;
    cdcAutoHydratedKeyRef.current = signature;
    hydrateSelectedMappings(task, needingHydration);
  }, [endpointScope, targetObjects.items, targetObjects.status, task]);

  const addSelectedObjects = (sourceNames: string[]) => {
    const requestTask = task;
    const mappings = buildDataSyncMappingsFromSelection({
      taskId: requestTask.id,
      taskKind: requestTask.kind,
      sourceNames,
      targetObjects: targetObjects.items,
      existingMappings: requestTask.mappings,
      allowTargetCreate: migrationAllowTargetCreate(requestTask.kind, capability, requestTask.source.type),
    });
    onPatch({ mappings });
    const newest = mappings[mappings.length - 1];
    if (newest && !selectedMappingId) setSelectedMappingId(newest.id);
    if (requestTask.kind !== 'reconcile' && requestTask.kind !== 'cdc') return;

    const selectedSet = new Set(sourceNames.map(normalizeName).filter(Boolean));
    const added = mappings.filter((mapping) => {
      if (!selectedSet.has(normalizeName(mapping.sourceObject))) return false;
      if (requestTask.kind === 'cdc') {
        return mapping.keyColumns.length === 0 || mapping.fields.length === 0;
      }
      return mapping.keyColumns.length === 0;
    });
    hydrateSelectedMappings(requestTask, added);
  };

  const handleToggleSourceObject = (sourceName: string, checked: boolean) => {
    const key = normalizeName(sourceName);
    const existing = task.mappings.find((m) => normalizeName(m.sourceObject) === key);
    if (checked) {
      if (existing) {
        changeMapping({ ...existing, enabled: true });
        setSelectedMappingId(existing.id);
        return;
      }
      const nextNames = [
        ...task.mappings.map((m) => m.sourceObject.trim()).filter(Boolean),
        sourceName,
      ];
      addSelectedObjects(nextNames);
      return;
    }
    if (existing) {
      onPatch({ mappings: task.mappings.filter((m) => m.id !== existing.id) });
    }
  };

  const handleToggleAllFiltered = (sourceNames: string[], checked: boolean) => {
    const keySet = new Set(sourceNames.map(normalizeName));
    if (checked) {
      const merged = Array.from(
        new Set([
          ...task.mappings.map((m) => m.sourceObject.trim()).filter(Boolean),
          ...sourceNames,
        ]),
      );
      addSelectedObjects(merged);
      return;
    }
    onPatch({
      mappings: task.mappings.filter((m) => !keySet.has(normalizeName(m.sourceObject))),
    });
  };

  const handleBulkTargetMode = (mode: DataSyncTableMapping['targetMode']) => {
    onPatch({
      mappings: task.mappings.map((mapping) => ({
        ...mapping,
        targetMode: mode,
        targetModeExplicit: mode === 'existing_only' ? true : undefined,
      })),
    });
  };

  const selectedMapping =
    task.mappings.find((mapping) => mapping.id === selectedMappingId) || task.mappings[0] || null;
  const endpointsReady = Boolean(
    task.source.connectionId.trim() && task.target.connectionId.trim(),
  );
  const patchDelivery = (patch: Partial<DataSyncDeliveryPolicy>) =>
    onPatch({ delivery: { ...task.delivery, ...patch } });
  const targetNameSet = new Set(targetObjects.items.map((item) => normalizeName(item.name)));
  const missingTargetCount =
    targetObjects.status === 'ready'
      ? task.mappings.filter(
          (mapping) => mapping.enabled && !targetNameSet.has(normalizeName(mapping.targetObject)),
        ).length
      : 0;
  const handleSwitchCdcToReconcile = () => {
    onPatch({
      kind: 'reconcile',
      incremental: { mode: 'snapshot' },
      trigger: { mode: 'manual' },
      content: 'data',
    });
  };

  return (
    <div className="gn-ds-studio-config" data-data-sync-task-editor="true" data-studio-config="true">
      <DataSyncStudioPipelineBar
        task={task}
        gateway={gateway}
        connectionTree={connectionTree}
        capability={capability}
        t={t}
        onPatch={onPatch}
      />

      <DataSyncCdcReadinessBanner
        task={task}
        capability={capability}
        missingTargetCount={missingTargetCount}
        t={t}
        onReprobe={onReprobeCapability}
        onCopySql={onCopySql}
        onSwitchToReconcile={handleSwitchCdcToReconcile}
        onCreateHistorySync={onCreateHistorySync}
      />

      {task.kind === 'querySink' ? (
        <div className="gn-ds-querysink-body">
          <label className="gn-ds-form-row">
            <span>{t('editor.source_query')}</span>
            <textarea
              className="gn-ds-textarea gn-ds-mono"
              rows={8}
              value={task.sourceQuery}
              placeholder={t('editor.source_query_placeholder')}
              onChange={(event) => onPatch({ sourceQuery: event.target.value })}
            />
          </label>
          <div className="gn-ds-querysink-target">
            <label className="gn-ds-form-row">
              <span>{t('studio.inspector.target_table')}</span>
              <input
                type="text"
                className="gn-ds-input gn-ds-mono"
                value={task.mappings[0]?.targetObject || ''}
                onChange={(event) => {
                  const targetObject = event.target.value;
                  const first =
                    task.mappings[0] ||
                    createDataSyncTableMapping(`${task.id}:mapping:1`, 'query_result', targetObject);
                  onPatch({ mappings: [{ ...first, targetObject }] });
                }}
              />
            </label>
          </div>
        </div>
      ) : (
        <div className="gn-ds-studio-split">
          <DataSyncStudioObjectList
            taskKind={task.kind}
            sourceType={task.source.type}
            mappings={task.mappings}
            selectedMappingId={selectedMapping?.id || ''}
            sourceObjects={sourceObjects}
            targetObjects={targetObjects}
            endpointsReady={endpointsReady}
            selectionBusy={mappingProbeRunning}
            t={t}
            onSelectMapping={setSelectedMappingId}
            onToggleSourceObject={handleToggleSourceObject}
            onToggleAllFiltered={handleToggleAllFiltered}
            onBulkTargetMode={handleBulkTargetMode}
            onRefresh={() => {
              sourceObjects.reload();
              targetObjects.reload();
            }}
          />
          <DataSyncStudioTableInspector
            task={task}
            mapping={selectedMapping}
            gateway={gateway}
            sourceObjects={sourceObjects}
            targetObjects={targetObjects}
            t={t}
            onChangeMapping={changeMapping}
            onPatchDelivery={patchDelivery}
            onCopySql={onCopySql}
          />
        </div>
      )}
    </div>
  );
};
