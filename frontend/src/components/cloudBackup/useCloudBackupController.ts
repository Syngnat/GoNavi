import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { message } from 'antd';
import type { CloudBackupRestorePreview } from '../CloudBackupRestoreDialog';
import { countCloudBackupPulledItems } from './cloudBackupRestoreSummary';
import {
  extractCloudBackupErrorMessage,
  notifyCloudBackupSyncResult,
  refreshRestoredCloudBackupStoreState,
  showCloudBackupSuccessFeedback,
} from './cloudBackupSyncFeedback';
import {
  buildCloudBackupPayloadInput,
  DEFAULT_CLOUD_BACKUP_CONFIG,
  EMPTY_SECRET_DRAFT,
  fallbackText,
  getCloudBackupBindings,
  hasUnsavedCloudBackupChanges,
  inferCloudBackupHint,
  normalizeLoadedCloudBackupConfig,
  type CloudBackupClearFlags,
  type CloudBackupConfig,
  type CloudBackupPreviewItemResult,
  type CloudBackupSecretDraft,
  type CloudBackupSecretField,
  type CloudBackupTestResult,
  type CloudBackupTranslate,
} from './cloudBackupTypes';
import { flushActiveConnectionSidebarLayout } from '../../utils/connectionSidebarLayoutCoordinator';

const REVEALED_SECRET_AUTO_HIDE_MS = 60_000;

const buildAutoPreviewDestKey = (cfg: CloudBackupConfig): string => {
  const isS3 = cfg.provider === 's3';
  const remoteAvailable = isS3 ? cfg.s3RemoteAvailable : cfg.webdavRemoteAvailable;
  if (!remoteAvailable) return '';
  return isS3
    ? `${cfg.provider}|${cfg.s3Endpoint}|${cfg.s3Bucket || ''}|${cfg.s3ObjectKey}`
    : `${cfg.provider}|${cfg.webdavEndpoint}|${cfg.webdavFilePath}`;
};

export type CloudBackupActiveAction = 'idle' | 'check-hero' | 'check-card' | 'check-drawer' | 'sync' | 'restore';

export function useCloudBackupController(t: CloudBackupTranslate) {
  const [config, setConfig] = useState<CloudBackupConfig>(DEFAULT_CLOUD_BACKUP_CONFIG);
  const [savedConfig, setSavedConfig] = useState<CloudBackupConfig>(DEFAULT_CLOUD_BACKUP_CONFIG);
  const [secrets, setSecrets] = useState<CloudBackupSecretDraft>(EMPTY_SECRET_DRAFT);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [activeAction, setActiveAction] = useState<CloudBackupActiveAction>('idle');
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState('');
  const [testResult, setTestResult] = useState<CloudBackupTestResult | null>(null);
  const [preview, setPreview] = useState<CloudBackupRestorePreview | null>(null);
  const [autoLoadingPreview, setAutoLoadingPreview] = useState(false);
  const [selectedPreviewItem, setSelectedPreviewItem] = useState<CloudBackupPreviewItemResult | null>(null);
  const [loadingPreviewItemKey, setLoadingPreviewItemKey] = useState<string | null>(null);
  const [previewItemError, setPreviewItemError] = useState('');
  const [revealedSecrets, setRevealedSecrets] = useState<Partial<Record<CloudBackupSecretField, string>>>({});
  const [revealingField, setRevealingField] = useState<CloudBackupSecretField | null>(null);
  const [secretResetVersion, setSecretResetVersion] = useState(0);
  const [restoreModalOpen, setRestoreModalOpen] = useState(false);
  const [restoreModalPreview, setRestoreModalPreview] = useState<CloudBackupRestorePreview | null>(null);
  const [restoreModalError, setRestoreModalError] = useState('');

  const mountedRef = useRef(true);
  const configRef = useRef(config);
  configRef.current = config;
  const revealedSecretsRef = useRef(revealedSecrets);
  revealedSecretsRef.current = revealedSecrets;
  const autoPreviewDestRef = useRef('');
  const loadConfigRequestIdRef = useRef(0);
  const testRequestIdRef = useRef(0);
  const previewEpochRef = useRef(0);
  const previewRequestIdRef = useRef(0);
  const previewItemRequestIdRef = useRef(0);
  const revealSeqRef = useRef(0);
  const revealRequestIdsRef = useRef<Partial<Record<CloudBackupSecretField, number>>>({});
  const revealTimersRef = useRef<Partial<Record<CloudBackupSecretField, number>>>({});

  const clearRevealTimer = useCallback((field: CloudBackupSecretField) => {
    const timer = revealTimersRef.current[field];
    if (timer !== undefined) {
      window.clearTimeout(timer);
      delete revealTimersRef.current[field];
    }
  }, []);

  const clearAllRevealTimers = useCallback(() => {
    const timers = revealTimersRef.current;
    (Object.keys(timers) as CloudBackupSecretField[]).forEach((field) => {
      const timer = timers[field];
      if (timer !== undefined) {
        window.clearTimeout(timer);
      }
      delete timers[field];
    });
  }, []);

  const clearAllRevealedSecrets = useCallback(() => {
    clearAllRevealTimers();
    revealSeqRef.current += 1;
    revealRequestIdsRef.current = {};
    setRevealedSecrets((current) => (Object.keys(current).length === 0 ? current : {}));
    setRevealingField(null);
  }, [clearAllRevealTimers]);

  const handleHideSecret = useCallback((field: CloudBackupSecretField) => {
    clearRevealTimer(field);
    revealRequestIdsRef.current[field] = ++revealSeqRef.current;
    setRevealingField((current) => (current === field ? null : current));
    setRevealedSecrets((current) => {
      if (!(field in current)) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  }, [clearRevealTimer]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      loadConfigRequestIdRef.current += 1;
      testRequestIdRef.current += 1;
      previewEpochRef.current += 1;
      previewRequestIdRef.current += 1;
      previewItemRequestIdRef.current += 1;
      revealSeqRef.current += 1;
      revealRequestIdsRef.current = {};
      clearAllRevealTimers();
    };
  }, [clearAllRevealTimers]);

  const unavailable = !getCloudBackupBindings()?.CloudBackupGetConfig;
  const hasUnsavedChanges = useMemo(
    () => hasUnsavedCloudBackupChanges(config, savedConfig, secrets),
    [config, savedConfig, secrets],
  );
  const remoteOperationsDisabled = unavailable || !config.enabled || hasUnsavedChanges;

  const loadConfig = useCallback(async (options: {
    suppressAutoPreview?: boolean;
    silentLoading?: boolean;
  } = {}): Promise<CloudBackupConfig | null> => {
    const bindings = getCloudBackupBindings();
    const requestId = ++loadConfigRequestIdRef.current;
    if (!bindings?.CloudBackupGetConfig) {
      if (mountedRef.current) setLoading(false);
      return null;
    }
    if (!options.silentLoading) {
      setLoading(true);
    }
    setError('');
    try {
      const loaded = await bindings.CloudBackupGetConfig();
      if (!mountedRef.current || loadConfigRequestIdRef.current !== requestId) {
        return null;
      }
      const next = normalizeLoadedCloudBackupConfig(loaded);
      if (options.suppressAutoPreview) {
        autoPreviewDestRef.current = buildAutoPreviewDestKey(next);
      }
      setConfig(next);
      setSavedConfig(next);
      clearAllRevealedSecrets();
      setSecretResetVersion((version) => version + 1);
      return next;
    } catch (loadError) {
      if (mountedRef.current && loadConfigRequestIdRef.current === requestId) {
        setError(extractCloudBackupErrorMessage(loadError));
      }
      return null;
    } finally {
      if (mountedRef.current && loadConfigRequestIdRef.current === requestId && !options.silentLoading) {
        setLoading(false);
      }
    }
  }, [clearAllRevealedSecrets]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const refreshPreview = useCallback(async (options: {
    silent?: boolean;
    trackAutoLoading?: boolean;
    destKey?: string;
  } = {}): Promise<CloudBackupRestorePreview | null> => {
    const bindings = getCloudBackupBindings();
    if (typeof bindings?.CloudBackupPreviewRestore !== 'function') return null;
    const requestId = ++previewRequestIdRef.current;
    const epoch = previewEpochRef.current;
    previewItemRequestIdRef.current += 1;
    if (options.destKey) {
      autoPreviewDestRef.current = options.destKey;
    }
    if (options.trackAutoLoading) {
      setAutoLoadingPreview(true);
    }
    try {
      const nextPreview = await bindings.CloudBackupPreviewRestore();
      if (!mountedRef.current || previewRequestIdRef.current !== requestId || previewEpochRef.current !== epoch) {
        return null;
      }
      setPreview(nextPreview);
      setSelectedPreviewItem(null);
      setPreviewItemError('');
      setLoadingPreviewItemKey(null);
      return nextPreview;
    } catch (previewError) {
      if (!mountedRef.current || previewRequestIdRef.current !== requestId || previewEpochRef.current !== epoch) {
        return null;
      }
      if (!options.silent) {
        setError(extractCloudBackupErrorMessage(previewError));
      }
      return null;
    } finally {
      if (options.trackAutoLoading && mountedRef.current && previewRequestIdRef.current === requestId) {
        setAutoLoadingPreview(false);
      }
    }
  }, []);

  // Must run before the auto-preview effect so reverting an endpoint edit resets
  // autoPreviewDestRef and lets auto-preview re-hydrate in the same commit.
  useEffect(() => {
    previewEpochRef.current += 1;
    previewRequestIdRef.current += 1;
    previewItemRequestIdRef.current += 1;
    autoPreviewDestRef.current = '';
    setPreview(null);
    setSelectedPreviewItem(null);
    setPreviewItemError('');
    setLoadingPreviewItemKey(null);
    setAutoLoadingPreview(false);
    setRestoreModalOpen(false);
    setRestoreModalPreview(null);
    setRestoreModalError('');
  }, [
    config.provider,
    config.webdavEndpoint,
    config.webdavFilePath,
    config.s3Endpoint,
    config.s3Bucket,
    config.s3Region,
    config.s3ObjectKey,
    config.s3AddressingStyle,
    config.proxyMode,
    config.allowInsecureHttp,
    secrets,
  ]);

  useEffect(() => {
    if (loading || unavailable || !savedConfig.enabled || hasUnsavedChanges) return;
    const destKey = buildAutoPreviewDestKey(savedConfig);
    if (!destKey || autoPreviewDestRef.current === destKey) return;
    if (typeof getCloudBackupBindings()?.CloudBackupPreviewRestore !== 'function') return;
    let settled = false;
    const expectedRequestId = previewRequestIdRef.current + 1;
    void refreshPreview({ silent: true, trackAutoLoading: true, destKey })
      .finally(() => {
        settled = true;
      });
    return () => {
      if (!settled) {
        if (previewRequestIdRef.current === expectedRequestId) {
          previewRequestIdRef.current += 1;
        }
        if (autoPreviewDestRef.current === destKey) {
          autoPreviewDestRef.current = '';
        }
        setAutoLoadingPreview(false);
      }
    };
  }, [hasUnsavedChanges, loading, refreshPreview, savedConfig, unavailable]);

  const patchConfig = useCallback((patch: Partial<CloudBackupConfig>) => {
    if (patch.provider !== undefined && patch.provider !== configRef.current.provider) {
      testRequestIdRef.current += 1;
      setTesting(false);
      setTestResult(null);
      clearAllRevealedSecrets();
      setSecretResetVersion((version) => version + 1);
    }
    setConfig((current) => ({ ...current, ...patch }));
  }, [clearAllRevealedSecrets]);

  const patchSecrets = useCallback((patch: Partial<CloudBackupSecretDraft>) => {
    (Object.keys(patch) as CloudBackupSecretField[]).forEach((field) => {
      handleHideSecret(field);
    });
    setSecrets((current) => ({ ...current, ...patch }));
  }, [handleHideSecret]);

  const persistConfig = useCallback(async (
    nextConfig: CloudBackupConfig,
    clearFlags: CloudBackupClearFlags = {},
  ) => {
    const bindings = getCloudBackupBindings();
    if (!bindings?.SaveCloudBackupConfig) return;
    if (nextConfig.backupCategories.length === 0) {
      message.warning(fallbackText(t, 'app.cloud_backup.selection.required', 'Select at least one category to back up.'));
      return;
    }
    setSaving(true);
    setError('');
    try {
      const saved = await bindings.SaveCloudBackupConfig(
        buildCloudBackupPayloadInput(nextConfig, secrets, clearFlags),
      );
      if (!mountedRef.current) return;
      const normalized = normalizeLoadedCloudBackupConfig(saved);
      testRequestIdRef.current += 1;
      previewEpochRef.current += 1;
      previewRequestIdRef.current += 1;
      previewItemRequestIdRef.current += 1;
      autoPreviewDestRef.current = '';
      setTesting(false);
      setConfig(normalized);
      setSavedConfig(normalized);
      setSecrets(EMPTY_SECRET_DRAFT);
      clearAllRevealedSecrets();
      setSecretResetVersion((version) => version + 1);
      const providerLabel = normalized.provider === 's3'
        ? fallbackText(t, 'app.cloud_backup.provider.s3', 'S3')
        : fallbackText(t, 'app.cloud_backup.provider.webdav', 'WebDAV');
      const scheduleLabel = fallbackText(t, `app.cloud_backup.schedule.${normalized.schedule}`, normalized.schedule);
      showCloudBackupSuccessFeedback(
        'cloud-backup-config-saved',
        fallbackText(t, 'app.cloud_backup.feedback.saved.title', 'Cloud backup settings saved'),
        fallbackText(
          t,
          'app.cloud_backup.feedback.saved.description',
          `Saved the ${providerLabel} configuration, ${normalized.backupCategories.length} backup categories, and the "${scheduleLabel}" sync schedule.`,
          { provider: providerLabel, count: normalized.backupCategories.length, schedule: scheduleLabel },
        ),
      );
    } catch (saveError) {
      if (mountedRef.current) {
        setError(extractCloudBackupErrorMessage(saveError));
      }
    } finally {
      if (mountedRef.current) {
        setSaving(false);
      }
    }
  }, [clearAllRevealedSecrets, secrets, t]);

  const runTestConnection = useCallback(async (overrideConfig?: CloudBackupConfig) => {
    const bindings = getCloudBackupBindings();
    if (!bindings?.CloudBackupTestConnection) return;
    const targetConfig = overrideConfig ?? configRef.current;
    const targetProvider = targetConfig.provider;
    const requestId = ++testRequestIdRef.current;
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    setTesting(true);
    setError('');
    try {
      const result = await bindings.CloudBackupTestConnection(
        buildCloudBackupPayloadInput(targetConfig, secrets),
      );
      if (!mountedRef.current || testRequestIdRef.current !== requestId) return;
      const normalizedResult: CloudBackupTestResult = {
        ...result,
        hint: result.hint || (result.success ? '' : inferCloudBackupHint(targetConfig, result.message || '')),
      };
      setTestResult(normalizedResult);
      if (normalizedResult.success) {
        setConfig((current) => (targetProvider === 's3'
          ? {
            ...current,
            s3RemoteAvailable: normalizedResult.remoteExists,
            s3RemoteUpdatedAt: normalizedResult.remoteUpdatedAt || current.s3RemoteUpdatedAt,
          }
          : {
            ...current,
            webdavRemoteAvailable: normalizedResult.remoteExists,
            webdavRemoteUpdatedAt: normalizedResult.remoteUpdatedAt || current.webdavRemoteUpdatedAt,
          }));
      }
    } catch (testError) {
      if (!mountedRef.current || testRequestIdRef.current !== requestId) return;
      const errMsg = extractCloudBackupErrorMessage(testError);
      const elapsed = Math.max(
        1,
        Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt),
      );
      setTestResult({
        success: false,
        provider: targetProvider,
        latencyMs: elapsed,
        remoteExists: false,
        message: errMsg,
        hint: inferCloudBackupHint(targetConfig, errMsg),
      });
    } finally {
      if (mountedRef.current && testRequestIdRef.current === requestId) {
        setTesting(false);
      }
    }
  }, [secrets]);

  const handleQuickSwitchDirect = useCallback(() => {
    const nextConfig: CloudBackupConfig = { ...configRef.current, proxyMode: 'direct' };
    setConfig(nextConfig);
    void runTestConnection(nextConfig);
  }, [runTestConnection]);

  const handleSyncNow = useCallback(async () => {
    const bindings = getCloudBackupBindings();
    if (!bindings?.CloudBackupSyncNow || remoteOperationsDisabled || activeAction !== 'idle') return;
    setActiveAction('sync');
    setError('');
    try {
      await flushActiveConnectionSidebarLayout().catch(() => undefined);
      const syncStatus = await bindings.CloudBackupSyncNow();
      if (!mountedRef.current) return;
      const pulledTotal = countCloudBackupPulledItems(syncStatus);
      if (pulledTotal > 0) {
        await refreshRestoredCloudBackupStoreState();
        if (!mountedRef.current) return;
      }
      const nextConfig = await loadConfig({ suppressAutoPreview: true, silentLoading: true });
      if (!mountedRef.current) return;
      setTestResult(null);
      const effectiveConfig = nextConfig ?? configRef.current;
      const destKey = buildAutoPreviewDestKey(effectiveConfig);
      void refreshPreview({ silent: true, destKey });
      notifyCloudBackupSyncResult(t, effectiveConfig, syncStatus);
    } catch (syncError) {
      if (mountedRef.current) {
        setError(extractCloudBackupErrorMessage(syncError));
      }
    } finally {
      if (mountedRef.current) {
        setActiveAction('idle');
      }
    }
  }, [activeAction, loadConfig, refreshPreview, remoteOperationsDisabled, t]);

  const handleCheckRemote = useCallback(async (source: 'hero' | 'card' | 'drawer' = 'hero') => {
    const bindings = getCloudBackupBindings();
    if (!bindings?.CloudBackupPreviewRestore || remoteOperationsDisabled || activeAction !== 'idle') return;
    setActiveAction(
      source === 'card' ? 'check-card' : source === 'drawer' ? 'check-drawer' : 'check-hero',
    );
    setError('');
    try {
      await refreshPreview({ silent: false, destKey: buildAutoPreviewDestKey(savedConfig) });
    } finally {
      if (mountedRef.current) {
        setActiveAction('idle');
      }
    }
  }, [activeAction, refreshPreview, remoteOperationsDisabled, savedConfig]);

  const handleRevealSecret = useCallback(async (field: CloudBackupSecretField): Promise<string | null> => {
    const existing = revealedSecretsRef.current[field];
    if (typeof existing === 'string' && existing.length > 0) {
      return existing;
    }
    const bindings = getCloudBackupBindings();
    if (!bindings?.CloudBackupRevealSecret) {
      return null;
    }
    const requestId = ++revealSeqRef.current;
    revealRequestIdsRef.current[field] = requestId;
    setRevealingField(field);
    try {
      const value = await bindings.CloudBackupRevealSecret(field);
      if (!mountedRef.current || revealRequestIdsRef.current[field] !== requestId) {
        return null;
      }
      setRevealedSecrets((current) => ({ ...current, [field]: value }));
      clearRevealTimer(field);
      revealTimersRef.current[field] = window.setTimeout(() => {
        if (mountedRef.current) {
          handleHideSecret(field);
        }
      }, REVEALED_SECRET_AUTO_HIDE_MS);
      return value;
    } catch (revealError) {
      if (mountedRef.current && revealRequestIdsRef.current[field] === requestId) {
        setError(extractCloudBackupErrorMessage(revealError));
      }
      return null;
    } finally {
      if (mountedRef.current && revealRequestIdsRef.current[field] === requestId) {
        setRevealingField((current) => (current === field ? null : current));
      }
    }
  }, [clearRevealTimer, handleHideSecret]);

  const handleClearSelectedPreviewItem = useCallback(() => {
    previewItemRequestIdRef.current += 1;
    setSelectedPreviewItem(null);
    setPreviewItemError('');
    setLoadingPreviewItemKey(null);
  }, []);

  const handleSelectPreviewItem = useCallback(async (category: string, itemKey: string) => {
    const compositeKey = `${category}:${itemKey}`;
    if (selectedPreviewItem && `${selectedPreviewItem.category}:${selectedPreviewItem.itemKey}` === compositeKey) {
      handleClearSelectedPreviewItem();
      return;
    }
    const bindings = getCloudBackupBindings();
    if (!bindings?.CloudBackupPreviewItem) return;
    const requestId = ++previewItemRequestIdRef.current;
    const epoch = previewEpochRef.current;
    const isCurrent = () => (
      mountedRef.current
      && previewItemRequestIdRef.current === requestId
      && previewEpochRef.current === epoch
    );
    setLoadingPreviewItemKey(compositeKey);
    setPreviewItemError('');
    try {
      let token = String(preview?.confirmationToken || '').trim();
      if (!token && typeof bindings.CloudBackupPreviewRestore === 'function') {
        previewRequestIdRef.current += 1;
        const refreshed = await bindings.CloudBackupPreviewRestore();
        if (!isCurrent()) return;
        setPreview(refreshed);
        token = String(refreshed?.confirmationToken || '').trim();
      }
      if (!token) {
        throw new Error('restore preview expired; check the remote backup again');
      }
      try {
        const item = await bindings.CloudBackupPreviewItem(token, category, itemKey);
        if (!isCurrent()) return;
        setSelectedPreviewItem(item);
      } catch (firstErr) {
        if (!isCurrent()) return;
        const firstMsg = extractCloudBackupErrorMessage(firstErr).toLowerCase();
        if (
          (firstMsg.includes('expired') || firstMsg.includes('preview'))
          && typeof bindings.CloudBackupPreviewRestore === 'function'
        ) {
          previewRequestIdRef.current += 1;
          const refreshed = await bindings.CloudBackupPreviewRestore();
          if (!isCurrent()) return;
          setPreview(refreshed);
          const refreshedToken = String(refreshed?.confirmationToken || '').trim();
          if (refreshedToken) {
            const retriedItem = await bindings.CloudBackupPreviewItem(refreshedToken, category, itemKey);
            if (!isCurrent()) return;
            setSelectedPreviewItem(retriedItem);
            return;
          }
        }
        throw firstErr;
      }
    } catch (itemErr) {
      if (!isCurrent()) return;
      setSelectedPreviewItem(null);
      setPreviewItemError(extractCloudBackupErrorMessage(itemErr));
    } finally {
      if (mountedRef.current && previewItemRequestIdRef.current === requestId) {
        setLoadingPreviewItemKey(null);
      }
    }
  }, [handleClearSelectedPreviewItem, preview?.confirmationToken, selectedPreviewItem]);

  const handleRestore = useCallback(async () => {
    const bindings = getCloudBackupBindings();
    if (!bindings?.CloudBackupRestore || remoteOperationsDisabled || activeAction !== 'idle') return;
    setError('');
    setRestoreModalError('');
    if (preview && String(preview.confirmationToken || '').trim()) {
      setRestoreModalPreview(preview);
      setRestoreModalOpen(true);
      return;
    }
    if (typeof bindings.CloudBackupPreviewRestore !== 'function') {
      setError(fallbackText(t, 'app.cloud_backup.unavailable', 'Cloud backup is unavailable in this runtime.'));
      return;
    }
    setActiveAction('check-drawer');
    try {
      const freshPreview = await refreshPreview({ silent: false, destKey: buildAutoPreviewDestKey(savedConfig) });
      if (!mountedRef.current || !freshPreview) return;
      if (!String(freshPreview.confirmationToken || '').trim()) {
        setError(fallbackText(
          t,
          'app.cloud_backup.restore.preview_expired',
          'The restore preview is no longer valid. Check the remote backup again.',
        ));
        return;
      }
      setRestoreModalPreview(freshPreview);
      setRestoreModalOpen(true);
    } finally {
      if (mountedRef.current) {
        setActiveAction('idle');
      }
    }
  }, [activeAction, preview, refreshPreview, remoteOperationsDisabled, savedConfig, t]);

  const handleCloseRestoreModal = useCallback(() => {
    if (activeAction === 'restore') return;
    setRestoreModalOpen(false);
    setRestoreModalError('');
  }, [activeAction]);

  const handleConfirmRestore = useCallback(async (selectedCategories: string[]) => {
    const bindings = getCloudBackupBindings();
    if (!bindings?.CloudBackupRestore || activeAction !== 'idle') return;
    if (selectedCategories.length === 0) return;
    const confirmationToken = String(restoreModalPreview?.confirmationToken || '').trim();
    if (!confirmationToken) {
      setRestoreModalError(fallbackText(
        t,
        'app.cloud_backup.restore.preview_expired',
        'The restore preview is no longer valid. Check the remote backup again.',
      ));
      return;
    }
    setActiveAction('restore');
    setRestoreModalError('');
    try {
      const result = await bindings.CloudBackupRestore({
        confirmationToken,
        categories: selectedCategories,
      });
      if (!mountedRef.current) return;
      setRestoreModalOpen(false);
      setRestoreModalPreview(null);
      previewEpochRef.current += 1;
      previewRequestIdRef.current += 1;
      previewItemRequestIdRef.current += 1;
      autoPreviewDestRef.current = '';
      setPreview(null);
      setSelectedPreviewItem(null);
      setPreviewItemError('');
      setLoadingPreviewItemKey(null);
      await refreshRestoredCloudBackupStoreState();
      if (!mountedRef.current) return;
      if (result?.restartRequired) {
        message.warning(fallbackText(
          t,
          'app.cloud_backup.restore.restart_required',
          'Restore completed. Restart GoNavi to apply the restored settings and credentials.',
        ));
      } else {
        showCloudBackupSuccessFeedback(
          'cloud-backup-restore-complete',
          fallbackText(t, 'app.cloud_backup.feedback.restored.title', 'Restored from cloud backup'),
          fallbackText(
            t,
            'app.cloud_backup.feedback.restored.description',
            `Restored ${selectedCategories.length} categories from the cloud snapshot.`,
            { count: selectedCategories.length },
          ),
        );
      }
      await loadConfig({ silentLoading: true });
    } catch (restoreError) {
      if (mountedRef.current) {
        const errMsg = extractCloudBackupErrorMessage(restoreError);
        const lowerMsg = errMsg.toLowerCase();
        const isExpiredConfirmation = lowerMsg.includes('expired')
          || lowerMsg.includes('confirmation')
          || lowerMsg.includes('preview');
        if (isExpiredConfirmation) {
          const refreshed = await refreshPreview({
            silent: true,
            destKey: buildAutoPreviewDestKey(savedConfig),
          });
          if (!mountedRef.current) return;
          if (refreshed && String(refreshed.confirmationToken || '').trim()) {
            setRestoreModalPreview(refreshed);
            setRestoreModalError(fallbackText(
              t,
              'app.cloud_backup.restore.preview_refreshed',
              'The restore preview expired or the cloud snapshot changed. Contents have been refreshed automatically — please review and confirm again.',
            ));
          } else {
            setPreview(null);
            setRestoreModalPreview(null);
            setRestoreModalOpen(false);
            setError(errMsg);
          }
        } else {
          setRestoreModalError(errMsg);
        }
      }
    } finally {
      if (mountedRef.current) {
        setActiveAction('idle');
      }
    }
  }, [activeAction, loadConfig, refreshPreview, restoreModalPreview?.confirmationToken, savedConfig, t]);

  return {
    config,
    secrets,
    loading,
    saving,
    activeAction,
    testing,
    error,
    testResult,
    preview,
    autoLoadingPreview,
    selectedPreviewItem,
    loadingPreviewItemKey,
    previewItemError,
    revealedSecrets,
    revealingField,
    secretResetVersion,
    restoreModalOpen,
    restoreModalPreview,
    restoreModalError,
    unavailable,
    hasUnsavedChanges,
    remoteOperationsDisabled,
    setError,
    setSelectedPreviewItem,
    handleClearSelectedPreviewItem,
    patchConfig,
    patchSecrets,
    persistConfig,
    runTestConnection,
    handleQuickSwitchDirect,
    handleSyncNow,
    handleCheckRemote,
    handleSelectPreviewItem,
    handleRevealSecret,
    handleHideSecret,
    handleRestore,
    handleConfirmRestore,
    handleCloseRestoreModal,
  };
}
