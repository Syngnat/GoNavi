import { useCallback } from 'react';

import { t } from '../../../i18n';
import { useStore } from '../../../store';
import type { SavedConnection, TabData } from '../../../types';
import { getDataSourceCapabilities } from '../../../utils/dataSourceCapabilities';
import { confirmProductionMutation } from '../../../utils/productionRiskConfirm';
import {
  copySidebarMultiViewNames,
  copySidebarViewDefinitions,
  type SidebarMultiViewNode,
} from '../../sidebar/sidebarMultiViewActions';
import { copySidebarViewNodes } from '../../sidebar/sidebarViewCopy';
import type { SidebarTableClipboardTarget } from '../../sidebar/useSidebarTableClipboard';
import {
  openObjectOverviewEditView,
  openObjectOverviewNewQuery,
  openObjectOverviewRenameViewModal,
  openObjectOverviewViewData,
  openObjectOverviewViewDefinition,
  runObjectOverviewDropViews,
  type ObjectOverviewViewContext,
} from '../objectOverviewViewCommands';

type UseObjectOverviewViewActionsInput = {
  tab: TabData;
  connection: SavedConnection | undefined;
  schemaName?: string;
  loadData: () => Promise<void>;
};

export const useObjectOverviewViewActions = ({
  tab,
  connection,
  schemaName,
  loadData,
}: UseObjectOverviewViewActionsInput) => {
  const connections = useStore((state) => state.connections);
  const addTab = useStore((state) => state.addTab);
  const setActiveContext = useStore((state) => state.setActiveContext);
  const dbName = tab.dbName || '';

  const buildRuntimeConfig = useCallback(
    (connRef: any, overrideDatabase?: string) => ({
      ...(connRef?.config || connection?.config || {}),
      id: connRef?.id || connection?.id,
      database: overrideDatabase || connRef?.dbName || dbName,
    }),
    [connection?.config, connection?.id, dbName],
  );

  const buildViewNode = useCallback(
    (viewName: string): SidebarMultiViewNode => ({
      key: `${tab.connectionId}-${dbName}-view-${viewName}`,
      type: 'view',
      title: viewName,
      dataRef: { ...connection, id: tab.connectionId, dbName, schemaName: schemaName || '', viewName, tableName: viewName },
    }),
    [connection, dbName, schemaName, tab.connectionId],
  );

  const getContext = useCallback((): ObjectOverviewViewContext | null => (
    connection
      ? { connection, dbName, schemaName, buildRuntimeConfig, addTab, setActiveContext, loadData, buildViewNode }
      : null
  ), [addTab, buildRuntimeConfig, buildViewNode, connection, dbName, loadData, schemaName, setActiveContext]);

  const openViewData = useCallback((viewName: string) => {
    const ctx = getContext();
    if (ctx) openObjectOverviewViewData(ctx, viewName);
  }, [getContext]);

  const openViewDefinition = useCallback((viewName: string) => {
    const ctx = getContext();
    if (ctx) openObjectOverviewViewDefinition(ctx, viewName);
  }, [getContext]);

  const openEditView = useCallback(async (viewName: string) => {
    const ctx = getContext();
    if (ctx) await openObjectOverviewEditView(ctx, viewName);
  }, [getContext]);

  const openNewQueryForView = useCallback((viewName: string) => {
    const ctx = getContext();
    if (ctx) void openObjectOverviewNewQuery(ctx, viewName);
  }, [getContext]);

  const copyViewNames = useCallback(async (names: string[]) => {
    await copySidebarMultiViewNames(names.map(buildViewNode));
  }, [buildViewNode]);

  const copyViewDefinitions = useCallback(async (names: string[]) => {
    await copySidebarViewDefinitions(names.map(buildViewNode), buildRuntimeConfig);
  }, [buildRuntimeConfig, buildViewNode]);

  const copyViewNodes = useCallback(async (sourceNodes: any[], target?: SidebarTableClipboardTarget) => {
    await copySidebarViewNodes({
      sourceNodes,
      target,
      resolveConnection: (connRef) => (
        connections.find((item) => item.id === String(connRef?.id || '').trim()) || connection
      ),
      confirmMutation: (connRef, targetLabel) => confirmProductionMutation(
        connRef,
        t('connection.production_risk.action.execute_sql'),
        targetLabel,
        t,
      ),
      buildRuntimeConfig,
      fallbackDbName: dbName,
      fallbackSchemaName: schemaName || '',
      onAfterCopy: () => loadData(),
    });
  }, [buildRuntimeConfig, connection, connections, dbName, loadData, schemaName]);

  const renameView = useCallback((viewName: string) => {
    const ctx = getContext();
    if (ctx) openObjectOverviewRenameViewModal(ctx, viewName);
  }, [getContext]);

  const dropViews = useCallback((viewNames: string[]) => {
    const ctx = getContext();
    if (ctx) runObjectOverviewDropViews(ctx, viewNames);
  }, [getContext]);

  const supportsCopyView = Boolean(connection?.config && getDataSourceCapabilities(connection.config).supportsCopyTable);

  return {
    buildViewNode, openViewData, openViewDefinition, openEditView, openNewQueryForView,
    copyViewNames, copyViewDefinitions, copyViewNodes, renameView, dropViews, supportsCopyView,
  };
};

export type ObjectOverviewViewActionsApi = ReturnType<typeof useObjectOverviewViewActions>;
