import React, { useMemo, useState } from 'react';

import type {
  DataSyncObjectMetadata,
  DataSyncTableMapping,
  DataSyncTaskKind,
} from '../model';
import { taskCanCreateTargetForSource } from '../modelTaskKinds';
import { normalizeName, targetStatus } from '../mappingTable/dataSyncMappingStatus';
import type { DataSyncWorkbenchTranslate } from '../text';
import type { DataSyncMetadataResult } from '../useDataSyncMetadata';

type ObjectFilter = 'all' | 'selected' | 'create' | 'existing';

export interface DataSyncStudioObjectListProps {
  taskKind: DataSyncTaskKind;
  sourceType?: string;
  mappings: DataSyncTableMapping[];
  selectedMappingId: string;
  sourceObjects: DataSyncMetadataResult<DataSyncObjectMetadata>;
  targetObjects: DataSyncMetadataResult<DataSyncObjectMetadata>;
  endpointsReady: boolean;
  selectionBusy?: boolean;
  t: DataSyncWorkbenchTranslate;
  onSelectMapping: (mappingId: string) => void;
  onToggleSourceObject: (sourceName: string, checked: boolean) => void;
  onToggleAllFiltered: (sourceNames: string[], checked: boolean) => void;
  onBulkTargetMode: (mode: DataSyncTableMapping['targetMode']) => void;
  onRefresh: () => void;
}

type UnifiedObjectRow = {
  key: string;
  sourceName: string;
  targetName: string;
  tableKind?: DataSyncObjectMetadata['tableKind'];
  parentStable?: string;
  mapping: DataSyncTableMapping | null;
  checked: boolean;
  targetExists: boolean;
  needsCreate: boolean;
};

// Left 38% full-height object catalog + selection pane for Page 1 Task Config.
export const DataSyncStudioObjectList: React.FC<DataSyncStudioObjectListProps> = ({
  taskKind,
  sourceType,
  mappings,
  selectedMappingId,
  sourceObjects,
  targetObjects,
  endpointsReady,
  selectionBusy = false,
  t,
  onSelectMapping,
  onToggleSourceObject,
  onToggleAllFiltered,
  onBulkTargetMode,
  onRefresh,
}) => {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<ObjectFilter>('all');
  const canCreate = taskCanCreateTargetForSource(taskKind, sourceType);

  const targetReady = targetObjects.status === 'ready';
  const targetNameSet = useMemo(
    () => new Set(targetObjects.items.map((item) => normalizeName(item.name))),
    [targetObjects.items],
  );

  const rows = useMemo<UnifiedObjectRow[]>(() => {
    const mappingBySource = new Map<string, DataSyncTableMapping>();
    mappings.forEach((mapping) => {
      const key = normalizeName(mapping.sourceObject);
      if (key) mappingBySource.set(key, mapping);
    });

    const result: UnifiedObjectRow[] = [];
    const seen = new Set<string>();

    sourceObjects.items
      .filter((item) => item.kind !== 'view')
      .forEach((item) => {
        const key = normalizeName(item.name);
        if (!key || seen.has(key)) return;
        seen.add(key);
        const mapping = mappingBySource.get(key) || null;
        const targetName = mapping?.targetObject || item.name;
        const exists = targetNameSet.has(normalizeName(targetName));
        result.push({
          key,
          sourceName: item.name,
          targetName,
          tableKind: item.tableKind,
          parentStable: item.parentStable,
          mapping,
          checked: Boolean(mapping && mapping.enabled),
          targetExists: exists,
          needsCreate: !exists,
        });
      });

    // Preserve any existing mappings whose source objects are not yet in catalog.
    mappings.forEach((mapping) => {
      const key = normalizeName(mapping.sourceObject);
      if (!key || seen.has(key)) return;
      seen.add(key);
      const targetName = mapping.targetObject || mapping.sourceObject;
      const exists =
        targetObjects.status === 'ready'
          ? targetStatus(mapping, targetObjects) === 'exists'
          : false;
      result.push({
        key,
        sourceName: mapping.sourceObject,
        targetName,
        mapping,
        checked: mapping.enabled,
        targetExists: exists,
        needsCreate: !exists,
      });
    });

    return result;
  }, [mappings, sourceObjects.items, targetNameSet, targetObjects]);

  const counts = useMemo(
    () => ({
      all: rows.length,
      selected: rows.filter((row) => row.checked).length,
      create: rows.filter((row) => row.needsCreate).length,
      existing: rows.filter((row) => row.targetExists).length,
    }),
    [rows],
  );

  const filteredRows = useMemo(() => {
    const needle = normalizeName(search);
    return rows.filter((row) => {
      if (filter === 'selected' && !row.checked) return false;
      if (filter === 'create' && !row.needsCreate) return false;
      if (filter === 'existing' && !row.targetExists) return false;
      if (
        needle &&
        !normalizeName(row.sourceName).includes(needle) &&
        !normalizeName(row.targetName).includes(needle)
      ) {
        return false;
      }
      return true;
    });
  }, [filter, rows, search]);

  const filteredCheckedCount = filteredRows.filter((row) => row.checked).length;
  const allFilteredChecked =
    filteredRows.length > 0 && filteredCheckedCount === filteredRows.length;
  const someFilteredChecked = filteredCheckedCount > 0 && !allFilteredChecked;
  const isCompare = taskKind === 'compare';

  return (
    <aside className="gn-ds-object-pane" data-studio-object-list="true">
      <div className="gn-ds-object-pane__head">
        <div className="gn-ds-object-pane__title-row">
          <strong>{t(isCompare ? 'studio.objects.title_compare' : 'studio.objects.title')}</strong>
          <span className="gn-ds-badge gn-ds-badge--neutral">
            {t('studio.objects.count', { count: counts.all })}
          </span>
        </div>
        <button
          type="button"
          className="gn-ds-btn gn-ds-btn--ghost gn-ds-btn--xs"
          title={t('studio.objects.refresh')}
          disabled={!endpointsReady || sourceObjects.status === 'loading'}
          onClick={onRefresh}
        >
          ↻
        </button>
      </div>

      <div className="gn-ds-object-pane__controls">
        <input
          type="search"
          className="gn-ds-input"
          value={search}
          placeholder={t('studio.objects.search')}
          aria-label={t('studio.objects.search')}
          onChange={(event) => setSearch(event.target.value)}
        />
        <div className="gn-ds-filter-pills" role="tablist">
          {(
            [
              ['all', t('studio.objects.filter_all', { count: counts.all })],
              ['selected', t('studio.objects.filter_selected', { count: counts.selected })],
              ['create', t('studio.objects.filter_create', { count: counts.create })],
              ['existing', t('studio.objects.filter_existing', { count: counts.existing })],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={filter === key}
              className="gn-ds-filter-pill"
              data-active={filter === key ? 'true' : 'false'}
              onClick={() => setFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="gn-ds-object-pane__bulk">
          <label className="gn-ds-check-row">
            <input
              type="checkbox"
              checked={allFilteredChecked}
              disabled={selectionBusy || filteredRows.length === 0}
              ref={(el) => {
                if (el) el.indeterminate = someFilteredChecked;
              }}
              onChange={() =>
                onToggleAllFiltered(
                  filteredRows.map((row) => row.sourceName),
                  !(allFilteredChecked || someFilteredChecked),
                )
              }
            />
            <span>{t('studio.objects.select_all')}</span>
          </label>
          <span className="gn-ds-object-pane__bulk-spacer" />
          {canCreate && counts.selected > 0 ? (
            <div className="gn-ds-object-pane__bulk-actions">
              <button
                type="button"
                className="gn-ds-link-btn"
                onClick={() => onBulkTargetMode('create_or_reuse')}
              >
                {t('studio.objects.bulk_auto_create')}
              </button>
              <button
                type="button"
                className="gn-ds-link-btn"
                onClick={() => onBulkTargetMode('existing_only')}
              >
                {t('studio.objects.bulk_existing_only')}
              </button>
            </div>
          ) : null}
        </div>
      </div>

      <div className="gn-ds-object-pane__list">
        {!endpointsReady ? (
          <div className="gn-ds-pane-empty">{t('studio.objects.empty_endpoints')}</div>
        ) : sourceObjects.status === 'loading' && rows.length === 0 ? (
          <div className="gn-ds-pane-empty">{t('mapping.loading_title')}</div>
        ) : filteredRows.length === 0 ? (
          <div className="gn-ds-pane-empty">{t('studio.objects.empty_list')}</div>
        ) : (
          filteredRows.map((row) => {
            const isSelected = Boolean(row.mapping && row.mapping.id === selectedMappingId);
            const badgeTone = !row.checked
              ? 'neutral'
              : !targetReady
                ? 'neutral'
                : row.targetExists
                  ? 'success'
                  : row.mapping?.targetMode === 'create_or_reuse'
                    ? 'accent'
                    : 'warning';
            const badgeText = !row.checked
              ? t('studio.objects.badge_disabled')
              : !targetReady
                ? t('studio.objects.badge_checking')
                : row.targetExists
                  ? t('studio.objects.badge_existing')
                  : row.mapping?.targetMode === 'create_or_reuse'
                    ? t('studio.objects.badge_create')
                    : t('studio.objects.badge_missing');
            const pkLabel =
              row.mapping && row.mapping.keyColumns.length > 0
                ? t('studio.objects.pk_prefix', { keys: row.mapping.keyColumns.join(', ') })
                : '';
            const colLabel =
              row.mapping && row.mapping.fields.length > 0
                ? t('studio.objects.cols_count', { count: row.mapping.fields.length })
                : t('studio.objects.cols_auto');
            const selectRow = () => {
              if (row.mapping) {
                onSelectMapping(row.mapping.id);
              } else {
                onToggleSourceObject(row.sourceName, true);
              }
            };

            return (
              <div
                key={row.key}
                role="button"
                tabIndex={0}
                className="gn-ds-object-card"
                data-selected={isSelected ? 'true' : 'false'}
                data-checked={row.checked ? 'true' : 'false'}
                data-mapping-id={row.mapping?.id || ''}
                onClick={selectRow}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    selectRow();
                  }
                }}
              >
                <input
                  type="checkbox"
                  checked={row.checked}
                  disabled={selectionBusy}
                  aria-label={row.sourceName}
                  onClick={(event) => event.stopPropagation()}
                  onChange={(event) => onToggleSourceObject(row.sourceName, event.target.checked)}
                />
                <div className="gn-ds-object-card__body">
                  <div className="gn-ds-object-card__title gn-ds-mono" title={`${row.sourceName} → ${row.targetName}`}>
                    <span>{row.sourceName}</span>
                    {row.targetName && row.targetName !== row.sourceName ? (
                      <span className="gn-ds-object-card__arrow">→ {row.targetName}</span>
                    ) : null}
                  </div>
                  <div className="gn-ds-object-card__meta">
                    <span className={`gn-ds-badge gn-ds-badge--${badgeTone}`}>{badgeText}</span>
                    {row.tableKind ? (() => {
                      const tableKind = row.tableKind;
                      const kindLabel =
                        tableKind === 'child' && row.parentStable
                          ? t('studio.objects.kind_child_of', { parent: row.parentStable })
                          : t(`studio.objects.kind_${tableKind}`);
                      return (
                        <span
                          className={`gn-ds-badge gn-ds-badge--tdengine-kind gn-ds-badge--${tableKind === 'stable' ? 'accent' : 'neutral'}`}
                          data-tdengine-table-kind={tableKind}
                          onMouseEnter={(event) => {
                            const el = event.currentTarget;
                            if (el.scrollWidth > el.clientWidth + 1) {
                              el.title = kindLabel;
                            } else {
                              el.removeAttribute('title');
                            }
                          }}
                        >
                          {kindLabel}
                        </span>
                      );
                    })() : null}
                    {pkLabel ? <span className="gn-ds-object-card__pk gn-ds-mono">{pkLabel}</span> : null}
                    <span className="gn-ds-object-card__cols">{colLabel}</span>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};
