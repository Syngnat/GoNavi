import React from 'react';

import type { DataSyncTaskDefinition } from '../model';
import { DataSyncTaskSwitcher } from '../studio/DataSyncTaskSwitcher';
import type { DataSyncWorkbenchShellProps } from '../DataSyncWorkbenchShell';
import type { DataSyncWorkbenchRunActionsApi } from './hooks/useDataSyncWorkbenchRunActions';
import type { DataSyncWorkbenchStateApi } from './hooks/useDataSyncWorkbenchState';

export interface DataSyncWorkbenchHeaderProps {
  t: DataSyncWorkbenchStateApi['t'];
  viewKeys: DataSyncWorkbenchStateApi['viewKeys'];
  activeView: DataSyncWorkbenchStateApi['activeView'];
  setActiveView: DataSyncWorkbenchStateApi['setActiveView'];
  scheduleControl: DataSyncWorkbenchRunActionsApi['scheduleControl'];
  taskListId: DataSyncWorkbenchStateApi['taskListId'];
  tasks: DataSyncTaskDefinition[];
  selectedTask: DataSyncTaskDefinition | null;
  search: string;
  onSearchChange: (value: string) => void;
  onSelectTask: (taskId: string) => void;
  onRenameTask?: (name: string) => void;
  onDeleteTask?: () => void;
  deleteDisabled?: boolean;
  dirtyTaskIds: ReadonlySet<string>;
  showKindSelector: boolean;
  setShowKindSelector: DataSyncWorkbenchStateApi['setShowKindSelector'];
  studioSubView: 'config' | 'execution';
  onOpenSqlPreview: () => void;
  onRunPrimaryAction: () => void;
  onSaveTask: () => void;
  saving: boolean;
  starting: boolean;
  running?: boolean;
  onClose: DataSyncWorkbenchShellProps['onClose'];
}

// Single-row unified command bar: task switcher + nav tabs + status + Preview SQL + ONE primary Sync/Compare button.
export const DataSyncWorkbenchHeader: React.FC<DataSyncWorkbenchHeaderProps> = ({
  t,
  viewKeys,
  activeView,
  setActiveView,
  scheduleControl,
  taskListId,
  tasks,
  selectedTask,
  search,
  onSearchChange,
  onSelectTask,
  onRenameTask,
  onDeleteTask,
  deleteDisabled,
  dirtyTaskIds,
  showKindSelector,
  setShowKindSelector,
  studioSubView,
  onOpenSqlPreview,
  onRunPrimaryAction,
  onSaveTask,
  saving,
  starting,
  running = false,
  onClose,
}) => {
  const showTaskActions =
    activeView === 'tasks' && Boolean(selectedTask) && !showKindSelector;
  const isDirty = selectedTask ? dirtyTaskIds.has(selectedTask.id) : false;
  const isCompare = selectedTask?.kind === 'compare';
  const isBackup = selectedTask?.kind === 'backup';

  return (
    <header className="gn-ds-command-bar" data-studio-command-bar="true">
      <div className="gn-ds-command-bar__left">
        <DataSyncTaskSwitcher
          id={taskListId}
          activeView={activeView}
          tasks={tasks}
          selectedTask={selectedTask}
          search={search}
          dirtyTaskIds={dirtyTaskIds}
          t={t}
          onSearchChange={onSearchChange}
          onSelectTask={onSelectTask}
          onRenameTask={onRenameTask}
          onDeleteTask={onDeleteTask}
          deleteDisabled={deleteDisabled}
          onNewTask={() => {
            setActiveView('tasks');
            setShowKindSelector(true);
          }}
        />
        <button
          type="button"
          className="gn-ds-btn gn-ds-btn--ghost gn-ds-btn--sm"
          aria-label={t('workbench.new_task')}
          title={t('workbench.new_task')}
          onClick={() => {
            setActiveView('tasks');
            setShowKindSelector(true);
          }}
        >
          + {t('studio.action.new')}
        </button>
      </div>

      <nav className="gn-ds-command-bar__nav" aria-label={t('workbench.view_navigation')}>
        {viewKeys.map((view) => (
          <button
            key={view}
            type="button"
            className="gn-ds-command-bar__tab"
            data-active={activeView === view ? 'true' : 'false'}
            aria-current={activeView === view ? 'page' : undefined}
            onClick={() => {
              setActiveView(view);
              if (view === 'schedules') void scheduleControl.refresh();
            }}
          >
            {t(`nav.${view}`)}
          </button>
        ))}
      </nav>

      <div className="gn-ds-command-bar__right">
        {showTaskActions ? (
          <>
            {isDirty ? (
              <button
                type="button"
                className="gn-ds-btn gn-ds-btn--ghost gn-ds-btn--sm"
                data-dirty="true"
                disabled={saving}
                onClick={onSaveTask}
              >
                {saving ? t('workbench.saving') : t('studio.action.save_now')}
              </button>
            ) : (
              <span className="gn-ds-saved-pill" data-dirty="false">
                {t('workbench.saved')}
              </span>
            )}

            {!isCompare && !isBackup ? (
              <button
                type="button"
                className="gn-ds-btn gn-ds-btn--ghost gn-ds-btn--sm"
                data-studio-preview-sql="true"
                data-active={studioSubView === 'execution' ? 'true' : 'false'}
                onClick={onOpenSqlPreview}
              >
                {t('studio.action.preview_sql')}
              </button>
            ) : null}

            <button
              type="button"
              className="gn-ds-btn gn-ds-btn--primary gn-ds-btn--sm"
              data-studio-primary-run="true"
              data-running={running ? 'true' : 'false'}
              disabled={starting || saving || running}
              onClick={onRunPrimaryAction}
            >
              {running
                ? t('studio.action.running')
                : starting
                  ? t('studio.action.syncing')
                  : isCompare
                    ? t('studio.action.compare_now')
                    : t('studio.action.sync_now')}
            </button>
          </>
        ) : null}

        {onClose ? (
          <button
            type="button"
            className="gn-ds-icon-btn"
            aria-label={t('workbench.close')}
            title={t('workbench.close')}
            onClick={onClose}
          >
            ×
          </button>
        ) : null}
      </div>
    </header>
  );
};
