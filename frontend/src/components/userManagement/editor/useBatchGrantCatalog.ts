import { useCallback, useEffect, useMemo, useState } from 'react';
import type { UMServerProfile } from '../userManagementTypes';
import {
  BATCH_GRANT_RESULT_LIMIT,
  batchGrantAvailableScopes,
  buildDatabaseCandidates,
  buildTableCandidates,
  type BatchGrantScope,
} from './batchObjectGrants';
import type { ObjectTreeLayout } from './objectPrivilegeTree';

interface BatchGrantCatalogOptions {
  open: boolean;
  profile: UMServerProfile;
  layout: ObjectTreeLayout;
  database: string;
  databases: string[];
  loadTables: (database: string) => Promise<string[]>;
}

/** 批量授权弹窗的对象目录：层级、搜索、容器切换与表清单加载。 */
export const useBatchGrantCatalog = ({
  open,
  profile,
  layout,
  database,
  databases,
  loadTables,
}: BatchGrantCatalogOptions) => {
  const availableScopes = useMemo(() => batchGrantAvailableScopes(profile, layout), [layout, profile]);
  const defaultScope = (availableScopes.includes('table') ? 'table' : availableScopes[0] || 'table') as BatchGrantScope;
  const [scope, setScope] = useState<BatchGrantScope>(defaultScope);
  const [query, setQuery] = useState('');
  const [selectedContainer, setSelectedContainer] = useState('');
  const [tables, setTables] = useState<string[]>([]);
  const [tableLoading, setTableLoading] = useState(false);
  const [tableError, setTableError] = useState(false);
  const [tableReloadKey, setTableReloadKey] = useState(0);

  const containerOptions = useMemo(() => (
    layout === 'database-schema' ? (database ? [database] : []) : databases
  ), [database, databases, layout]);
  const defaultContainer = useMemo(() => {
    if (!containerOptions.length) return '';
    if (layout !== 'database-schema' && containerOptions.includes(database)) return database;
    return containerOptions[0];
  }, [containerOptions, database, layout]);

  useEffect(() => {
    if (!open) return;
    setScope(defaultScope);
    setQuery('');
  }, [defaultScope, open]);

  useEffect(() => {
    if (!open) return;
    setSelectedContainer((current) => (containerOptions.includes(current) ? current : defaultContainer));
  }, [containerOptions, defaultContainer, open]);

  useEffect(() => {
    if (!open || scope !== 'table' || !selectedContainer) {
      setTables([]);
      setTableLoading(false);
      setTableError(false);
      return undefined;
    }
    let alive = true;
    setTableLoading(true);
    setTableError(false);
    loadTables(selectedContainer).then((names) => {
      if (alive) setTables(names);
    }).catch(() => {
      if (!alive) return;
      setTables([]);
      setTableError(true);
    }).finally(() => {
      if (alive) setTableLoading(false);
    });
    return () => { alive = false; };
  }, [loadTables, open, scope, selectedContainer, tableReloadKey]);

  const databaseScopeNames = useMemo(() => {
    if (layout === 'database-schema') return database ? [database] : [];
    return databases;
  }, [database, databases, layout]);
  const searchResult = useMemo(() => (
    scope === 'database'
      ? buildDatabaseCandidates(layout, databaseScopeNames, query, BATCH_GRANT_RESULT_LIMIT)
      : buildTableCandidates(layout, selectedContainer, tables, query, BATCH_GRANT_RESULT_LIMIT)
  ), [databaseScopeNames, layout, query, scope, selectedContainer, tables]);

  const privileges = useMemo(() => {
    const seen = new Set<string>();
    return profile.privileges.filter((item) => {
      if (!item.scopes.includes(scope) || seen.has(item.name)) return false;
      seen.add(item.name);
      return true;
    });
  }, [profile.privileges, scope]);

  const changeScope = useCallback((nextScope: BatchGrantScope) => {
    setScope(nextScope);
    setQuery('');
  }, []);
  const reloadTables = useCallback(() => setTableReloadKey((key) => key + 1), []);

  return {
    availableScopes,
    scope,
    changeScope,
    query,
    setQuery,
    selectedContainer,
    setSelectedContainer,
    containerOptions,
    tableLoading,
    tableError,
    reloadTables,
    searchResult,
    privileges,
  };
};
