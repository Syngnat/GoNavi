import { useCallback, useEffect, useRef, useState } from 'react';
import type { RpcConnectionConfig } from '../../utils/connectionRpcConfig';
import { normalizeDetail, normalizeOverview } from './userManagementModel';
import {
  requireUserManagementMethod,
  resolveUserManagementErrorMessage,
  unwrapUserManagementResult,
  type UserManagementBackend,
} from './userManagementRpc';
import type { PrincipalRef, UMOverview, UMPrincipalDetail } from './userManagementTypes';

type Translate = (key: string, params?: Record<string, string | number>) => string;

// Loads server probe profile and principal list; request sequence guard keeps only the latest refresh.
export const useUserManagementOverview = (
  backend: UserManagementBackend,
  config: RpcConnectionConfig | null,
  database: string,
  t: Translate,
) => {
  const [overview, setOverview] = useState<UMOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const requestRef = useRef(0);
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    if (!config) {
      setLoading(false);
      return () => {
        requestRef.current += 1;
      };
    }
    setLoading(true);
    setError('');
    const load = async () => {
      try {
        const call = requireUserManagementMethod(backend, 'UserMgmtOverview');
        const data = unwrapUserManagementResult(await call(config, { database: database || undefined }));
        if (requestRef.current !== requestId) return;
        setOverview(normalizeOverview(data));
      } catch (err) {
        if (requestRef.current !== requestId) return;
        setError(resolveUserManagementErrorMessage(err, tRef.current('user_management.error.load_failed')));
      } finally {
        if (requestRef.current === requestId) setLoading(false);
      }
    };
    void load();
    return () => {
      requestRef.current += 1;
    };
  }, [backend, config, database, reloadKey]);

  const reload = useCallback(() => setReloadKey((key) => key + 1), []);
  return { overview, loading, error, reload };
};

const DETAIL_LOADING_DELAY_MS = 160;

// Loads the selected principal detail; preserves previous detail during switches
// and delays the loading mask by 160ms so fast responses never blank or flash the editor.
export const usePrincipalDetail = (
  backend: UserManagementBackend,
  config: RpcConnectionConfig | null,
  ref: PrincipalRef | null,
  database: string,
  t: Translate,
) => {
  const [detail, setDetail] = useState<UMPrincipalDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [showLoading, setShowLoading] = useState(false);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [settledRequestKey, setSettledRequestKey] = useState('');
  const requestRef = useRef(0);
  const tRef = useRef(t);
  tRef.current = t;
  const refKey = ref ? JSON.stringify(ref) : '';
  const requestKey = config && refKey ? `${database}\0${refKey}\0${reloadKey}` : '';

  useEffect(() => {
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    setError('');
    if (!config || !refKey) {
      setDetail(null);
      setLoading(false);
      setShowLoading(false);
      setSettledRequestKey('');
      return () => {
        requestRef.current += 1;
      };
    }
    setLoading(true);
    setShowLoading(false);
    const delayTimer = window.setTimeout(() => {
      if (requestRef.current === requestId) setShowLoading(true);
    }, DETAIL_LOADING_DELAY_MS);
    const load = async () => {
      try {
        const call = requireUserManagementMethod(backend, 'UserMgmtDescribePrincipal');
        const data = unwrapUserManagementResult(await call(config, {
          ref: JSON.parse(refKey) as PrincipalRef,
          database: database || undefined,
        }));
        if (requestRef.current !== requestId) return;
        setDetail(normalizeDetail(data));
      } catch (err) {
        if (requestRef.current !== requestId) return;
        setDetail(null);
        setError(resolveUserManagementErrorMessage(err, tRef.current('user_management.error.detail_failed')));
      } finally {
        window.clearTimeout(delayTimer);
        if (requestRef.current === requestId) {
          setSettledRequestKey(requestKey);
          setLoading(false);
          setShowLoading(false);
        }
      }
    };
    void load();
    return () => {
      requestRef.current += 1;
      window.clearTimeout(delayTimer);
    };
  }, [backend, config, database, refKey, reloadKey, requestKey]);

  const reload = useCallback(() => setReloadKey((key) => key + 1), []);
  // Treat the synchronous transition frame before useEffect starts as loading too
  // so stale drafts from the previous principal cannot be edited or applied.
  const effectiveLoading = Boolean(requestKey) && (loading || settledRequestKey !== requestKey);
  return { detail, loading: effectiveLoading, showLoading, error, reload };
};
