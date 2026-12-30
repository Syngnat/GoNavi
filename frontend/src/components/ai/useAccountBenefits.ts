import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchAccountBenefits,
  fetchBenefitCredential,
  performBenefitCheckin,
  type AccountBenefits,
} from './aiPluginProviderBenefitsApi';

export interface AccountBenefitsController {
  visible: boolean;
  loading: boolean;
  data: AccountBenefits | null;
  revealedKey: string;
  keyBusy: boolean;
  checkingIn: boolean;
  resetDeadline: number;
  error: string;
  refresh: () => Promise<void>;
  revealKey: () => Promise<string>;
  hideKey: () => void;
  checkin: () => Promise<{ ok: boolean; needsPortal: boolean; message: string }>;
}

export function useAccountBenefits(
  pluginId: string | undefined,
  accountReady: boolean,
): AccountBenefitsController {
  const [visible, setVisible] = useState(false);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<AccountBenefits | null>(null);
  const [revealedKey, setRevealedKey] = useState('');
  const [keyBusy, setKeyBusy] = useState(false);
  const [checkingIn, setCheckingIn] = useState(false);
  const [resetDeadline, setResetDeadline] = useState(0);
  const [error, setError] = useState('');
  const mounted = useRef(true);
  const loadSeq = useRef(0);
  const keySeq = useRef(0);
  const checkinSeq = useRef(0);
  const activeContextRef = useRef({ pluginId: pluginId ?? '', accountReady });
  activeContextRef.current = { pluginId: pluginId ?? '', accountReady };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    if (!pluginId || !accountReady) {
      loadSeq.current += 1;
      keySeq.current += 1;
      checkinSeq.current += 1;
      setLoading(false);
      setKeyBusy(false);
      setCheckingIn(false);
      setVisible(false);
      setData(null);
      setRevealedKey('');
      setResetDeadline(0);
      setError('');
      return;
    }
    const token = ++loadSeq.current;
    setLoading(true);
    const outcome = await fetchAccountBenefits(pluginId);
    if (!mounted.current || token !== loadSeq.current) return;
    setLoading(false);
    if (outcome.kind === 'unsupported') {
      setVisible(false);
      setData(null);
      setResetDeadline(0);
      setError('');
      return;
    }
    if (outcome.kind === 'error') {
      setError(outcome.message);
      return;
    }
    const next = outcome.data;
    if (next.state !== 'ready') {
      setVisible(false);
      setData(null);
      setResetDeadline(0);
      setError('');
      return;
    }
    setVisible(true);
    setData(next);
    setError('');
    const resetSecs = next.usage?.resetInSeconds ?? 0;
    setResetDeadline(resetSecs > 0 ? Date.now() + resetSecs * 1000 : 0);
  }, [pluginId, accountReady]);

  // Clear previous plugin's benefits and transient busy flags immediately on plugin switch.
  useEffect(() => {
    keySeq.current += 1;
    checkinSeq.current += 1;
    setKeyBusy(false);
    setCheckingIn(false);
    setRevealedKey('');
    setVisible(false);
    setData(null);
    setResetDeadline(0);
    setError('');
    void load();
  }, [load]);

  const revealKey = useCallback(async (): Promise<string> => {
    if (!pluginId || !accountReady) return '';
    if (revealedKey) return revealedKey;
    const token = ++keySeq.current;
    const originPlugin = pluginId;
    setKeyBusy(true);
    setError('');
    try {
      const outcome = await fetchBenefitCredential(originPlugin);
      if (
        !mounted.current
        || token !== keySeq.current
        || activeContextRef.current.pluginId !== originPlugin
        || !activeContextRef.current.accountReady
      ) {
        return '';
      }
      if (outcome.kind === 'ok' && outcome.data) {
        setRevealedKey(outcome.data);
        return outcome.data;
      }
      if (outcome.kind === 'error' && outcome.message) {
        setError(outcome.message);
      }
      return '';
    } finally {
      if (mounted.current && token === keySeq.current) {
        setKeyBusy(false);
      }
    }
  }, [pluginId, accountReady, revealedKey]);

  const hideKey = useCallback(() => {
    setRevealedKey('');
  }, []);

  const checkin = useCallback(async (): Promise<{ ok: boolean; needsPortal: boolean; message: string }> => {
    if (!pluginId || !accountReady || checkingIn) return { ok: false, needsPortal: false, message: '' };
    const token = ++checkinSeq.current;
    const originPlugin = pluginId;
    setCheckingIn(true);
    setError('');
    try {
      const outcome = await performBenefitCheckin(originPlugin);
      if (
        !mounted.current
        || token !== checkinSeq.current
        || activeContextRef.current.pluginId !== originPlugin
        || !activeContextRef.current.accountReady
      ) {
        return { ok: false, needsPortal: false, message: '' };
      }
      if (outcome.kind === 'ok' && outcome.data.checkedIn) {
        await load();
        return { ok: true, needsPortal: false, message: '' };
      }
      const message = outcome.kind === 'error' ? outcome.message : '';
      const needsPortal = /captcha|滑块|验证/i.test(message);
      if (message && !needsPortal) {
        setError(message);
      }
      return { ok: false, needsPortal, message };
    } finally {
      if (mounted.current && token === checkinSeq.current) {
        setCheckingIn(false);
      }
    }
  }, [pluginId, accountReady, checkingIn, load]);

  return {
    visible,
    loading,
    data,
    revealedKey,
    keyBusy,
    checkingIn,
    resetDeadline,
    error,
    refresh: load,
    revealKey,
    hideKey,
    checkin,
  };
}
