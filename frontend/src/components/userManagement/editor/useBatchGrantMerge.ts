import { useCallback, useMemo } from 'react';
import type { UMGrant } from '../userManagementTypes';
import {
  buildBatchGrantAdditions,
  mergeBatchGrants,
  type BatchGrantCandidate,
} from './batchObjectGrants';

/** 把批量选择展开并合并进现有权限草稿。 */
export const useBatchGrantMerge = (
  draftGrants: UMGrant[],
  selected: BatchGrantCandidate[],
  selectedPrivileges: string[],
  withGrantOption: boolean,
  writable: boolean,
  onApply: (grants: UMGrant[]) => void,
) => {
  const additions = useMemo(() => buildBatchGrantAdditions(
    selected.map((candidate) => candidate.target),
    selectedPrivileges,
    withGrantOption,
  ), [selected, selectedPrivileges, withGrantOption]);
  const merge = useMemo(() => mergeBatchGrants(draftGrants, additions), [additions, draftGrants]);
  const changeCount = merge.added + merge.upgraded;
  const canApply = writable && selected.length > 0 && selectedPrivileges.length > 0 && changeCount > 0;
  const apply = useCallback(() => {
    if (canApply) onApply(merge.grants);
  }, [canApply, merge.grants, onApply]);

  return { merge, changeCount, canApply, apply };
};
