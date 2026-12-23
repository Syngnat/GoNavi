import React from 'react';

import { DataSyncBackupEditor } from './DataSyncBackupEditor';
import {
  DataSyncCdcView,
  DataSyncRunHistory,
} from './DataSyncOperationalViews';
import { DataSyncScheduleTable } from './DataSyncScheduleTable';
import { DataSyncTaskKindSelector } from './DataSyncTaskList';
import { type DataSyncWorkbenchGateway } from './gateway';
import {
  type DataSyncConnectionTreeItem,
  type DataSyncTaskDefinition,
  type DataSyncTaskStage,
  type DataSyncWorkbenchFamily,
} from './model';
import { DataSyncStudioApprovalModal } from './studio/DataSyncStudioApprovalModal';
import { diagnoseDataSyncError } from './studio/dataSyncErrorGuidance';
import { DataSyncStudioExecutionView } from './studio/DataSyncStudioExecutionView';
import { DataSyncStudioTaskConfig } from './studio/DataSyncStudioTaskConfig';
import { type DataSyncWorkbenchLocale } from './text';
import './DataSyncWorkbench.css';
import { useDataSyncWorkbenchState } from './workbenchShell/hooks/useDataSyncWorkbenchState';
import {
  useDataSyncWorkbenchTaskPersistence,
} from './workbenchShell/hooks/useDataSyncWorkbenchTaskPersistence';
import {
  useDataSyncWorkbenchRunActions,
} from './workbenchShell/hooks/useDataSyncWorkbenchRunActions';
import {
  useDataSyncWorkbenchTaskLifecycle,
} from './workbenchShell/hooks/useDataSyncWorkbenchTaskLifecycle';
import {
  useDataSyncWorkbenchDiffActions,
} from './workbenchShell/hooks/useDataSyncWorkbenchDiffActions';
import { DataSyncWorkbenchHeader } from './workbenchShell/DataSyncWorkbenchHeader';
export {
  resolveDataSyncSidebarRefreshes,
  mergeDataSyncInitialTasks,
} from './workbenchShell/dataSyncWorkbenchShellModel';
export {
  createSchemaSyncTaskFromCompare,
  createSyncTaskFromCompare,
} from './dataSyncCompareTaskFactory';

export type DataSyncWorkbenchShellProps = {
  initialTasks?: DataSyncTaskDefinition[];
  gateway?: DataSyncWorkbenchGateway;
  connectionTree?: DataSyncConnectionTreeItem[];
  locale?: DataSyncWorkbenchLocale | string;
  onClose?: () => void;
  workbenchTabId?: string;
  workbenchFamily?: DataSyncWorkbenchFamily;
  onOpenQueryTab?: (tab: {
    title: string;
    connectionId: string;
    dbName?: string;
    schemaName?: string;
    query: string;
  }) => void;
  onAskAi?: (prompt: string) => void;
  onOpenSyncWorkbench?: (handoff?: {
    taskId: string;
    stage?: DataSyncTaskStage;
  }) => void;
  focusTaskId?: string;
  focusStage?: DataSyncTaskStage;
  focusRequestId?: string;
};

export const DataSyncWorkbenchShell: React.FC<DataSyncWorkbenchShellProps> = ({
  initialTasks = [],
  gateway,
  connectionTree = [],
  locale,
  onClose,
  workbenchTabId,
  workbenchFamily,
  onOpenQueryTab,
  onAskAi,
  onOpenSyncWorkbench,
  focusTaskId,
  focusStage,
  focusRequestId,
}) => {
  const {
    t, taskListId, initialTasksRef, gatewayRef, viewKeys, activeView, setActiveView,
    studioSubView, setStudioSubView, tasks,
    setTasks, tasksRef, selectedTaskId, setSelectedTaskId, selectedTaskIdRef, activeStage,
    setActiveStage, focusMappingRef, setFocusMappingRef, search, setSearch, showKindSelector,
    setShowKindSelector, workbenchRef, editorColumnRef,
    dirtyTaskIds, setDirtyTaskIds, dirtyTaskIdsRef, deletedTaskIdsRef, handoffTaskRef,
    markTaskDirty, clearTaskDirty, saving, setSaving, savingRef, preflighting, setPreflighting,
    preflightingRef, preflightAbortRef, capabilityAbortRef, cdcAbortRef, deletingTaskRef,
    setPreflights, approvals, setApprovals, setApprovalChallenges, beginningApproval,
    setBeginningApproval, approving, setApproving, approvalError, setApprovalError,
    pendingPublicationTaskId, setPendingPublicationTaskId, operationError, setOperationError,
    bootstrapRevision, setBootstrapRevision, operationBusy, setOperationBusy, capability,
    setCapability, runs, setRuns, runPageIndex, runPageSize, setRunPageSize, runPageCursors,
    nextRunCursor, runTotal, selectedRunRequestEpochRef, runEventsRequestEpochRef, cdcSources,
    setCdcSources, selectedRunId, setSelectedRunId, runEvents, setRunEvents, errorRows,
    setErrorRows, checkpoint, setCheckpoint, compareResult, setCompareResult, runStatusesRef,
    clearTaskEvidence, applyRunPage, requestRunPage, requestRunPageForPoll, reloadFirstRunPage,
    selectedTask, selectedRunActive, selectedRunCompareMode, checkpointTask, selectedPreflight,
    selectedApproval, selectedApprovalChallenge, preflightStale, filteredTasks,
    scheduleControlRef,
  } = useDataSyncWorkbenchState({
    locale, initialTasks, workbenchFamily, gateway, focusTaskId, focusRequestId, focusStage,
  });

  const { patchSelectedTask, createTask, saveTask, reprobeCapability, createHistorySyncFromCdc } = useDataSyncWorkbenchTaskPersistence({
    workbenchFamily, cdcAbortRef, gatewayRef, handoffTaskRef, initialTasksRef, deletedTaskIdsRef,
    setTasks, dirtyTaskIdsRef, setSelectedTaskId, requestRunPage, scheduleControlRef, applyRunPage,
    setCdcSources, setOperationError, bootstrapRevision, selectedTask, setCapability,
    capabilityAbortRef, activeView, studioSubView, runs, requestRunPageForPoll, runPageCursors, runPageIndex,
    runPageSize, selectedRunId, selectedRunActive, runEventsRequestEpochRef, setRunEvents, setErrorRows,
    setCompareResult, runStatusesRef, tasks, tasksRef, markTaskDirty, setApprovalError,
    setApprovalChallenges, t, setActiveStage, setShowKindSelector, setActiveView, savingRef,
    preflightingRef, deletingTaskRef, setSaving, preflightAbortRef, clearTaskEvidence,
    setPreflights, setDirtyTaskIds, workbenchTabId,
  });

  const {
    deleteTask, selectRun, scheduleControl, runDirectSync, approveAndRunDirectSync,
    studioGuard, setStudioGuard,
  } = useDataSyncWorkbenchRunActions({
    selectedTask, preflightingRef, savingRef, deletingTaskRef, setPreflighting, setOperationError,
    preflightAbortRef, gatewayRef, setPreflights, setApprovals, setApprovalChallenges,
    selectedTaskIdRef, setActiveStage, setOperationBusy, deletedTaskIdsRef, setTasks, tasks,
    tasksRef, clearTaskDirty, clearTaskEvidence, setSelectedTaskId, scheduleControlRef,
    reloadFirstRunPage, setActiveView, setStudioSubView, selectedRunRequestEpochRef, runEventsRequestEpochRef,
    setSelectedRunId, setRunEvents, setErrorRows, setCheckpoint, setCompareResult, preflighting,
    operationBusy, selectedPreflight, capability, dirtyTaskIds, selectedApproval, t,
    dirtyTaskIdsRef, saveTask, runs, setRuns, markTaskDirty, approvals, setCapability,
    beginningApproval, setBeginningApproval, setApprovalError, approving, setApproving,
    pendingPublicationTaskId, setPendingPublicationTaskId,
  });

  const {
    refreshRuns, updateRun, discardErrorRow, retryErrorRow, refreshCdc,
    changeRunPage, changeRunPageSize, requestDeleteSelectedTask,
    requestDeleteRunHistory, requestRollbackRunHistory, requestClearTerminalRunHistory,
    requestResetCheckpoint, actionEnabled, currentPreflightRequiresApproval,
  } = useDataSyncWorkbenchTaskLifecycle({
    setOperationBusy, setOperationError, requestRunPage, runPageCursors, runPageIndex, runPageSize,
    applyRunPage, gatewayRef, setRuns, reloadFirstRunPage, scheduleControl, setErrorRows, errorRows,
    setApprovals, operationBusy, setTasks, clearTaskEvidence, setCheckpoint, cdcAbortRef,
    setCdcSources, setActiveView, setShowKindSelector, setActiveStage, setFocusMappingRef,
    patchSelectedTask, selectedTask, savingRef, preflightingRef, deletingTaskRef, setPreflighting,
    setApprovalError, preflightAbortRef, tasksRef, t, selectedTaskIdRef, setPreflights,
    markTaskDirty, setApprovalChallenges, setPendingPublicationTaskId, saveTask, nextRunCursor,
    setRunPageSize, deleteTask, saving, preflighting, checkpoint, checkpointTask, selectedPreflight,
    capability, dirtyTaskIds, selectedApproval, preflightStale,
  });

  const {
    serviceUnavailableError, handleGenerateRepairSql, handleAskAiAboutDiffs,
    handleSyncDiffs, handleExportCompareHtml, handleCopyCompareSql, renderMigrationSql,
    copyCompareText,
  } = useDataSyncWorkbenchDiffActions({
    actionEnabled, t, selectedTask, dirtyTaskIds, selectedPreflight, preflightStale,
    currentPreflightRequiresApproval, capability, selectedApproval, activeStage, saving,
    preflighting, operationBusy, operationError, workbenchFamily, onOpenQueryTab, compareResult,
    onAskAi, onOpenSyncWorkbench, gatewayRef, setOperationError,
  });

  const activeTaskRun = selectedTask
    ? runs.find((run) => run.id === selectedRunId && run.taskId === selectedTask.id) ||
      runs.find((run) => run.taskId === selectedTask.id && ['queued', 'running', 'cancelling', 'preflighting', 'snapshotting', 'catching_up', 'streaming'].includes(run.status)) ||
      null
    : null;
  const isSelectedTaskRunning = Boolean(
    activeTaskRun &&
      ['queued', 'running', 'cancelling', 'preflighting', 'snapshotting', 'catching_up', 'streaming'].includes(
        activeTaskRun.status,
      ),
  );

  const handleRefreshExecutionProgress = async () => {
    await refreshRuns();
    if (activeTaskRun) {
      await selectRun(activeTaskRun.id, activeTaskRun);
    }
  };

  const runHistoryProps = {
    runs,
    runPage: runPageIndex + 1,
    runPageSize,
    runTotal,
    hasPreviousRunPage: runPageIndex > 0,
    hasNextRunPage: nextRunCursor !== null,
    selectedRunId,
    selectedRunMessage: runs.find(
      (run) =>
        run.id === selectedRunId &&
        ['failed', 'partial', 'interrupted'].includes(run.status),
    )?.message,
    runEvents,
    errorRows,
    compareResult,
    compareMode: selectedRunCompareMode,
    family: workbenchFamily,
    t,
    onSelectRun: (runId: string) => void selectRun(runId),
    checkpoint,
    busyAction: operationBusy,
    onRefresh: () => void refreshRuns(),
    onPreviousRunPage: () => void changeRunPage('previous'),
    onNextRunPage: () => void changeRunPage('next'),
    onRunPageSizeChange: (pageSize: typeof runPageSize) => void changeRunPageSize(pageSize),
    onDeleteRun: requestDeleteRunHistory,
    onRollback: requestRollbackRunHistory,
    onClearTerminalRuns: requestClearTerminalRunHistory,
    onCancel: (runId: string) => void updateRun('cancel', runId),
    onResume: (runId: string) => void updateRun('resume', runId),
    onRetry: (runId: string) => void updateRun('retry', runId),
    onDiscardErrorRow: (errorRowId: string) => void discardErrorRow(errorRowId),
    errorRowRetryAvailable: gatewayRef.current!.capabilities.errorRowRetry,
    onRetryErrorRow: (errorRowId: string) => void retryErrorRow(errorRowId),
    checkpointResetEnabled: checkpointTask?.lifecycle === 'paused',
    onResetCheckpoint: requestResetCheckpoint,
    onGenerateRepairSql:
      workbenchFamily === 'compare' && onOpenQueryTab ? handleGenerateRepairSql : undefined,
    onAskAiAboutDiffs:
      workbenchFamily === 'compare' && onAskAi ? handleAskAiAboutDiffs : undefined,
    onSyncDiffs: workbenchFamily === 'compare' ? () => void handleSyncDiffs() : undefined,
    onExportCompareHtml:
      workbenchFamily === 'compare' && compareResult ? handleExportCompareHtml : undefined,
    onOpenExportedFile:
      workbenchFamily === 'compare'
        ? (path: string) => gatewayRef.current!.openExportedFile(path)
        : undefined,
    onCopyCompareSql: workbenchFamily === 'compare' ? handleCopyCompareSql : undefined,
    onRenderMigrationSql: workbenchFamily === 'compare' ? renderMigrationSql : undefined,
    copyCompareText: workbenchFamily === 'compare' ? copyCompareText : undefined,
  };

  return (
    <div
      ref={workbenchRef}
      className="gn-data-sync-workbench gn-ds-studio-workbench"
      data-data-sync-workbench-shell="true"
      data-workbench-family={workbenchFamily || ''}
    >
      <DataSyncWorkbenchHeader
        t={t}
        viewKeys={viewKeys}
        activeView={activeView}
        setActiveView={setActiveView}
        scheduleControl={scheduleControl}
        taskListId={taskListId}
        tasks={filteredTasks}
        selectedTask={selectedTask}
        search={search}
        onSearchChange={setSearch}
        onSelectTask={(taskId) => {
          setSelectedTaskId(taskId);
          setShowKindSelector(false);
          setActiveView('tasks');
          setStudioSubView('config');
          setStudioGuard(null);
        }}
        onRenameTask={selectedTask ? (name) => patchSelectedTask({ name }) : undefined}
        onDeleteTask={selectedTask && !showKindSelector ? requestDeleteSelectedTask : undefined}
        deleteDisabled={operationBusy === 'delete' || saving || preflighting}
        dirtyTaskIds={dirtyTaskIds}
        showKindSelector={showKindSelector}
        setShowKindSelector={setShowKindSelector}
        studioSubView={studioSubView}
        onOpenSqlPreview={() =>
          setStudioSubView((current) => (current === 'execution' ? 'config' : 'execution'))
        }
        onRunPrimaryAction={() => void runDirectSync()}
        onSaveTask={() => void saveTask()}
        saving={saving}
        starting={preflighting || operationBusy === 'start'}
        running={isSelectedTaskRunning}
        onClose={onClose}
      />

      {operationError ? (() => {
        const guidance = !serviceUnavailableError ? diagnoseDataSyncError(operationError) : null;
        return (
          <div className="gn-data-sync-workbench-error" role="alert">
            <div className="gn-data-sync-workbench-error__body">
              <span className="gn-data-sync-workbench-error__message">
                <span title={operationError}>
                  {serviceUnavailableError
                    ? t('workbench.service_unavailable')
                    : operationError}
                </span>
              </span>
              {guidance && guidance.category !== 'generic' ? (
                <div className="gn-data-sync-workbench-error__details">
                  <strong>{t(guidance.titleKey)}</strong>
                  <span> · {t(guidance.stepKeys[0])}</span>
                </div>
              ) : null}
              {serviceUnavailableError ? (
                <details className="gn-data-sync-workbench-error__details">
                  <summary>{t('common.details')}</summary>
                  <code>{operationError}</code>
                </details>
              ) : null}
            </div>
            <div className="gn-data-sync-workbench-error__actions">
              {serviceUnavailableError ? (
                <button
                  type="button"
                  className="gn-data-sync-link-button"
                  onClick={() => {
                    setOperationError('');
                    setBootstrapRevision((revision) => revision + 1);
                  }}
                >
                  {t('common.retry')}
                </button>
              ) : null}
              <button
                type="button"
                className="gn-data-sync-link-button"
                onClick={() => setOperationError('')}
              >
                {t('common.dismiss')}
              </button>
            </div>
          </div>
        );
      })() : null}

      {activeView === 'tasks' ? (
        <main ref={editorColumnRef} className="gn-ds-studio-main">
          {showKindSelector || !selectedTask ? (
            <DataSyncTaskKindSelector
              t={t}
              family={workbenchFamily}
              onSelect={createTask}
            />
          ) : selectedTask.kind === 'backup' ? (
            <DataSyncBackupEditor
              task={selectedTask}
              gateway={gatewayRef.current!}
              connectionTree={connectionTree}
              capability={capability}
              activeStage={activeStage}
              preflight={selectedPreflight}
              preflightStale={preflightStale}
              focusMappingRef={focusMappingRef}
              onMappingLocated={() => setFocusMappingRef('')}
              t={t}
              onStageChange={setActiveStage}
              onPatch={patchSelectedTask}
            />
          ) : studioSubView === 'execution' ? (
            <DataSyncStudioExecutionView
              task={selectedTask}
              gateway={gatewayRef.current!}
              activeRun={activeTaskRun}
              runEvents={runEvents}
              errorRows={errorRows}
              runHistoryProps={runHistoryProps}
              busyAction={operationBusy}
              starting={preflighting || operationBusy === 'start'}
              t={t}
              onBackToConfig={() => setStudioSubView('config')}
              onStartSync={() => void runDirectSync()}
              onRefreshProgress={() => void handleRefreshExecutionProgress()}
              onCancelRun={(runId) => void updateRun('cancel', runId)}
              onRetryRun={(runId) => void updateRun('retry', runId)}
              onCopySql={copyCompareText}
            />
          ) : (
            <DataSyncStudioTaskConfig
              task={selectedTask}
              gateway={gatewayRef.current!}
              connectionTree={connectionTree}
              capability={capability}
              syncStarting={preflighting || operationBusy === 'start'}
              t={t}
              onPatch={patchSelectedTask}
              onCopySql={copyCompareText}
              onReprobeCapability={reprobeCapability}
              onCreateHistorySync={createHistorySyncFromCdc}
            />
          )}
        </main>
      ) : null}

      {activeView === 'runs' ? <DataSyncRunHistory {...runHistoryProps} /> : null}

      {activeView === 'schedules' ? (
        <DataSyncScheduleTable
          schedules={scheduleControl.schedules}
          t={t}
          refreshing={operationBusy === 'refresh-schedules'}
          busyAction={operationBusy}
          onRefresh={() => void scheduleControl.refresh()}
          onToggle={scheduleControl.toggleSchedule}
          onRunNow={scheduleControl.runScheduleNow}
          onViewRun={(runId) => void scheduleControl.viewScheduleRun(runId)}
        />
      ) : null}

      {activeView === 'cdc' ? (
        <DataSyncCdcView
          sources={cdcSources}
          t={t}
          refreshing={operationBusy === 'refresh-cdc'}
          onRefresh={() => void refreshCdc()}
        />
      ) : null}

      <DataSyncStudioApprovalModal
        guard={studioGuard}
        challenge={selectedApprovalChallenge}
        approving={approving}
        approvalError={approvalError}
        t={t}
        onClose={() => setStudioGuard(null)}
        onApproveAndRun={() => void approveAndRunDirectSync()}
      />
    </div>
  );
};
