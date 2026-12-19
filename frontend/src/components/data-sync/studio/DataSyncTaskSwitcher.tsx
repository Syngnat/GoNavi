import React, { useEffect, useRef, useState } from 'react';

import type { DataSyncTaskDefinition } from '../model';
import { dataSyncTaskKindTextKey, type DataSyncWorkbenchTranslate } from '../text';

export interface DataSyncTaskSwitcherProps {
  id?: string;
  activeView?: string;
  tasks: DataSyncTaskDefinition[];
  selectedTask: DataSyncTaskDefinition | null;
  search: string;
  dirtyTaskIds: ReadonlySet<string>;
  t: DataSyncWorkbenchTranslate;
  onSearchChange: (value: string) => void;
  onSelectTask: (taskId: string) => void;
  onNewTask: () => void;
  onRenameTask?: (name: string) => void;
  onDeleteTask?: () => void;
  deleteDisabled?: boolean;
}

const lifecycleDotTone = (lifecycle?: DataSyncTaskDefinition['lifecycle']): string => {
  if (lifecycle === 'enabled' || lifecycle === 'ready') return 'ready';
  if (lifecycle === 'paused') return 'paused';
  if (lifecycle === 'archived') return 'archived';
  return 'draft';
};

// Compact task switcher popover integrated into the single-row top command bar.
export const DataSyncTaskSwitcher: React.FC<DataSyncTaskSwitcherProps> = ({
  id,
  activeView,
  tasks,
  selectedTask,
  search,
  dirtyTaskIds,
  t,
  onSearchChange,
  onSelectTask,
  onNewTask,
  onRenameTask,
  onDeleteTask,
  deleteDisabled = false,
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const prevActiveViewRef = useRef(activeView);

  useEffect(() => {
    if (prevActiveViewRef.current !== activeView) {
      prevActiveViewRef.current = activeView;
      setOpen(false);
    }
  }, [activeView]);

  useEffect(() => {
    if (!open || typeof document === 'undefined') return undefined;
    const handlePointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const isDirty = selectedTask ? dirtyTaskIds.has(selectedTask.id) : false;

  return (
    <div ref={rootRef} className="gn-ds-switcher" data-studio-task-switcher="true">
      <button
        type="button"
        className="gn-ds-switcher__trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={id}
        data-studio-task-trigger="true"
        onClick={() => setOpen((current) => !current)}
      >
        <span
          className="gn-ds-switcher__dot"
          data-tone={lifecycleDotTone(selectedTask?.lifecycle)}
          aria-hidden="true"
        />
        <span className="gn-ds-switcher__name" title={selectedTask?.name || ''}>
          {selectedTask?.name || t('studio.switcher.placeholder')}
        </span>
        {isDirty ? (
          <span className="gn-ds-switcher__dirty" title={t('workbench.unsaved')} aria-label={t('workbench.unsaved')}>
            *
          </span>
        ) : null}
        <span className="gn-ds-switcher__caret" aria-hidden="true">▾</span>
      </button>

      {open ? (
        <div
          id={id}
          className="gn-ds-switcher__popover"
          data-data-sync-task-list="true"
          role="dialog"
          aria-label={t('task_list.title')}
        >
          {selectedTask && onRenameTask ? (
            <div className="gn-ds-switcher__rename">
              <label className="gn-ds-switcher__rename-label">
                <span>{t('studio.switcher.rename_label')}</span>
                <input
                  type="text"
                  className="gn-ds-input"
                  value={selectedTask.name}
                  onChange={(event) => onRenameTask(event.target.value)}
                />
              </label>
            </div>
          ) : null}
          <div className="gn-ds-switcher__search">
            <input
              type="search"
              className="gn-ds-input"
              value={search}
              placeholder={t('studio.switcher.search')}
              aria-label={t('task_list.search')}
              onChange={(event) => onSearchChange(event.target.value)}
            />
          </div>
          <div className="gn-ds-switcher__list" role="listbox">
            {tasks.length === 0 ? (
              <div className="gn-ds-switcher__empty">{t('studio.switcher.empty')}</div>
            ) : (
              tasks.map((task) => {
                const active = task.id === selectedTask?.id;
                const src = task.source.connectionName || task.source.type || '?';
                const tgt = task.target.connectionName || task.target.type || '?';
                return (
                  <button
                    key={task.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    className="gn-ds-switcher__item"
                    data-active={active ? 'true' : 'false'}
                    data-task-id={task.id}
                    onClick={() => {
                      onSelectTask(task.id);
                      setOpen(false);
                    }}
                  >
                    <span
                      className="gn-ds-switcher__dot"
                      data-tone={lifecycleDotTone(task.lifecycle)}
                      aria-hidden="true"
                    />
                    <span className="gn-ds-switcher__item-copy">
                      <strong>{task.name || t(dataSyncTaskKindTextKey(task))}</strong>
                      <small>{src} → {tgt}</small>
                    </span>
                    <span className="gn-ds-badge gn-ds-badge--neutral">
                      {t(`task_list.lifecycle.${task.lifecycle}`)}
                    </span>
                  </button>
                );
              })
            )}
          </div>
          <div className="gn-ds-switcher__footer">
            <button
              type="button"
              className="gn-ds-btn gn-ds-btn--ghost gn-ds-btn--sm"
              onClick={() => {
                setOpen(false);
                onNewTask();
              }}
            >
              + {t('studio.switcher.new_task')}
            </button>
            {selectedTask && onDeleteTask ? (
              <button
                type="button"
                className="gn-ds-btn gn-ds-btn--danger-ghost gn-ds-btn--sm"
                disabled={deleteDisabled}
                onClick={() => {
                  setOpen(false);
                  onDeleteTask();
                }}
              >
                {t('studio.switcher.delete_task')}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
};
