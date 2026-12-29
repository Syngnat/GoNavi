import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  buildChangeRequest,
  buildDraftFromDetail,
  buildNewDraft,
  countChanges,
  emptyPasswordDraft,
  type PasswordDraft,
  type PrincipalDraft,
} from './userManagementDraft';
import type {
  PrincipalKind,
  UMGrant,
  UMMembership,
  UMPrincipalDetail,
  UMServerProfile,
} from './userManagementTypes';

export type PrincipalDraftController = ReturnType<typeof usePrincipalDraft>;

// Component-local editor draft state. Passwords never enter the global store and
// are cleared on principal switch, apply, or unmount. Deriving from baseDraft keeps
// the rendered draft synchronous with detail changes (avoiding a 1-frame empty flash).
export const usePrincipalDraft = (
  profile: UMServerProfile | null,
  detail: UMPrincipalDetail | null,
  creatingKind: PrincipalKind | null,
  database: string,
) => {
  const original = useMemo<PrincipalDraft | null>(() => (detail ? buildDraftFromDetail(detail) : null), [detail]);
  const baseDraft = useMemo<PrincipalDraft | null>(() => {
    if (creatingKind && profile) return buildNewDraft(profile, creatingKind, database);
    return original ? { ...original, password: emptyPasswordDraft() } : null;
  }, [creatingKind, database, original, profile]);
  const [editState, setEditState] = useState<{ base: PrincipalDraft | null; draft: PrincipalDraft | null }>({
    base: null,
    draft: null,
  });
  const draft = editState.base === baseDraft ? editState.draft : baseDraft;

  useEffect(() => {
    setEditState((current) => (current.base === null && current.draft === null ? current : { base: null, draft: null }));
  }, [baseDraft]);

  useEffect(() => () => setEditState({ base: null, draft: null }), []);

  const update = useCallback((patch: Partial<PrincipalDraft>) => {
    setEditState((current) => {
      const active = current.base === baseDraft ? current.draft : baseDraft;
      return active ? { base: baseDraft, draft: { ...active, ...patch } } : current;
    });
  }, [baseDraft]);

  const setOption = useCallback((id: string, value: string) => {
    setEditState((current) => {
      const active = current.base === baseDraft ? current.draft : baseDraft;
      return active ? { base: baseDraft, draft: { ...active, options: { ...active.options, [id]: value } } } : current;
    });
  }, [baseDraft]);

  const setPassword = useCallback((patch: Partial<PasswordDraft>) => {
    setEditState((current) => {
      const active = current.base === baseDraft ? current.draft : baseDraft;
      return active ? { base: baseDraft, draft: { ...active, password: { ...active.password, ...patch } } } : current;
    });
  }, [baseDraft]);

  const setGrants = useCallback((grants: UMGrant[]) => update({ grants }), [update]);
  const setMemberOf = useCallback((memberOf: UMMembership[]) => update({ memberOf }), [update]);

  const reset = useCallback(() => {
    setEditState({ base: null, draft: null });
  }, []);

  // 预览请求不带口令明文。
  const previewRequest = useMemo(
    () => (draft ? buildChangeRequest(original, draft, { includeSecrets: false, database }) : null),
    [database, draft, original],
  );

  const buildApplyRequest = useCallback(
    () => (draft ? buildChangeRequest(original, draft, { includeSecrets: true, database }) : null),
    [database, draft, original],
  );

  return {
    original,
    draft,
    update,
    setOption,
    setPassword,
    setGrants,
    setMemberOf,
    reset,
    previewRequest,
    buildApplyRequest,
    changeCount: countChanges(previewRequest),
  };
};
