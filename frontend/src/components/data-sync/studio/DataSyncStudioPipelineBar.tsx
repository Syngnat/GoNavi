import React, { useEffect, useRef, useState } from 'react';

import { DataSyncConnectionTreeSelect } from '../DataSyncConnectionTreeSelect';
import { DataSyncCronTriggerFields } from '../DataSyncCronTriggerFields';
import { DataSyncDatabaseField } from '../DataSyncDatabaseField';
import type { DataSyncWorkbenchGateway } from '../gateway';
import {
  type DataSyncConnectionTreeItem,
  type DataSyncDeliveryPolicy,
  type DataSyncEndpointRef,
  type DataSyncRouteCapability,
  type DataSyncSavedConnectionView,
  type DataSyncTaskDefinition,
  type DataSyncTriggerPolicy,
} from '../model';
import { taskKindCanCreateTarget } from '../modelTaskKinds';
import { clearEndpointMappings, type TaskPatchUpdater } from '../taskEditor/taskEditorModel';
import type { DataSyncWorkbenchTranslate } from '../text';
import { useDataSyncDatabases, useDataSyncSavedConnections } from '../useDataSyncMetadata';
import {
  engineUsesSingleSchemaNamespace,
  engineUsesTwoLevelSchema,
  formatEngineBadge,
} from './studioDialectHelpers';

export interface DataSyncStudioPipelineBarProps {
  task: DataSyncTaskDefinition;
  gateway: DataSyncWorkbenchGateway;
  connectionTree: DataSyncConnectionTreeItem[];
  capability: DataSyncRouteCapability;
  t: DataSyncWorkbenchTranslate;
  onPatch: (patch: TaskPatchUpdater) => void;
}

const EndpointCard: React.FC<{
  role: 'source' | 'target';
  endpoint: DataSyncEndpointRef;
  connections: ReturnType<typeof useDataSyncSavedConnections>;
  connectionTree: DataSyncConnectionTreeItem[];
  databases: ReturnType<typeof useDataSyncDatabases>;
  allowCreateDatabase: boolean;
  t: DataSyncWorkbenchTranslate;
  onSelectConnection: (connection: DataSyncSavedConnectionView | null) => void;
  onSelectDatabase: (database: string) => void;
  onChangeSchema: (schema: string) => void;
}> = ({
  role,
  endpoint,
  connections,
  connectionTree,
  databases,
  allowCreateDatabase,
  t,
  onSelectConnection,
  onSelectDatabase,
  onChangeSchema,
}) => {
  const [schemaDraft, setSchemaDraft] = useState(endpoint.schema);
  useEffect(() => {
    setSchemaDraft(endpoint.schema);
  }, [endpoint.connectionId, endpoint.database, endpoint.schema]);

  const missingConnection =
    connections.status === 'ready' &&
    Boolean(endpoint.connectionId) &&
    !connections.items.some((item) => item.id === endpoint.connectionId);
  const singleSchema = engineUsesSingleSchemaNamespace(endpoint.type);
  const showSchemaInput =
    Boolean(endpoint.connectionId) &&
    (engineUsesTwoLevelSchema(endpoint.type) ||
      (!singleSchema && Boolean(endpoint.schema.trim())));
  const engineBadge = formatEngineBadge(endpoint.type);
  const connected = Boolean(endpoint.connectionId) && !missingConnection;

  return (
    <div
      className="gn-ds-endpoint-card"
      data-endpoint-role={role}
      data-expanded={endpoint.connectionId ? 'true' : 'false'}
      data-guide-step={role}
      data-complete={connected ? 'true' : 'false'}
    >
      <div className="gn-ds-endpoint-card__head">
        <span className="gn-ds-endpoint-card__role">
          {t(role === 'source' ? 'studio.endpoint.source_badge' : 'studio.endpoint.target_badge')}
        </span>
        {engineBadge ? (
          <span className="gn-ds-badge gn-ds-badge--dialect" data-endpoint-control="type">
            {engineBadge}
          </span>
        ) : null}
        <span className="gn-ds-endpoint-card__spacer" />
        <span className="gn-ds-endpoint-card__status" data-connected={connected ? 'true' : 'false'}>
          <span className="gn-ds-endpoint-card__dot" aria-hidden="true" />
          {connected ? t('studio.endpoint.connected') : t('studio.endpoint.unselected')}
        </span>
      </div>
      <div className="gn-ds-endpoint-card__controls">
        <div className="gn-ds-endpoint-card__conn">
          <DataSyncConnectionTreeSelect
            role={role}
            endpoint={endpoint}
            connections={connections.items}
            connectionTree={connectionTree}
            loading={connections.status === 'loading'}
            placeholder={t('metadata.select_connection')}
            emptyText={t('metadata.no_eligible_connections')}
            onChange={onSelectConnection}
          />
        </div>
        {endpoint.connectionId ? (
          <div className="gn-ds-endpoint-card__ns">
            <label className="gn-ds-inline-field">
              <span className="gn-ds-inline-field__label">
                {singleSchema ? t('studio.namespace.schema') : t('studio.namespace.database')}
              </span>
              <DataSyncDatabaseField
                value={endpoint.database}
                databases={databases}
                allowCreate={allowCreateDatabase}
                t={t}
                onChange={onSelectDatabase}
              />
            </label>
            {showSchemaInput ? (
              <label className="gn-ds-inline-field gn-ds-inline-field--schema">
                <span className="gn-ds-inline-field__label">{t('editor.schema')}</span>
                <input
                  className="gn-ds-input gn-ds-mono"
                  data-endpoint-control="schema"
                  value={schemaDraft}
                  placeholder={t('metadata.schema_optional')}
                  onChange={(event) => setSchemaDraft(event.target.value)}
                  onBlur={() => {
                    if (schemaDraft !== endpoint.schema) onChangeSchema(schemaDraft);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur();
                  }}
                />
              </label>
            ) : null}
          </div>
        ) : null}
      </div>
      {missingConnection ? (
        <p className="gn-ds-endpoint-card__alert" data-missing-connection="true">
          {t('metadata.saved_connection_missing')}
        </p>
      ) : null}
      {connections.status === 'error' ? (
        <div
          className="gn-ds-endpoint-card__meta-error"
          data-metadata-scope={`${role}-connections`}
          data-status="error"
          role="alert"
        >
          <span>{t('metadata.load_failed')}</span>
          <button type="button" className="gn-ds-link-btn" onClick={connections.reload}>
            {t('metadata.retry')}
          </button>
        </div>
      ) : null}
      {databases.status === 'error' ? (
        <div
          className="gn-ds-endpoint-card__meta-error"
          data-metadata-scope={`${role}-databases`}
          data-status="error"
          role="alert"
        >
          <span>{t('metadata.load_failed')}</span>
          <button type="button" className="gn-ds-link-btn" onClick={databases.reload}>
            {t('metadata.retry')}
          </button>
        </div>
      ) : null}
    </div>
  );
};

// Side-by-side Source <-> Target pipeline strip with inline strategy pills and advanced popover.
export const DataSyncStudioPipelineBar: React.FC<DataSyncStudioPipelineBarProps> = ({
  task,
  gateway,
  connectionTree,
  capability,
  t,
  onPatch,
}) => {
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement | null>(null);
  const connections = useDataSyncSavedConnections(gateway);
  const sourceDatabases = useDataSyncDatabases(
    gateway,
    task.source.connectionId,
    connections.items.some((connection) => connection.id === task.source.connectionId),
  );
  const targetDatabases = useDataSyncDatabases(
    gateway,
    task.target.connectionId,
    connections.items.some((connection) => connection.id === task.target.connectionId),
  );

  useEffect(() => {
    if (!moreOpen || typeof document === 'undefined') return undefined;
    const onPointerDown = (event: MouseEvent) => {
      if (!moreRef.current?.contains(event.target as Node)) setMoreOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMoreOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [moreOpen]);

  const selectConnection = (
    side: 'source' | 'target',
    connection: DataSyncSavedConnectionView | null,
  ) => {
    const endpoint: DataSyncEndpointRef = connection
      ? {
          connectionId: connection.id,
          connectionName: connection.name,
          type: connection.type,
          database: '',
          schema: '',
        }
      : { connectionId: '', connectionName: '', type: '', database: '', schema: '' };
    onPatch({
      [side]: endpoint,
      mappings: clearEndpointMappings(task.mappings, side),
    });
  };

  const selectDatabase = (side: 'source' | 'target', database: string) => {
    onPatch({
      [side]: { ...task[side], database, schema: '' },
      mappings: clearEndpointMappings(task.mappings, side),
    });
  };

  const changeSchema = (side: 'source' | 'target', schema: string) => {
    onPatch({
      [side]: { ...task[side], schema },
      mappings: clearEndpointMappings(task.mappings, side),
    });
  };

  const swapEndpoints = () => {
    onPatch({
      source: { ...task.target },
      target: { ...task.source },
      mappings: [],
    });
  };

  const patchDelivery = (patch: Partial<DataSyncDeliveryPolicy>) =>
    onPatch({ delivery: { ...task.delivery, ...patch } });

  const patchTrigger = (trigger: DataSyncTriggerPolicy) => onPatch({ trigger });

  const isCompare = task.kind === 'compare';
  const canCreateTable = taskKindCanCreateTarget(task.kind);
  const contentValue = task.content || 'both';
  const allAutoCreate =
    task.mappings.length === 0 ||
    task.mappings.every((mapping) => mapping.targetMode === 'create_or_reuse');

  const toggleAllTargetMode = () => {
    if (!canCreateTable) return;
    const nextMode = allAutoCreate ? 'existing_only' : 'create_or_reuse';
    onPatch({
      mappings: task.mappings.map((mapping) => ({
        ...mapping,
        targetMode: nextMode,
        targetModeExplicit: nextMode === 'existing_only' ? true : undefined,
      })),
    });
  };

  const toggleWriteMode = () => {
    const appendOnly = capability.level !== 'unknown' && capability.supportsMutations === false;
    if (appendOnly) return;
    const nextWriteMode: DataSyncDeliveryPolicy['writeMode'] =
      task.delivery.writeMode === 'upsert' ? 'append' : 'upsert';
    patchDelivery({
      writeMode: nextWriteMode,
      ...(nextWriteMode === 'append' ? { retryLimit: 0, propagateDeletes: false } : {}),
    });
    if (nextWriteMode === 'append' && task.resumePolicy !== 'never') {
      onPatch({ resumePolicy: 'never' });
    }
  };

  return (
    <section className="gn-ds-pipeline-bar" data-studio-pipeline="true">
      <EndpointCard
        role="source"
        endpoint={task.source}
        connections={connections}
        connectionTree={connectionTree}
        databases={sourceDatabases}
        allowCreateDatabase={false}
        t={t}
        onSelectConnection={(conn) => selectConnection('source', conn)}
        onSelectDatabase={(db) => selectDatabase('source', db)}
        onChangeSchema={(schema) => changeSchema('source', schema)}
      />

      <div className="gn-ds-pipeline-bridge">
        <div className="gn-ds-pipeline-bridge__top">
          <button
            type="button"
            className="gn-ds-btn gn-ds-btn--ghost gn-ds-btn--xs"
            data-studio-swap-endpoints="true"
            title={t('studio.action.swap_endpoints')}
            onClick={swapEndpoints}
          >
            ⇄ {t('studio.action.swap_endpoints')}
          </button>
          {isCompare ? (
            <div className="gn-ds-segmented" role="group" aria-label={t('studio.nav.compare')}>
              {(['schema', 'data'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className="gn-ds-segmented__item"
                  data-active={(task.compareMode || 'schema') === mode ? 'true' : 'false'}
                  onClick={() => onPatch({ compareMode: mode })}
                >
                  {t(mode === 'schema' ? 'studio.strategy.compare_schema' : 'studio.strategy.compare_data')}
                </button>
              ))}
            </div>
          ) : task.kind === 'reconcile' || task.kind === 'migration' ? (
            <div className="gn-ds-segmented" role="group" aria-label={t('delivery.content_mode')}>
              {(['both', 'schema', 'data'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className="gn-ds-segmented__item"
                  data-active={contentValue === mode ? 'true' : 'false'}
                  onClick={() => onPatch({ content: mode })}
                >
                  {t(`studio.strategy.content_${mode}`)}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {!isCompare ? (
          <div className="gn-ds-pipeline-bridge__pills">
            <button
              type="button"
              className="gn-ds-pill"
              data-studio-pill="write-mode"
              onClick={toggleWriteMode}
            >
              {t('studio.strategy.write_prefix')}:{' '}
              <strong>
                {task.delivery.writeMode === 'append'
                  ? t('studio.strategy.write_append')
                  : t('studio.strategy.write_upsert')}
              </strong>
            </button>
            {canCreateTable ? (
              <button
                type="button"
                className="gn-ds-pill"
                data-studio-pill="table-mode"
                onClick={toggleAllTargetMode}
              >
                {t('studio.strategy.table_prefix')}:{' '}
                <strong>
                  {allAutoCreate ? t('studio.strategy.table_auto') : t('studio.strategy.table_existing')}
                </strong>
              </button>
            ) : null}
            <button
              type="button"
              className="gn-ds-pill"
              data-active={task.delivery.autoAddColumns ? 'true' : 'false'}
              data-studio-pill="auto-add-columns"
              onClick={() =>
                patchDelivery({
                  autoAddColumns: !task.delivery.autoAddColumns,
                  ...(!task.delivery.autoAddColumns
                    ? { errorPolicy: 'stop' as const, captureErrorPayload: false }
                    : {}),
                })
              }
            >
              {task.delivery.autoAddColumns
                ? t('studio.strategy.column_add')
                : t('studio.strategy.column_keep')}
            </button>
            <div ref={moreRef} className="gn-ds-popover-anchor">
              <button
                type="button"
                className="gn-ds-pill"
                aria-expanded={moreOpen}
                data-studio-pill="more-strategy"
                onClick={() => setMoreOpen((open) => !open)}
              >
                {t('studio.action.more_strategy')} ▾
              </button>
              {moreOpen ? (
                <div className="gn-ds-strategy-popover" role="dialog" aria-label={t('studio.strategy.popover_title')}>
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
                          patchDelivery({ batchSize, commitEvery: batchSize });
                        }}
                      />
                    </label>
                    <label className="gn-ds-form-row">
                      <span>{t('studio.strategy.error_policy')}</span>
                      <select
                        className="gn-ds-select"
                        value={task.delivery.errorPolicy}
                        onChange={(event) => {
                          const errorPolicy = event.target.value as DataSyncDeliveryPolicy['errorPolicy'];
                          patchDelivery({
                            errorPolicy,
                            captureErrorPayload: errorPolicy === 'quarantine',
                          });
                        }}
                      >
                        <option value="stop">{t('delivery.error.stop')}</option>
                        <option value="skip">{t('delivery.error.skip')}</option>
                        <option value="quarantine">{t('delivery.error.quarantine')}</option>
                      </select>
                    </label>
                    <label className="gn-ds-form-row">
                      <span>{t('studio.strategy.trigger_mode')}</span>
                      <select
                        className="gn-ds-select"
                        value={task.trigger.mode}
                        onChange={(event) => {
                          const mode = event.target.value as DataSyncTriggerPolicy['mode'];
                          if (mode === 'manual') patchTrigger({ mode: 'manual' });
                          else if (mode === 'interval') {
                            patchTrigger({ mode: 'interval', intervalSeconds: 300, timezone: 'Asia/Shanghai' });
                          } else {
                            patchTrigger({
                              mode: 'cron',
                              expression: '0 */15 * * * *',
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
                    {task.trigger.mode === 'interval' ? (
                      <label className="gn-ds-form-row">
                        <span>{t('trigger.interval')}</span>
                        <input
                          type="number"
                          min={5}
                          className="gn-ds-input gn-ds-mono"
                          value={task.trigger.intervalSeconds}
                          onChange={(event) =>
                            patchTrigger({
                              mode: 'interval',
                              intervalSeconds: Math.max(5, Number(event.target.value) || 60),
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
                  {task.trigger.mode === 'cron' ? (
                    <div className="gn-ds-strategy-popover__cron">
                      <DataSyncCronTriggerFields trigger={task.trigger} t={t} onPatch={patchTrigger} />
                    </div>
                  ) : null}
                  <div className="gn-ds-strategy-popover__checks">
                    <label className="gn-ds-check-row">
                      <input
                        type="checkbox"
                        checked={Boolean(task.delivery.createIndexes)}
                        onChange={(event) => patchDelivery({ createIndexes: event.target.checked })}
                      />
                      <span>{t('studio.strategy.create_indexes')}</span>
                    </label>
                    <label className="gn-ds-check-row gn-ds-check-row--danger">
                      <input
                        type="checkbox"
                        checked={Boolean(task.delivery.dropTargetBeforeSync)}
                        onChange={(event) =>
                          patchDelivery({
                            dropTargetBeforeSync: event.target.checked,
                            ...(event.target.checked
                              ? { propagateDeletes: false, autoAddColumns: false }
                              : {}),
                          })
                        }
                      />
                      <span>{t('studio.strategy.drop_before_sync')}</span>
                    </label>
                    <label className="gn-ds-check-row gn-ds-check-row--danger">
                      <input
                        type="checkbox"
                        checked={Boolean(task.delivery.propagateDeletes)}
                        disabled={Boolean(task.delivery.dropTargetBeforeSync)}
                        onChange={(event) => patchDelivery({ propagateDeletes: event.target.checked })}
                      />
                      <span>{t('studio.strategy.propagate_deletes')}</span>
                    </label>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>

      <EndpointCard
        role="target"
        endpoint={task.target}
        connections={connections}
        connectionTree={connectionTree}
        databases={targetDatabases}
        allowCreateDatabase={task.kind !== 'compare'}
        t={t}
        onSelectConnection={(conn) => selectConnection('target', conn)}
        onSelectDatabase={(db) => selectDatabase('target', db)}
        onChangeSchema={(schema) => changeSchema('target', schema)}
      />
    </section>
  );
};
