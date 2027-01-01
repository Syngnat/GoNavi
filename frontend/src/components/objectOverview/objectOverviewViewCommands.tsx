import React from 'react';
import { Input, message } from 'antd';

import { t } from '../../i18n';
import type { SavedConnection, TabData } from '../../types';
import { buildRpcConnectionConfig } from '../../utils/connectionRpcConfig';
import { noAutoCapInputProps } from '../../utils/inputAutoCap';
import { resolveTableSelectQuery } from '../../utils/objectQueryTemplates';
import { confirmProductionMutation } from '../../utils/productionRiskConfirm';
import {
  dispatchSidebarDatabaseRefresh,
  dispatchTableTabsDropped,
} from '../../utils/sidebarDatabaseRefresh';
import { splitViewDefinitionForEditing } from '../../utils/viewEditSql';
import { DropView, RenameView } from '../../../wailsjs/go/app/App';
import Modal from '../common/ResizableDraggableModal';
import { getMetadataDialect, splitQualifiedName } from '../sidebar/sidebarMetadataLoaders';
import {
  runSidebarMultiViewDrop,
  type SidebarMultiViewNode,
} from '../sidebar/sidebarMultiViewActions';
import { loadSidebarViewDefinitionForEditing } from '../sidebar/sidebarViewEditDefinition';

export type ObjectOverviewViewContext = {
  connection: SavedConnection;
  dbName: string;
  schemaName?: string;
  buildRuntimeConfig: (connRef: any, overrideDatabase?: string) => any;
  addTab: (tab: TabData) => void;
  setActiveContext: (ctx: { connectionId: string; dbName: string; schemaName?: string }) => void;
  loadData: () => Promise<void>;
  buildViewNode: (viewName: string) => SidebarMultiViewNode;
};

const extractPureViewName = (viewName: string): string => {
  const { objectName } = splitQualifiedName(viewName);
  return objectName || String(viewName || '').trim();
};

export const openObjectOverviewViewData = (
  ctx: ObjectOverviewViewContext,
  viewName: string,
): void => {
  const { connection, dbName, schemaName, addTab, setActiveContext } = ctx;
  setActiveContext({ connectionId: connection.id, dbName, schemaName: schemaName || undefined });
  addTab({
    id: `${connection.id}-${dbName}${schemaName ? `-${schemaName}` : ''}-${viewName}`,
    title: viewName,
    type: 'table',
    connectionId: connection.id,
    dbName,
    tableName: viewName,
    objectType: 'view',
    ...(schemaName ? { schemaName } : {}),
  } as TabData);
};

export const openObjectOverviewViewDefinition = (
  ctx: ObjectOverviewViewContext,
  viewName: string,
): void => {
  const { connection, dbName, schemaName, addTab, setActiveContext } = ctx;
  setActiveContext({ connectionId: connection.id, dbName, schemaName: schemaName || undefined });
  addTab({
    id: `view-def-${connection.id}-${dbName}${schemaName ? `-${schemaName}` : ''}-${viewName}`,
    title: t('sidebar.tab.view_definition', { name: viewName }),
    type: 'view-def',
    connectionId: connection.id,
    dbName,
    viewName,
    viewKind: 'view',
    ...(schemaName ? { schemaName } : {}),
  } as TabData);
};

export const openObjectOverviewEditView = async (
  ctx: ObjectOverviewViewContext,
  viewName: string,
): Promise<void> => {
  const { connection, dbName, schemaName, buildRuntimeConfig, addTab, setActiveContext } = ctx;
  const dialect = getMetadataDialect(connection);
  const sqlTemplateHeader = `-- ${t('sidebar.sql_template.edit_view', { name: viewName })}`;
  let template = `${sqlTemplateHeader}\n-- ${t('sidebar.sql_template.modify_then_execute')}\nCREATE OR REPLACE VIEW ${viewName} AS\nSELECT * FROM your_table;`;
  let viewEditPrefix: string | undefined;
  let viewEditSuffix: string | undefined;
  try {
    const loaded = await loadSidebarViewDefinitionForEditing({
      connectionConfig: buildRuntimeConfig(connection, dbName),
      dbName,
      viewName,
      schemaName,
      dialect,
      viewKind: 'view',
    });
    if (loaded.definition) {
      const parts = splitViewDefinitionForEditing(loaded.definition, viewName, dialect);
      template = `${sqlTemplateHeader}\n${parts.body}`;
      viewEditPrefix = parts.prefix || undefined;
      viewEditSuffix = parts.suffix || undefined;
    } else {
      message.warning(t('sidebar.message.view_definition_load_failed', { name: viewName }));
    }
  } catch {
    // 读取失败时保留可编辑模板。
  }
  setActiveContext({ connectionId: connection.id, dbName, schemaName: schemaName || undefined });
  addTab({
    id: `query-edit-view-${Date.now()}`,
    title: t('sidebar.tab.edit_view', { name: viewName }),
    type: 'query',
    connectionId: connection.id,
    dbName,
    query: template,
    queryMode: 'object-edit',
    viewName,
    viewEditPrefix,
    viewEditSuffix,
    ...(schemaName ? { schemaName } : {}),
    objectType: 'view',
  } as TabData);
};

export const openObjectOverviewNewQuery = async (
  ctx: ObjectOverviewViewContext,
  viewName: string,
): Promise<void> => {
  const { connection, dbName, schemaName, addTab, setActiveContext } = ctx;
  const dbType = getMetadataDialect(connection);
  const query = await resolveTableSelectQuery({
    dbType,
    tableName: viewName,
    dbName,
    connectionConfig: connection.config,
  });
  setActiveContext({ connectionId: connection.id, dbName, schemaName: schemaName || undefined });
  addTab({
    id: `query-${Date.now()}`,
    title: t('query.new'),
    type: 'query',
    connectionId: connection.id,
    dbName,
    ...(schemaName ? { schemaName } : {}),
    query,
  } as TabData);
};

export const openObjectOverviewRenameViewModal = (
  ctx: ObjectOverviewViewContext,
  viewName: string,
): void => {
  const { connection, dbName, schemaName, buildRuntimeConfig, loadData } = ctx;
  const pureViewName = extractPureViewName(viewName);
  let draftName = pureViewName;
  Modal.confirm({
    title: t('sidebar.menu.rename_view'),
    content: (
      <Input
        {...noAutoCapInputProps}
        defaultValue={pureViewName}
        onChange={(event) => { draftName = event.target.value; }}
        autoFocus
        style={{ marginTop: 8 }}
      />
    ),
    onOk: async () => {
      const trimmed = draftName.trim();
      if (!trimmed) {
        message.error(t('sidebar.message.view_name_required'));
        return Promise.reject();
      }
      if (trimmed === pureViewName || trimmed === viewName) {
        message.warning(t('sidebar.message.view_name_unchanged'));
        return;
      }
      if (!await confirmProductionMutation(
        connection,
        t('connection.production_risk.action.execute_sql'),
        [dbName, schemaName, `${viewName} -> ${trimmed}`].filter(Boolean).join(' / '),
        t,
      )) return;
      const res = await RenameView(
        buildRpcConnectionConfig(buildRuntimeConfig(connection, dbName)) as any,
        dbName,
        viewName,
        trimmed,
      );
      if (res.success) {
        dispatchSidebarDatabaseRefresh({ connectionId: connection.id, dbName, schemaName });
        await loadData();
        message.success(t('sidebar.message.view_renamed'));
      } else {
        message.error(t('sidebar.message.rename_failed', { error: res.message }));
        return Promise.reject();
      }
    },
  });
};

export const runObjectOverviewDropViews = (
  ctx: ObjectOverviewViewContext,
  viewNames: string[],
): void => {
  const { connection, dbName, schemaName, buildRuntimeConfig, loadData, buildViewNode } = ctx;
  if (viewNames.length === 0) return;
  if (viewNames.length > 1) {
    void runSidebarMultiViewDrop({
      buildRuntimeConfig,
      loadTables: async () => {
        dispatchSidebarDatabaseRefresh({ connectionId: connection.id, dbName, schemaName });
        await loadData();
      },
      getDatabaseNodeRef: () => null,
    }, viewNames.map(buildViewNode));
    return;
  }
  const viewName = viewNames[0];
  Modal.confirm({
    title: t('sidebar.modal.confirm_delete_view.title'),
    content: t('sidebar.modal.confirm_delete_view.content', { name: viewName }),
    okButtonProps: { danger: true },
    onOk: async () => {
      if (!await confirmProductionMutation(
        connection,
        t('connection.production_risk.action.execute_sql'),
        [dbName, schemaName, viewName].filter(Boolean).join(' / '),
        t,
      )) return;
      const res = await DropView(
        buildRpcConnectionConfig(buildRuntimeConfig(connection, dbName)) as any,
        dbName,
        viewName,
      );
      if (res.success) {
        dispatchTableTabsDropped({
          connectionId: connection.id,
          dbName,
          schemaName,
          tableNames: [viewName],
        });
        dispatchSidebarDatabaseRefresh({ connectionId: connection.id, dbName, schemaName });
        await loadData();
        message.success(t('sidebar.message.view_deleted'));
      } else {
        message.error(t('sidebar.message.delete_failed', { error: res.message }));
        return Promise.reject();
      }
    },
  });
};
