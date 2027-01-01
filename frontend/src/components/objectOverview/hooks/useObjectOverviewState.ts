import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { message } from 'antd';

import { useStore } from '../../../store';
import { t } from '../../../i18n';
import { useAutoFetchVisibility } from '../../../utils/autoFetchVisibility';
import {
  normalizeSidebarDatabaseRefreshRequest,
  SIDEBAR_DATABASE_REFRESH_EVENT,
} from '../../../utils/sidebarDatabaseRefresh';
import { loadViews } from '../../sidebar/sidebarMetadataObjectLoaders';
import { loadFunctions, loadDatabaseEvents } from '../../sidebar/sidebarMetadataRoutineLoaders';
import {
  type ObjectListKind,
  type ObjectOverviewRow,
  buildObjectOpenTab,
  matchesObjectOverviewSchema,
} from '../objectOverviewModel';
import { resolveObjectMetadataDialect } from '../../../utils/objectMetadataDialect';
import type { ObjectOverviewProps } from '../ObjectOverview';

export interface UseObjectOverviewStateInput {
  tab: ObjectOverviewProps['tab'];
}

export const useObjectOverviewState = ({ tab }: UseObjectOverviewStateInput) => {
  const connections = useStore(state => state.connections);
  const appearance = useStore(state => state.appearance);
  const addTab = useStore(state => state.addTab);
  const setActiveContext = useStore(state => state.setActiveContext);
  const tableDoubleClickAction = appearance?.tableDoubleClickAction === 'open-design' ? 'open-design' : 'open-data';

  const kind: ObjectListKind = tab.overviewKind === 'routines'
    ? 'routines'
    : tab.overviewKind === 'events' ? 'events' : 'views';
  const schemaName = String(tab.schemaName || '').trim() || undefined;
  const connection = useMemo(
    () => connections.find(c => c.id === tab.connectionId),
    [connections, tab.connectionId],
  );
  const metadataDialect = useMemo(
    () => resolveObjectMetadataDialect(
      connection?.config?.type || '',
      connection?.config?.driver,
      connection?.config?.oceanBaseProtocol,
    ),
    [connection?.config?.driver, connection?.config?.oceanBaseProtocol, connection?.config?.type],
  );
  const scopedConnection = useMemo(() => {
    if (!connection || !schemaName) return connection;
    const targetDb = String(tab.dbName || connection.config?.database || '').trim();
    if (!targetDb) return connection;
    return {
      ...connection,
      schemaVisibilityByDatabase: {
        ...connection.schemaVisibilityByDatabase,
        [targetDb]: { mode: 'include' as const, schemas: [schemaName] },
      },
    };
  }, [connection, schemaName, tab.dbName]);

  const [rows, setRows] = useState<ObjectOverviewRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [unsupported, setUnsupported] = useState(false);
  const [searchText, setSearchText] = useState('');
  const loadRequestIdRef = useRef(0);
  const autoFetchVisible = useAutoFetchVisibility();

  const loadData = useCallback(async () => {
    const requestId = loadRequestIdRef.current + 1;
    loadRequestIdRef.current = requestId;
    const isLatestRequest = () => loadRequestIdRef.current === requestId;
    if (!scopedConnection) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setUnsupported(false);
    try {
      if (kind === 'views') {
        const result = await loadViews(scopedConnection, tab.dbName || '');
        if (!isLatestRequest()) return;
        setUnsupported(!result.supported);
        setRows(
          result.views
            .filter(view => matchesObjectOverviewSchema(metadataDialect, view.schemaName, view.viewName, schemaName))
            .map(view => ({ name: view.viewName })),
        );
        if (!result.supported && result.failureMessage) {
          message.warning(t('object_overview.message.unsupported', {
            detail: result.failureMessage,
          }));
        }
        return;
      }
      if (kind === 'events') {
        const result = await loadDatabaseEvents(scopedConnection, tab.dbName || '');
        if (!isLatestRequest()) return;
        setUnsupported(!result.supported);
        setRows(
          result.events
            .filter(event => matchesObjectOverviewSchema(metadataDialect, event.schemaName, event.eventName, schemaName))
            .map(event => ({ name: event.eventName })),
        );
        if (!result.supported && result.failureMessage) {
          message.warning(t('object_overview.message.unsupported', {
            detail: result.failureMessage,
          }));
        }
        return;
      }
      const result = await loadFunctions(scopedConnection, tab.dbName || '');
      if (!isLatestRequest()) return;
      setUnsupported(!result.supported);
      setRows(
        result.routines
          .filter(routine => matchesObjectOverviewSchema(metadataDialect, undefined, routine.routineName, schemaName))
          .map(routine => ({
            name: routine.routineName,
            subType: routine.routineType,
          })),
      );
      if (!result.supported && result.failureMessage) {
        message.warning(t('object_overview.message.unsupported', {
          detail: result.failureMessage,
        }));
      }
    } catch (e: any) {
      if (!isLatestRequest()) return;
      message.error(t('object_overview.message.load_failed', {
        detail: e?.message || String(e),
      }));
    } finally {
      if (isLatestRequest()) {
        setLoading(false);
      }
    }
  }, [kind, metadataDialect, schemaName, scopedConnection, tab.dbName]);

  useEffect(() => {
    if (!autoFetchVisible) return;
    void loadData();
  }, [autoFetchVisible, loadData]);

  useEffect(() => {
    if (typeof window === 'undefined' || !connection?.id) return;
    const onRefresh = (event: Event) => {
      const request = normalizeSidebarDatabaseRefreshRequest((event as CustomEvent).detail);
      if (!request || request.connectionId !== connection.id) return;
      if (request.dbName && tab.dbName && request.dbName !== tab.dbName) return;
      void loadData();
    };
    window.addEventListener(SIDEBAR_DATABASE_REFRESH_EVENT, onRefresh as EventListener);
    return () => {
      window.removeEventListener(SIDEBAR_DATABASE_REFRESH_EVENT, onRefresh as EventListener);
    };
  }, [connection?.id, loadData, tab.dbName]);

  const normalizedSearch = searchText.trim().toLowerCase();
  const filteredRows = useMemo(() => {
    const sorted = [...rows].sort((a, b) => a.name.localeCompare(b.name));
    if (!normalizedSearch) return sorted;
    return sorted.filter(row => row.name.toLowerCase().includes(normalizedSearch));
  }, [normalizedSearch, rows]);

  const openObject = useCallback((row: ObjectOverviewRow, overrideAction?: 'open-data' | 'open-design') => {
    if (!connection) return;
    setActiveContext({
      connectionId: connection.id,
      dbName: tab.dbName || '',
      schemaName: schemaName || undefined,
    });
    addTab(buildObjectOpenTab(
      kind,
      connection,
      tab.dbName || '',
      schemaName,
      row,
      t,
      overrideAction ?? tableDoubleClickAction,
    ));
  }, [addTab, connection, kind, schemaName, setActiveContext, tab.dbName, tableDoubleClickAction]);

  const handleCopyName = useCallback(async (row: ObjectOverviewRow) => {
    try {
      await navigator.clipboard.writeText(row.name);
      message.success(t('object_overview.message.copy_name_success'));
    } catch (e: any) {
      message.error(t('object_overview.message.copy_name_failed', {
        detail: e?.message || String(e),
      }));
    }
  }, []);

  return {
    kind, rows, filteredRows, loading, unsupported, searchText, setSearchText,
    connection, schemaName, loadData, openObject, handleCopyName,
  };
};

export type ObjectOverviewStateApi = ReturnType<typeof useObjectOverviewState>;
