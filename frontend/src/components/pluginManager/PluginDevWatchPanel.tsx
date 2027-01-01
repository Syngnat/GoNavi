import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Typography } from 'antd';
import { useI18n } from '../../i18n/provider';
import { pluginAPI } from '../../plugins/api';
import { pluginErrorText } from '../../plugins/apiResult';
import { notifyPluginLifecycle } from '../../plugins/events';
import { parsePluginInstallSpec } from '../../plugins/installSpec';
import { isDocumentHidden, subscribeDocumentVisibility } from '../../utils/documentVisibilityPause';
import { pickPluginPackageDirectory } from './pluginPackagePicker';

export const DEV_WATCH_POLL_MS = 2500;

function formatReloadClock(now: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

function isNotFoundPluginError(cause: unknown): boolean {
  if (cause && typeof cause === 'object' && 'key' in cause) {
    if ((cause as { key?: unknown }).key === 'plugin.backend.error.not_found') return true;
  }
  const text = cause instanceof Error ? cause.message : String(cause ?? '');
  return text.includes('not_found') || text.includes('not found');
}

interface WatchControllerArgs {
  allowed: boolean;
  effectiveDir: string;
  isLocalTarget: boolean;
  watching: boolean;
  installedIds?: ReadonlySet<string>;
  onInstalled: () => void;
}

function useDevWatchController({
  allowed,
  effectiveDir,
  isLocalTarget,
  watching,
  installedIds,
  onInstalled,
}: WatchControllerArgs) {
  const [reloading, setReloading] = useState(false);
  const [reloadCount, setReloadCount] = useState(0);
  const [lastReloadAt, setLastReloadAt] = useState('');
  const [watchError, setWatchError] = useState('');
  const aliveRef = useRef(true);
  const inFlightRef = useRef(false);
  const watchEpochRef = useRef(0);
  const lastDigestRef = useRef<string | null>(null);
  const knownInstalledRef = useRef<Set<string>>(new Set(installedIds ?? []));

  useEffect(() => {
    knownInstalledRef.current = new Set(installedIds ?? []);
  }, [installedIds]);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      watchEpochRef.current += 1;
    };
  }, []);

  const runWatchCheck = async (forceReload: boolean) => {
    if (!allowed || !isLocalTarget || inFlightRef.current) return;
    const epoch = watchEpochRef.current;
    inFlightRef.current = true;
    try {
      const next = await pluginAPI.inspect(effectiveDir);
      if (!aliveRef.current || epoch !== watchEpochRef.current) return;
      const previousDigest = lastDigestRef.current;
      if (!forceReload && previousDigest === null) {
        lastDigestRef.current = next.digest;
        setWatchError('');
        return;
      }
      if (forceReload || previousDigest !== next.digest) {
        setReloading(true);
        if (knownInstalledRef.current.has(next.manifest.id)) {
          try {
            await pluginAPI.replace(effectiveDir, next.digest, true);
          } catch (replaceErr) {
            if (!isNotFoundPluginError(replaceErr)) throw replaceErr;
            await pluginAPI.install(effectiveDir, next.digest, true);
          }
        } else {
          await pluginAPI.install(effectiveDir, next.digest, true);
        }
        if (!aliveRef.current || epoch !== watchEpochRef.current) return;
        knownInstalledRef.current.add(next.manifest.id);
        lastDigestRef.current = next.digest;
        setReloadCount((count) => count + 1);
        setLastReloadAt(formatReloadClock(new Date()));
        setWatchError('');
        notifyPluginLifecycle();
        onInstalled();
      }
    } catch (cause) {
      if (aliveRef.current && epoch === watchEpochRef.current) {
        setWatchError(pluginErrorText(cause));
      }
    } finally {
      inFlightRef.current = false;
      if (aliveRef.current) setReloading(false);
    }
  };

  const runWatchCheckRef = useRef(runWatchCheck);
  runWatchCheckRef.current = runWatchCheck;

  useEffect(() => {
    if (!watching || !allowed || !isLocalTarget) {
      watchEpochRef.current += 1;
      lastDigestRef.current = null;
      return undefined;
    }
    if (!isDocumentHidden()) void runWatchCheckRef.current(false);
    const timer = globalThis.setInterval(() => {
      if (!isDocumentHidden()) void runWatchCheckRef.current(false);
    }, DEV_WATCH_POLL_MS);
    const unsubscribe = subscribeDocumentVisibility((hidden) => {
      if (!hidden) void runWatchCheckRef.current(false);
    });
    return () => {
      watchEpochRef.current += 1;
      globalThis.clearInterval(timer);
      unsubscribe();
    };
  }, [allowed, effectiveDir, isLocalTarget, watching]);

  const resetBaseline = () => {
    watchEpochRef.current += 1;
    lastDigestRef.current = null;
    setWatchError('');
  };

  return { reloading, reloadCount, lastReloadAt, watchError, runWatchCheck, resetBaseline };
}

interface Props {
  allowed: boolean;
  defaultPath?: string;
  installedIds?: ReadonlySet<string>;
  onInstalled: () => void;
}

export function PluginDevWatchPanel({ allowed, defaultPath = '', installedIds, onInstalled }: Props) {
  const { t } = useI18n();
  const [watchDir, setWatchDir] = useState('');
  const [watching, setWatching] = useState(false);
  const [pickingDir, setPickingDir] = useState(false);
  const effectiveDir = watchDir.trim() || defaultPath.trim();
  const isLocalTarget = Boolean(effectiveDir) && parsePluginInstallSpec(effectiveDir).kind === 'local';
  const ctl = useDevWatchController({
    allowed,
    effectiveDir,
    isLocalTarget,
    watching,
    installedIds,
    onInstalled,
  });

  const handlePickWatchDir = async () => {
    if (!allowed || pickingDir) return;
    setPickingDir(true);
    try {
      const picked = await pickPluginPackageDirectory(effectiveDir);
      if (picked.status === 'selected') {
        ctl.resetBaseline();
        setWatchDir(picked.path);
      }
    } finally {
      setPickingDir(false);
    }
  };

  const statusText = ctl.reloading
    ? t('plugin.dev_watch.status.reloading', { defaultValue: 'Reloading' })
    : watching
      ? t('plugin.dev_watch.status.watching', { defaultValue: 'Watching' })
      : t('plugin.dev_watch.status.idle', { defaultValue: 'Idle' });

  return (
    <div className="plugin-dev-watch" data-testid="plugin-dev-watch">
      <div className="plugin-dev-watch-header">
        <Typography.Text strong>{t('plugin.dev_watch.title', { defaultValue: 'Dev Directory Hot-Reload' })}</Typography.Text>
        <span className="plugin-dev-watch-badge" data-state={ctl.reloading ? 'reloading' : watching ? 'watching' : 'idle'}>
          <span className="plugin-live-status-dot" aria-hidden="true" />
          <span>{statusText}</span>
        </span>
      </div>
      <div className="plugin-dev-watch-input-row">
        <input
          type="text"
          className="plugin-dev-watch-input"
          aria-label={t('plugin.dev_watch.dir_placeholder', { defaultValue: 'Local plugin directory to watch' })}
          placeholder={t('plugin.dev_watch.dir_placeholder', { defaultValue: 'Local plugin directory to watch' })}
          title={watchDir || t('plugin.dev_watch.dir_placeholder', { defaultValue: 'Local plugin directory to watch' })}
          value={watchDir}
          disabled={!allowed}
          onChange={(event) => { ctl.resetBaseline(); setWatchDir(event.target.value); }}
        />
        <Button size="small" loading={pickingDir} disabled={!allowed} onClick={() => void handlePickWatchDir()}>
          {t('plugin.dev_watch.pick_dir', { defaultValue: 'Browse' })}
        </Button>
      </div>
      <div className="plugin-dev-watch-actions">
        <Button
          size="small"
          type={watching ? 'default' : 'primary'}
          disabled={!allowed || !isLocalTarget}
          onClick={() => { ctl.resetBaseline(); setWatching((current) => !current); }}
        >
          {watching ? t('plugin.dev_watch.stop', { defaultValue: 'Stop Watch' }) : t('plugin.dev_watch.start', { defaultValue: 'Start Watch' })}
        </Button>
        <Button size="small" loading={ctl.reloading} disabled={!allowed || !isLocalTarget || ctl.reloading} onClick={() => void ctl.runWatchCheck(true)}>
          {t('plugin.dev_watch.reload_now', { defaultValue: 'Reload Now' })}
        </Button>
      </div>
      {(watching || ctl.reloadCount > 0 || Boolean(ctl.lastReloadAt)) && (
        <div className="plugin-dev-watch-metrics" data-testid="plugin-dev-watch-metrics">
          <span>{t('plugin.dev_watch.reload_count', { count: ctl.reloadCount, defaultValue: 'Hot-reloaded {{count}} times' })}</span>
          <span>{t('plugin.dev_watch.last_reload', { time: ctl.lastReloadAt || '--', defaultValue: 'Last reload: {{time}}' })}</span>
        </div>
      )}
      {ctl.watchError && <Alert showIcon type="error" message={ctl.watchError} />}
    </div>
  );
}
