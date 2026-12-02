import { useCallback, useEffect, useMemo, useState } from 'react';
import type { UMGrant, UMServerProfile } from '../userManagementTypes';
import {
  BATCH_GRANT_TARGET_LIMIT,
  type BatchGrantCandidate,
  type BatchGrantScope,
} from './batchObjectGrants';
import type { ObjectTreeLayout } from './objectPrivilegeTree';
import { useBatchGrantCatalog } from './useBatchGrantCatalog';
import { useBatchGrantMerge } from './useBatchGrantMerge';

interface BatchObjectGrantStateOptions {
  open: boolean;
  profile: UMServerProfile;
  layout: ObjectTreeLayout;
  database: string;
  databases: string[];
  draftGrants: UMGrant[];
  writable: boolean;
  loadTables: (database: string) => Promise<string[]>;
  onApply: (grants: UMGrant[]) => void;
}

/** 批量授权弹窗的搜索、选择、权限与草稿合并状态。 */
export const useBatchObjectGrantState = ({
  open,
  profile,
  layout,
  database,
  databases,
  draftGrants,
  writable,
  loadTables,
  onApply,
}: BatchObjectGrantStateOptions) => {
  const catalog = useBatchGrantCatalog({ open, profile, layout, database, databases, loadTables });
  const [selected, setSelected] = useState<BatchGrantCandidate[]>([]);
  const [selectedPrivileges, setSelectedPrivileges] = useState<string[]>([]);
  const [withGrantOption, setWithGrantOption] = useState(false);
  const [limitHit, setLimitHit] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSelected([]);
    setSelectedPrivileges([]);
    setWithGrantOption(false);
    setLimitHit(false);
  }, [open]);

  const selectedKeys = useMemo(() => new Set(selected.map((candidate) => candidate.key)), [selected]);
  const allVisibleSelected = catalog.searchResult.items.length > 0
    && catalog.searchResult.items.every((candidate) => selectedKeys.has(candidate.key));
  const changeCatalogScope = catalog.changeScope;

  const changeScope = useCallback((nextScope: BatchGrantScope) => {
    changeCatalogScope(nextScope);
    setSelected([]);
    setSelectedPrivileges([]);
    setWithGrantOption(false);
    setLimitHit(false);
  }, [changeCatalogScope]);

  const toggleCandidate = useCallback((candidate: BatchGrantCandidate) => {
    if (selectedKeys.has(candidate.key)) {
      setSelected((current) => current.filter((item) => item.key !== candidate.key));
      setLimitHit(false);
      return;
    }
    if (selected.length >= BATCH_GRANT_TARGET_LIMIT) {
      setLimitHit(true);
      return;
    }
    setSelected((current) => [...current, candidate]);
    setLimitHit(false);
  }, [selected, selectedKeys]);

  const toggleAllVisible = useCallback(() => {
    if (allVisibleSelected) {
      const visibleKeys = new Set(catalog.searchResult.items.map((candidate) => candidate.key));
      setSelected((current) => current.filter((candidate) => !visibleKeys.has(candidate.key)));
      setLimitHit(false);
      return;
    }
    const missing = catalog.searchResult.items.filter((candidate) => !selectedKeys.has(candidate.key));
    const remaining = BATCH_GRANT_TARGET_LIMIT - selected.length;
    setLimitHit(missing.length > remaining);
    if (remaining <= 0) return;
    setSelected((current) => [...current, ...missing.slice(0, remaining)]);
  }, [allVisibleSelected, catalog.searchResult.items, selected.length, selectedKeys]);

  const clearSelected = useCallback(() => {
    setSelected([]);
    setLimitHit(false);
  }, []);
  const draft = useBatchGrantMerge(draftGrants, selected, selectedPrivileges, withGrantOption, writable, onApply);

  return {
    ...catalog,
    changeScope,
    selected,
    selectedKeys,
    allVisibleSelected,
    toggleCandidate,
    toggleAllVisible,
    clearSelected,
    limitHit,
    targetLimit: BATCH_GRANT_TARGET_LIMIT,
    selectedPrivileges,
    setSelectedPrivileges,
    withGrantOption,
    setWithGrantOption,
    supportsGrantOption: profile.features.grantOption !== false,
    ...draft,
  };
};

export type BatchObjectGrantState = ReturnType<typeof useBatchObjectGrantState>;
