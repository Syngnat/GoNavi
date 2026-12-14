import React, { useMemo, useState } from 'react';

import type { DataSyncWorkbenchGateway } from '../gateway';
import {
  autoMatchDataSyncFields,
  type DataSyncDeliveryPolicy,
  type DataSyncFieldMapping,
  type DataSyncFieldMetadata,
  type DataSyncObjectMetadata,
  type DataSyncTableMapping,
  type DataSyncTaskDefinition,
} from '../model';
import { taskKindCanCreateTarget } from '../modelTaskKinds';
import { normalizeName } from '../mappingTable/dataSyncMappingStatus';
import type { DataSyncWorkbenchTranslate } from '../text';
import { useDataSyncFields, type DataSyncMetadataResult } from '../useDataSyncMetadata';
import { DataSyncMonacoSqlViewer } from './DataSyncMonacoSqlViewer';
import {
  buildStudioTableDdlPreview,
  effectiveEndpointNamespace,
  formatEngineBadge,
  isDamengPair,
  isSameEngineNativePair,
} from './studioDialectHelpers';

type InspectorTab = 'fields' | 'ddl' | 'policy';

const TRANSFORMS = ['', 'trim', 'lower', 'upper', 'string', 'int64', 'bool', 'date', 'timestamp', 'json'] as const;

export interface DataSyncStudioTableInspectorProps {
  task: DataSyncTaskDefinition;
  mapping: DataSyncTableMapping | null;
  gateway: DataSyncWorkbenchGateway;
  targetObjects: DataSyncMetadataResult<DataSyncObjectMetadata>;
  t: DataSyncWorkbenchTranslate;
  onChangeMapping: (mapping: DataSyncTableMapping) => void;
  onPatchDelivery: (patch: Partial<DataSyncDeliveryPolicy>) => void;
  onCopySql?: (sql: string) => Promise<boolean> | void;
}

const findFieldMeta = (items: DataSyncFieldMetadata[], name: string): DataSyncFieldMetadata | undefined =>
  items.find((item) => normalizeName(item.name) === normalizeName(name));

// Right 62% full-height table inspector: inline field mapping, native Monaco DDL preview, and table policy.
export const DataSyncStudioTableInspector: React.FC<DataSyncStudioTableInspectorProps> = ({
  task,
  mapping,
  gateway,
  targetObjects,
  t,
  onChangeMapping,
  onPatchDelivery,
  onCopySql,
}) => {
  const [activeTab, setActiveTab] = useState<InspectorTab>('fields');
  const sourceFields = useDataSyncFields(gateway, task.source, mapping?.sourceObject || '');
  const targetFields = useDataSyncFields(gateway, task.target, mapping?.targetObject || '');

  const targetExists = useMemo(() => {
    if (!mapping) return false;
    return targetObjects.items.some(
      (item) => normalizeName(item.name) === normalizeName(mapping.targetObject),
    );
  }, [mapping, targetObjects.items]);

  const damengNative = isDamengPair(task.source.type, task.target.type);
  const sameEngine = isSameEngineNativePair(task.source.type, task.target.type);
  const targetNamespace = effectiveEndpointNamespace(task.target);
  const sourceNamespace = effectiveEndpointNamespace(task.source);

  const ddlPreview = useMemo(() => {
    if (!mapping) return '';
    return buildStudioTableDdlPreview({
      mapping,
      sourceType: task.source.type,
      targetType: task.target.type,
      targetSchema: targetNamespace,
      targetExists,
      sourceFields: sourceFields.items,
      targetFields: targetFields.items,
      autoAddColumns: Boolean(task.delivery.autoAddColumns),
      createIndexes: Boolean(task.delivery.createIndexes),
    });
  }, [
    mapping,
    sourceFields.items,
    targetExists,
    targetFields.items,
    targetNamespace,
    task.delivery.autoAddColumns,
    task.delivery.createIndexes,
    task.source.type,
    task.target.type,
  ]);

  if (!mapping) {
    return (
      <section className="gn-ds-inspector gn-ds-inspector--empty" data-studio-inspector="empty">
        <div className="gn-ds-inspector__empty-box">
          <strong>{t('studio.inspector.empty_title')}</strong>
          <p>{t('studio.inspector.empty_desc')}</p>
        </div>
      </section>
    );
  }

  // Build effective display rows: either explicit custom field mappings or implicit pass-through from source metadata.
  const effectiveFieldRows: Array<{
    key: string;
    sourceName: string;
    sourceType: string;
    targetName: string;
    targetType: string;
    transform: string;
    enabled: boolean;
    isKey: boolean;
    statusTone: 'success' | 'accent' | 'warning' | 'neutral';
    statusLabel: string;
    explicit?: DataSyncFieldMapping;
  }> = (() => {
    const keySet = new Set(mapping.keyColumns.map(normalizeName));
    const explicitBySource = new Map(
      mapping.fields.map((field) => [normalizeName(field.sourceField), field]),
    );
    const hasExplicit = mapping.fields.length > 0;
    const baseSources =
      sourceFields.items.length > 0
        ? sourceFields.items
        : mapping.fields.map((field, index) => ({
            name: field.sourceField,
            type: field.sourceType,
            nullable: field.nullable,
            key: keySet.has(normalizeName(field.sourceField)),
            ordinal: index,
          }));

    return baseSources.map((srcField) => {
      const explicit = explicitBySource.get(normalizeName(srcField.name));
      const enabled = !hasExplicit || Boolean(explicit);
      const targetMeta = findFieldMeta(targetFields.items, explicit?.targetField || srcField.name);
      const targetName = explicit?.targetField || targetMeta?.name || srcField.name;
      const targetType = explicit?.targetType || targetMeta?.type || srcField.type;
      const isKey = keySet.has(normalizeName(srcField.name)) || (mapping.keyColumns.length === 0 && srcField.key);
      const isCaseAligned =
        Boolean(targetMeta) &&
        targetMeta!.name !== srcField.name &&
        normalizeName(targetMeta!.name) === normalizeName(srcField.name);
      const isNewCol = targetExists && targetFields.status === 'ready' && !targetMeta;
      const isCustom = Boolean(explicit && normalizeName(explicit.targetField) !== normalizeName(srcField.name));

      const statusTone: 'success' | 'accent' | 'warning' | 'neutral' = isNewCol
        ? 'warning'
        : isCaseAligned || isCustom
          ? 'accent'
          : 'success';
      const statusLabel = isNewCol
        ? t('studio.inspector.status_new_col')
        : isCaseAligned
          ? t('studio.inspector.status_case')
          : isCustom
            ? t('studio.inspector.status_custom')
            : sameEngine
              ? t('studio.inspector.status_native')
              : t('studio.inspector.status_matched');

      return {
        key: srcField.name,
        sourceName: srcField.name,
        sourceType: srcField.type,
        targetName,
        targetType,
        transform: explicit?.transform || '',
        enabled,
        isKey,
        statusTone,
        statusLabel,
        explicit,
      };
    });
  })();

  const materializeFields = (): DataSyncFieldMapping[] => {
    if (mapping.fields.length > 0) return mapping.fields;
    return sourceFields.items.map((sf, index) => {
      const targetMeta = findFieldMeta(targetFields.items, sf.name);
      return {
        id: `${mapping.id}:field:${index + 1}`,
        sourceField: sf.name,
        targetField: targetMeta?.name || sf.name,
        sourceType: sf.type,
        targetType: targetMeta?.type || sf.type,
        transform: '',
        nullable: targetMeta?.nullable ?? sf.nullable,
      };
    });
  };

  const toggleFieldIncluded = (sourceName: string, included: boolean) => {
    const base = materializeFields();
    if (!included) {
      onChangeMapping({
        ...mapping,
        fields: base.filter((field) => normalizeName(field.sourceField) !== normalizeName(sourceName)),
      });
      return;
    }
    if (base.some((field) => normalizeName(field.sourceField) === normalizeName(sourceName))) return;
    const srcMeta = findFieldMeta(sourceFields.items, sourceName);
    const tgtMeta = findFieldMeta(targetFields.items, sourceName);
    onChangeMapping({
      ...mapping,
      fields: [
        ...base,
        {
          id: `${mapping.id}:field:${base.length + 1}`,
          sourceField: sourceName,
          targetField: tgtMeta?.name || sourceName,
          sourceType: srcMeta?.type || '',
          targetType: tgtMeta?.type || srcMeta?.type || '',
          transform: '',
          nullable: tgtMeta?.nullable ?? srcMeta?.nullable ?? true,
        },
      ],
    });
  };

  const updateFieldProp = (sourceName: string, patch: Partial<DataSyncFieldMapping>) => {
    const base = materializeFields();
    onChangeMapping({
      ...mapping,
      fields: base.map((field) =>
        normalizeName(field.sourceField) === normalizeName(sourceName)
          ? { ...field, ...patch }
          : field,
      ),
    });
  };

  const toggleKeyColumn = (columnName: string) => {
    const normalized = normalizeName(columnName);
    const current = mapping.keyColumns;
    const exists = current.some((col) => normalizeName(col) === normalized);
    const nextKeys = exists
      ? current.filter((col) => normalizeName(col) !== normalized)
      : [...current, columnName];
    onChangeMapping({ ...mapping, keyColumns: nextKeys });
  };

  const canCreate = taskKindCanCreateTarget(task.kind);
  const srcPrefix = sourceNamespace ? `${sourceNamespace}.` : '';
  const tgtPrefix = targetNamespace ? `${targetNamespace}.` : '';

  return (
    <section className="gn-ds-inspector" data-studio-inspector={mapping.id}>
      <header className="gn-ds-inspector__head">
        <div className="gn-ds-inspector__route">
          <strong className="gn-ds-mono">
            {srcPrefix}{mapping.sourceObject} → {tgtPrefix}{mapping.targetObject}
          </strong>
          <span className={`gn-ds-badge gn-ds-badge--${targetExists ? 'success' : 'accent'}`}>
            {targetExists ? t('studio.objects.badge_existing') : t('studio.objects.badge_create')}
          </span>
          {damengNative ? (
            <span className="gn-ds-badge gn-ds-badge--dialect">
              {t('studio.inspector.dameng_native_badge')}
            </span>
          ) : sameEngine ? (
            <span className="gn-ds-badge gn-ds-badge--neutral">
              {t('studio.inspector.same_engine_badge', { engine: formatEngineBadge(task.target.type) })}
            </span>
          ) : null}
        </div>
        <label className="gn-ds-inspector__rename">
          <span>{t('studio.inspector.target_table')}</span>
          <input
            type="text"
            className="gn-ds-input gn-ds-mono"
            data-inspector-target-table="true"
            value={mapping.targetObject}
            onChange={(event) => onChangeMapping({ ...mapping, targetObject: event.target.value })}
          />
        </label>
      </header>

      <div className="gn-ds-inspector__tabs" role="tablist">
        {(
          [
            ['fields', `${t('studio.inspector.tab_fields')} (${effectiveFieldRows.length})`],
            ['ddl', t('studio.inspector.tab_ddl')],
            ['policy', t('studio.inspector.tab_policy')],
          ] as const
        ).map(([tabKey, label]) => (
          <button
            key={tabKey}
            type="button"
            role="tab"
            aria-selected={activeTab === tabKey}
            data-inspector-tab={tabKey}
            className="gn-ds-inspector__tab"
            data-active={activeTab === tabKey ? 'true' : 'false'}
            onClick={() => setActiveTab(tabKey)}
          >
            {label}
          </button>
        ))}
        <span className="gn-ds-inspector__tabs-spacer" />
        {activeTab === 'fields' ? (
          <div className="gn-ds-inspector__tab-actions">
            <button
              type="button"
              className="gn-ds-link-btn"
              disabled={sourceFields.status !== 'ready'}
              onClick={() =>
                onChangeMapping({
                  ...mapping,
                  fields: autoMatchDataSyncFields(
                    mapping.id,
                    sourceFields.items,
                    targetFields.items,
                    mapping.fields,
                  ),
                })
              }
            >
              {t('studio.inspector.auto_match')}
            </button>
            {mapping.fields.length > 0 ? (
              <button
                type="button"
                className="gn-ds-link-btn"
                onClick={() => onChangeMapping({ ...mapping, fields: [] })}
              >
                {t('studio.inspector.reset_auto')}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="gn-ds-inspector__body">
        {activeTab === 'fields' ? (
          sourceFields.status === 'loading' && effectiveFieldRows.length === 0 ? (
            <div className="gn-ds-pane-empty">{t('metadata.loading_fields')}</div>
          ) : effectiveFieldRows.length === 0 ? (
            <div className="gn-ds-pane-empty">{t('field_mapping.empty_desc')}</div>
          ) : (
            <div className="gn-ds-field-grid-wrap">
              <table className="gn-ds-field-table">
                <thead>
                  <tr>
                    <th className="gn-ds-col-check" />
                    <th>{t('studio.inspector.col_source')}</th>
                    <th>{t('studio.inspector.col_status')}</th>
                    <th>{t('studio.inspector.col_target')}</th>
                    <th className="gn-ds-col-pk">{t('studio.inspector.col_pk')}</th>
                    <th>{t('studio.inspector.col_transform')}</th>
                  </tr>
                </thead>
                <tbody>
                  {effectiveFieldRows.map((row) => (
                    <tr key={row.key} data-field-disabled={row.enabled ? 'false' : 'true'}>
                      <td className="gn-ds-col-check">
                        <input
                          type="checkbox"
                          checked={row.enabled}
                          aria-label={row.sourceName}
                          onChange={(event) => toggleFieldIncluded(row.sourceName, event.target.checked)}
                        />
                      </td>
                      <td>
                        <div className="gn-ds-field-cell">
                          <strong className="gn-ds-mono">{row.sourceName}</strong>
                          <small className="gn-ds-mono">{row.sourceType || '—'}</small>
                        </div>
                      </td>
                      <td>
                        <span className={`gn-ds-badge gn-ds-badge--${row.statusTone}`}>
                          {row.statusLabel}
                        </span>
                      </td>
                      <td>
                        <div className="gn-ds-field-target-edit">
                          <input
                            type="text"
                            className="gn-ds-input gn-ds-mono"
                            disabled={!row.enabled}
                            value={row.targetName}
                            onChange={(event) =>
                              updateFieldProp(row.sourceName, { targetField: event.target.value })
                            }
                          />
                          <small className="gn-ds-mono">{row.targetType || '—'}</small>
                        </div>
                      </td>
                      <td className="gn-ds-col-pk">
                        <button
                          type="button"
                          className="gn-ds-pk-btn"
                          data-active={row.isKey ? 'true' : 'false'}
                          aria-pressed={row.isKey}
                          onClick={() => toggleKeyColumn(row.sourceName)}
                        >
                          PK
                        </button>
                      </td>
                      <td>
                        <select
                          className="gn-ds-select gn-ds-mono"
                          disabled={!row.enabled}
                          value={row.transform}
                          onChange={(event) =>
                            updateFieldProp(row.sourceName, { transform: event.target.value })
                          }
                        >
                          {TRANSFORMS.map((tr) => (
                            <option key={tr || 'none'} value={tr}>
                              {tr || t('field_mapping.transform_identity')}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : activeTab === 'ddl' ? (
          <DataSyncMonacoSqlViewer
            sql={ddlPreview}
            dialect={task.target.type || task.source.type}
            height="100%"
            title={`${tgtPrefix}${mapping.targetObject}`}
            t={t}
            onCopy={onCopySql}
          />
        ) : (
          <div className="gn-ds-policy-panel">
            <label className="gn-ds-form-row">
              <span>{t('studio.inspector.policy_target_mode')}</span>
              <select
                className="gn-ds-select"
                value={mapping.targetMode}
                disabled={!canCreate}
                onChange={(event) =>
                  onChangeMapping({
                    ...mapping,
                    targetMode: event.target.value as DataSyncTableMapping['targetMode'],
                  })
                }
              >
                <option value="create_or_reuse" disabled={!canCreate}>
                  {t('mapping.create_or_reuse')}
                </option>
                <option value="existing_only">{t('mapping.existing_only')}</option>
              </select>
            </label>
            <label className="gn-ds-form-row">
              <span>{t('studio.inspector.policy_keys')}</span>
              <input
                type="text"
                className="gn-ds-input gn-ds-mono"
                value={mapping.keyColumns.join(', ')}
                placeholder={t('mapping.key_placeholder')}
                onChange={(event) =>
                  onChangeMapping({
                    ...mapping,
                    keyColumns: event.target.value
                      .split(',')
                      .map((part) => part.trim())
                      .filter(Boolean),
                  })
                }
              />
            </label>
            <div className="gn-ds-policy-panel__toggles">
              <label className="gn-ds-check-row">
                <input
                  type="checkbox"
                  checked={Boolean(task.delivery.autoAddColumns)}
                  onChange={(event) => onPatchDelivery({ autoAddColumns: event.target.checked })}
                />
                <span>{t('studio.inspector.policy_auto_add')}</span>
              </label>
              <label className="gn-ds-check-row">
                <input
                  type="checkbox"
                  checked={Boolean(task.delivery.createIndexes)}
                  onChange={(event) => onPatchDelivery({ createIndexes: event.target.checked })}
                />
                <span>{t('studio.inspector.policy_indexes')}</span>
              </label>
            </div>
          </div>
        )}
      </div>

      {damengNative ? (
        <footer className="gn-ds-inspector__footer" data-dameng-native-note="true">
          <span>{t('studio.inspector.dameng_native_note')}</span>
        </footer>
      ) : null}
    </section>
  );
};
