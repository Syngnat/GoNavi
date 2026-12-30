import React from 'react';

import {
  hasDataSyncProgrammableObjectsEnabled,
  type DataSyncDeliveryPolicy,
  type DataSyncProgrammableConflictPolicy,
  type DataSyncProgrammableObjectOptions,
  type DataSyncRouteCapability,
  type DataSyncTaskDefinition,
} from '../model';
import type { TaskPatchUpdater } from '../taskEditor/taskEditorModel';
import type { DataSyncWorkbenchTranslate } from '../text';

export interface DataSyncProgrammableObjectsSectionProps {
  task: DataSyncTaskDefinition;
  capability?: DataSyncRouteCapability;
  t: DataSyncWorkbenchTranslate;
  onPatch: (patch: TaskPatchUpdater) => void;
  onPatchDelivery: (patch: Partial<DataSyncDeliveryPolicy>) => void;
}

const MYSQL_FAMILY_TYPES = new Set([
  'mysql',
  'mariadb',
  'tidb',
  'oceanbase',
  'goldendb',
  'greatdb',
  'gdb',
  'gbase8a',
  'diros',
  'doris',
  'starrocks',
]);

export const summarizeProgrammableObjects = (
  opts: DataSyncProgrammableObjectOptions | undefined,
  t: DataSyncWorkbenchTranslate,
): string => {
  if (!hasDataSyncProgrammableObjectsEnabled(opts)) {
    return t('studio.programmable.pill_none');
  }
  const labels: string[] = [];
  if (opts?.includeViews) labels.push(t('studio.programmable.kind_view'));
  if (opts?.includeFunctions) labels.push(t('studio.programmable.kind_function'));
  if (opts?.includeProcedures) labels.push(t('studio.programmable.kind_procedure'));
  if (opts?.includeTriggers) labels.push(t('studio.programmable.kind_trigger'));
  return labels.join(' · ');
};

export const DataSyncProgrammableObjectsSection: React.FC<
  DataSyncProgrammableObjectsSectionProps
> = ({ task, capability, t, onPatch, onPatchDelivery }) => {
  const isCompare = task.kind === 'compare';
  const current: DataSyncProgrammableObjectOptions = task.delivery.programmableObjects || {};
  const anyEnabled = hasDataSyncProgrammableObjectsEnabled(current);
  const progCap = capability?.programmableObjects;
  const capKnown = Boolean(progCap && (capability?.level !== 'unknown' || progCap.sourceFamily || progCap.targetFamily));

  const showStripDefiner = capKnown
    ? progCap?.supportsStripDefiner === true
    : MYSQL_FAMILY_TYPES.has(task.source.type.trim().toLowerCase()) ||
      MYSQL_FAMILY_TYPES.has(task.target.type.trim().toLowerCase());

  const updateOptions = (patch: Partial<DataSyncProgrammableObjectOptions>) => {
    const next: DataSyncProgrammableObjectOptions = {
      ...current,
      ...patch,
    };
    const enabled = hasDataSyncProgrammableObjectsEnabled(next);
    const nextDelivery: Partial<DataSyncDeliveryPolicy> = {
      programmableObjects: enabled ? next : undefined,
      ...(enabled && !isCompare
        ? { errorPolicy: 'stop' as const, captureErrorPayload: false }
        : {}),
    };
    if (enabled && !isCompare && (task.content === 'data' || !task.content)) {
      onPatch({
        content: 'both',
        delivery: { ...task.delivery, ...nextDelivery },
      });
      return;
    }
    if (enabled && isCompare && (!task.compareMode || task.compareMode === 'data')) {
      onPatch({
        compareMode: task.compareMode === 'data' ? 'both' : 'schema',
        delivery: { ...task.delivery, ...nextDelivery },
      });
      return;
    }
    onPatchDelivery(nextDelivery);
  };

  const resolveUnsupportedTitle = (supported: boolean | undefined, reason?: string): string | undefined => {
    if (!capKnown || supported !== false) {
      if (reason === 'cross_dialect_best_effort') {
        return t('studio.programmable.hint_cross_dialect_view');
      }
      return undefined;
    }
    if (reason === 'cross_dialect_unsupported') {
      return t('studio.programmable.reason_cross_dialect');
    }
    if (reason === 'target_read_only') {
      return t('studio.programmable.reason_target_readonly');
    }
    return t('studio.programmable.reason_engine_unsupported');
  };

  const items: Array<{
    key: 'includeViews' | 'includeFunctions' | 'includeProcedures' | 'includeTriggers';
    label: string;
    checked: boolean;
    disabled: boolean;
    title?: string;
    crossNote?: boolean;
  }> = [
    {
      key: 'includeViews',
      label: t('studio.programmable.kind_view'),
      checked: Boolean(current.includeViews),
      disabled: !Boolean(current.includeViews) && capKnown && progCap?.views === false,
      title: resolveUnsupportedTitle(progCap?.views, progCap?.viewsReason),
      crossNote: progCap?.viewsReason === 'cross_dialect_best_effort',
    },
    {
      key: 'includeFunctions',
      label: t('studio.programmable.kind_function'),
      checked: Boolean(current.includeFunctions),
      disabled: !Boolean(current.includeFunctions) && capKnown && progCap?.functions === false,
      title: resolveUnsupportedTitle(progCap?.functions, progCap?.functionsReason),
    },
    {
      key: 'includeProcedures',
      label: t('studio.programmable.kind_procedure'),
      checked: Boolean(current.includeProcedures),
      disabled: !Boolean(current.includeProcedures) && capKnown && progCap?.procedures === false,
      title: resolveUnsupportedTitle(progCap?.procedures, progCap?.proceduresReason),
    },
    {
      key: 'includeTriggers',
      label: t('studio.programmable.kind_trigger'),
      checked: Boolean(current.includeTriggers),
      disabled: !Boolean(current.includeTriggers) && capKnown && progCap?.triggers === false,
      title: resolveUnsupportedTitle(progCap?.triggers, progCap?.triggersReason),
    },
  ];

  return (
    <div className="gn-ds-prog-section" data-studio-programmable-section="true">
      <div className="gn-ds-prog-section__head">
        <strong>{t('studio.programmable.title')}</strong>
        <span className="gn-ds-prog-section__hint">{t('studio.programmable.order_hint')}</span>
      </div>
      <div className="gn-ds-prog-grid">
        {items.map((item) => (
          <label
            key={item.key}
            className="gn-ds-prog-chip"
            data-checked={item.checked ? 'true' : 'false'}
            data-disabled={item.disabled ? 'true' : 'false'}
            title={item.title}
          >
            <input
              type="checkbox"
              data-programmable-toggle={item.key}
              checked={item.checked}
              disabled={item.disabled}
              onChange={(event) => updateOptions({ [item.key]: event.target.checked })}
            />
            <span>{item.label}</span>
          </label>
        ))}
      </div>

      {anyEnabled && !isCompare ? (
        <div className="gn-ds-prog-options">
          <label className="gn-ds-form-row">
            <span>{t('studio.programmable.conflict_policy')}</span>
            <select
              className="gn-ds-select"
              data-programmable-control="conflict-policy"
              value={current.conflictPolicy || 'replace'}
              onChange={(event) =>
                updateOptions({
                  conflictPolicy: event.target.value as DataSyncProgrammableConflictPolicy,
                })
              }
            >
              <option value="replace">{t('studio.programmable.conflict_replace')}</option>
              <option value="skip_existing">{t('studio.programmable.conflict_skip')}</option>
              <option value="drop_recreate">{t('studio.programmable.conflict_drop_recreate')}</option>
            </select>
          </label>
          {showStripDefiner ? (
            <label className="gn-ds-check-row">
              <input
                type="checkbox"
                data-programmable-control="strip-definer"
                checked={current.stripDefiner !== false}
                onChange={(event) => updateOptions({ stripDefiner: event.target.checked })}
              />
              <span>{t('studio.programmable.strip_definer')}</span>
            </label>
          ) : null}
        </div>
      ) : null}

      {capKnown && progCap?.crossDialect && anyEnabled ? (
        <p className="gn-ds-prog-section__note">{t('studio.programmable.hint_cross_dialect_note')}</p>
      ) : null}
    </div>
  );
};
