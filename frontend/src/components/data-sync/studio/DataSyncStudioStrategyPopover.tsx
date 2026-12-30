import React from 'react';

import { DataSyncCronTriggerFields } from '../DataSyncCronTriggerFields';
import { isPostgresCdcSourceType } from '../dataSyncCdcFixSnippets';
import { saveDataSyncRollbackSnapshotPreference } from '../dataSyncRollbackPreference';
import {
  canUseDataSyncRowErrorIsolation,
  hasDataSyncProgrammableObjectsEnabled,
  type DataSyncDeliveryPolicy,
  type DataSyncIncrementalPolicy,
  type DataSyncRouteCapability,
  type DataSyncTaskDefinition,
  type DataSyncTriggerPolicy,
} from '../model';
import type { TaskPatchUpdater } from '../taskEditor/taskEditorModel';
import type { DataSyncWorkbenchTranslate } from '../text';
import { DataSyncProgrammableObjectsSection } from './DataSyncProgrammableObjectsSection';

export interface DataSyncStudioStrategyPopoverProps {
  task: DataSyncTaskDefinition;
  capability?: DataSyncRouteCapability;
  t: DataSyncWorkbenchTranslate;
  onPatch: (patch: TaskPatchUpdater) => void;
  onPatchDelivery: (patch: Partial<DataSyncDeliveryPolicy>) => void;
  onPatchTrigger: (trigger: DataSyncTriggerPolicy) => void;
}

// Advanced delivery, incremental watermark, and trigger policy popover.
export const DataSyncStudioStrategyPopover: React.FC<DataSyncStudioStrategyPopoverProps> = ({
  task,
  capability,
  t,
  onPatch,
  onPatchDelivery,
  onPatchTrigger,
}) => {
  const rowIsolationAvailable = canUseDataSyncRowErrorIsolation(task);
  const canConfigureWatermark = task.kind === 'reconcile';
  const isCdc = task.kind === 'cdc';
  const canCreateRollbackSnapshot = !isCdc && task.kind !== 'compare' && task.kind !== 'backup';
  const showPgCdcOptions =
    isCdc && task.incremental.mode === 'cdc' && isPostgresCdcSourceType(task.source.type);

  const patchIncrementalMode = (mode: 'snapshot' | 'watermark') => {
    const nextIncremental: DataSyncIncrementalPolicy =
      mode === 'watermark'
        ? {
            mode: 'watermark',
            column: task.incremental.mode === 'watermark' ? task.incremental.column : '',
            tieBreaker: task.incremental.mode === 'watermark' ? task.incremental.tieBreaker : '',
            overlapWindowMs:
              task.incremental.mode === 'watermark' ? task.incremental.overlapWindowMs : 0,
          }
        : { mode: 'snapshot' };
    const needsDeliveryUpdate =
      (mode === 'watermark' && task.delivery.writeMode === 'append') ||
      (mode === 'watermark' && hasDataSyncProgrammableObjectsEnabled(task.delivery.programmableObjects));
    onPatch({
      incremental: nextIncremental,
      ...(needsDeliveryUpdate
        ? {
            delivery: {
              ...task.delivery,
              ...(mode === 'watermark' && task.delivery.writeMode === 'append'
                ? { writeMode: 'upsert' as const }
                : {}),
              ...(mode === 'watermark' ? { programmableObjects: undefined } : {}),
            },
          }
        : {}),
    });
  };

  return (
    <div
      className="gn-ds-strategy-popover"
      role="dialog"
      aria-label={t('studio.strategy.popover_title')}
      data-studio-strategy-popover="true"
    >
      <div className="gn-ds-strategy-popover__head">
        <strong>{t('studio.strategy.popover_title')}</strong>
      </div>

      <div className="gn-ds-strategy-popover__grid">
        <label className="gn-ds-form-row">
          <span>{t('studio.strategy.batch_size')}</span>
          <input
            type="number"
            min={1}
            max={10000}
            className="gn-ds-input gn-ds-mono"
            value={task.delivery.batchSize}
            onChange={(event) => {
              const batchSize = Math.max(1, Number(event.target.value) || 500);
              onPatchDelivery({ batchSize, commitEvery: batchSize });
            }}
          />
        </label>

        {!isCdc ? (
          <label className="gn-ds-form-row" title={t('studio.strategy.table_concurrency_hint')}>
            <span>{t('studio.strategy.table_concurrency')}</span>
            <input
              type="number"
              min={0}
              max={64}
              step={1}
              className="gn-ds-input gn-ds-mono"
              data-strategy-control="table-concurrency"
              aria-label={t('studio.strategy.table_concurrency')}
              value={task.delivery.tableConcurrency}
              onChange={(event) => {
                const parsed = Number(event.target.value);
                const tableConcurrency = Number.isFinite(parsed)
                  ? Math.min(64, Math.max(0, Math.trunc(parsed || 0)))
                  : 0;
                onPatchDelivery({ tableConcurrency });
              }}
            />
          </label>
        ) : null}

        <label className="gn-ds-form-row">
          <span>{t('studio.strategy.error_policy')}</span>
          <select
            className="gn-ds-select"
            data-strategy-control="error-policy"
            value={rowIsolationAvailable ? task.delivery.errorPolicy : 'stop'}
            onChange={(event) => {
              const errorPolicy = event.target.value as DataSyncDeliveryPolicy['errorPolicy'];
              onPatchDelivery({
                errorPolicy,
                captureErrorPayload: errorPolicy === 'quarantine',
              });
            }}
          >
            <option value="stop">{t('delivery.error.stop')}</option>
            <option value="skip" disabled={!rowIsolationAvailable}>
              {t('delivery.error.skip')}
            </option>
            <option value="quarantine" disabled={!rowIsolationAvailable}>
              {t('delivery.error.quarantine')}
            </option>
          </select>
        </label>

        {canConfigureWatermark ? (
          <label className="gn-ds-form-row">
            <span>{t('studio.strategy.incremental_mode')}</span>
            <select
              className="gn-ds-select"
              data-strategy-control="incremental-mode"
              value={task.incremental.mode === 'watermark' ? 'watermark' : 'snapshot'}
              onChange={(event) =>
                patchIncrementalMode(event.target.value as 'snapshot' | 'watermark')
              }
            >
              <option value="snapshot">{t('incremental.snapshot')}</option>
              <option value="watermark">{t('incremental.watermark')}</option>
            </select>
          </label>
        ) : null}

        {isCdc ? (
          <label className="gn-ds-form-row">
            <span>{t('studio.strategy.trigger_mode')}</span>
            <input
              type="text"
              readOnly
              className="gn-ds-input"
              data-strategy-control="cdc-trigger-readonly"
              value={t('studio.strategy.cdc_continuous_note')}
            />
          </label>
        ) : (
          <label className="gn-ds-form-row">
            <span>{t('studio.strategy.trigger_mode')}</span>
            <select
              className="gn-ds-select"
              value={task.trigger.mode}
              onChange={(event) => {
                const mode = event.target.value as DataSyncTriggerPolicy['mode'];
                if (mode === 'manual') onPatchTrigger({ mode: 'manual' });
                else if (mode === 'interval') {
                  onPatchTrigger({ mode: 'interval', intervalSeconds: 300, timezone: 'Asia/Shanghai' });
                } else {
                  onPatchTrigger({
                    mode: 'cron',
                    expression: '*/15 * * * *',
                    timezone: 'Asia/Shanghai',
                    overlap: 'skip',
                  });
                }
              }}
            >
              <option value="manual">{t('trigger.manual')}</option>
              <option value="interval">{t('trigger.interval')}</option>
              <option value="cron">{t('trigger.cron')}</option>
            </select>
          </label>
        )}

        {task.trigger.mode === 'interval' ? (
          <label className="gn-ds-form-row">
            <span>{t('trigger.interval')}</span>
            <input
              type="number"
              min={60}
              step={1}
              className="gn-ds-input gn-ds-mono"
              value={task.trigger.intervalSeconds}
              onChange={(event) =>
                onPatchTrigger({
                  mode: 'interval',
                  intervalSeconds: Math.max(60, Math.trunc(Number(event.target.value) || 60)),
                  timezone:
                    task.trigger.mode === 'interval'
                      ? task.trigger.timezone
                      : 'Asia/Shanghai',
                })
              }
            />
          </label>
        ) : null}
      </div>

      {task.incremental.mode === 'watermark' ? (
        <div className="gn-ds-strategy-popover__grid">
          <label className="gn-ds-form-row">
            <span>{t('incremental.watermark_column')}</span>
            <input
              type="text"
              className="gn-ds-input gn-ds-mono"
              data-strategy-control="watermark-column"
              value={task.incremental.column}
              placeholder="updated_at"
              onChange={(event) => {
                if (task.incremental.mode !== 'watermark') return;
                onPatch({
                  incremental: {
                    ...task.incremental,
                    column: event.target.value,
                  },
                });
              }}
            />
          </label>
          <label className="gn-ds-form-row">
            <span>{t('incremental.tie_breaker')}</span>
            <input
              type="text"
              className="gn-ds-input gn-ds-mono"
              value={task.incremental.tieBreaker}
              placeholder="id"
              onChange={(event) => {
                if (task.incremental.mode !== 'watermark') return;
                onPatch({
                  incremental: {
                    ...task.incremental,
                    tieBreaker: event.target.value,
                  },
                });
              }}
            />
          </label>
        </div>
      ) : null}

      {task.trigger.mode === 'cron' ? (
        <div className="gn-ds-strategy-popover__cron">
          <DataSyncCronTriggerFields trigger={task.trigger} t={t} onPatch={onPatchTrigger} />
        </div>
      ) : null}

      {showPgCdcOptions && task.incremental.mode === 'cdc' ? (
        <div className="gn-ds-strategy-popover__grid" data-strategy-control="pg-cdc-options">
          <label className="gn-ds-form-row">
            <span>{t('studio.strategy.cdc_slot_name')}</span>
            <input
              type="text"
              className="gn-ds-input gn-ds-mono"
              data-strategy-control="cdc-slot-name"
              value={task.incremental.slotName || ''}
              placeholder={t('studio.strategy.cdc_slot_placeholder')}
              onChange={(event) => {
                if (task.incremental.mode !== 'cdc') return;
                onPatch({
                  incremental: {
                    ...task.incremental,
                    slotName: event.target.value,
                  },
                });
              }}
            />
          </label>
          <label className="gn-ds-form-row">
            <span>{t('studio.strategy.cdc_pub_name')}</span>
            <input
              type="text"
              className="gn-ds-input gn-ds-mono"
              data-strategy-control="cdc-publication-name"
              value={task.incremental.publicationName || ''}
              placeholder={t('studio.strategy.cdc_pub_placeholder')}
              onChange={(event) => {
                if (task.incremental.mode !== 'cdc') return;
                onPatch({
                  incremental: {
                    ...task.incremental,
                    publicationName: event.target.value,
                  },
                });
              }}
            />
          </label>
        </div>
      ) : null}

      <div className="gn-ds-strategy-popover__checks">
        {canCreateRollbackSnapshot ? (
          <label className="gn-ds-check-row" data-studio-create-rollback-snapshot="true">
            <input
              type="checkbox"
              checked={Boolean(task.delivery.createRollbackSnapshot)}
              onChange={(event) => {
                const enabled = event.target.checked;
                saveDataSyncRollbackSnapshotPreference(enabled);
                onPatchDelivery({ createRollbackSnapshot: enabled });
              }}
            />
            <span>{t('studio.strategy.rollback_snapshot')}</span>
          </label>
        ) : null}
        {!isCdc ? (
          <>
            <label className="gn-ds-check-row">
              <input
                type="checkbox"
                checked={Boolean(task.delivery.createIndexes)}
                onChange={(event) =>
                  onPatchDelivery({
                    createIndexes: event.target.checked,
                    ...(event.target.checked
                      ? { errorPolicy: 'stop' as const, captureErrorPayload: false }
                      : {}),
                  })
                }
              />
              <span>{t('studio.strategy.create_indexes')}</span>
            </label>
            <label className="gn-ds-check-row gn-ds-check-row--danger">
              <input
                type="checkbox"
                checked={Boolean(task.delivery.dropTargetBeforeSync)}
                onChange={(event) =>
                  onPatchDelivery({
                    dropTargetBeforeSync: event.target.checked,
                    ...(event.target.checked
                      ? {
                          errorPolicy: 'stop' as const,
                          captureErrorPayload: false,
                          propagateDeletes: false,
                          autoAddColumns: false,
                        }
                      : {}),
                  })
                }
              />
              <span>{t('studio.strategy.drop_before_sync')}</span>
            </label>
          </>
        ) : null}
        <label className="gn-ds-check-row gn-ds-check-row--danger">
          <input
            type="checkbox"
            checked={Boolean(task.delivery.propagateDeletes)}
            disabled={Boolean(task.delivery.dropTargetBeforeSync)}
            onChange={(event) =>
              onPatchDelivery({
                propagateDeletes: event.target.checked,
                ...(event.target.checked && task.kind !== 'cdc'
                  ? { errorPolicy: 'stop' as const, captureErrorPayload: false }
                  : {}),
              })
            }
          />
          <span>{t('studio.strategy.propagate_deletes')}</span>
        </label>
      </div>

      {(task.kind === 'migration' || task.kind === 'reconcile') &&
      task.incremental.mode === 'snapshot' ? (
        <DataSyncProgrammableObjectsSection
          task={task}
          capability={capability}
          t={t}
          onPatch={onPatch}
          onPatchDelivery={onPatchDelivery}
        />
      ) : null}
    </div>
  );
};
