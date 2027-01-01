import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Drawer, Tag, Typography } from 'antd';
import { useI18n } from '../../i18n/provider';
import type { PluginStatus } from '../../plugins/types';
import type { PluginManagerState } from '../../plugins/usePluginManager';
import { usePluginInvocation } from '../../plugins/usePluginInvocation';
import { PluginLifecycleControls } from './PluginLifecycleControls';
import { PluginLogo } from './PluginLogo';
import { copyDiagnosticText, PluginInspectorPane } from './PluginInspectorPane';

interface Props {
  plugin: PluginStatus;
  manager: PluginManagerState;
  expanded: boolean;
  onToggle: () => void;
  update?: { version: string; sourceLabel: string };
  onUpdate?: () => void;
  updateDisabled?: boolean;
  // Market logo candidates used when the installed package has no embedded icon.
  logoSources?: string[];
}

export function PluginCard({
  plugin,
  manager,
  expanded,
  onToggle,
  update,
  onUpdate,
  updateDisabled = false,
  logoSources,
}: Props) {
  const { t } = useI18n();
  const [copiedError, setCopiedError] = useState(false);
  const mountedRef = useRef(true);
  const copySeqRef = useRef(0);
  const copiedTimerRef = useRef<number | null>(null);
  const id = plugin.manifest.id;
  const active = plugin.state === 'running' && plugin.desiredEnabled && !manager.revoked.has(id);
  const webRuntime = manager.runtime.webRuntime === true;
  const windowInvocation = usePluginInvocation(
    id,
    plugin.generation,
    active && manager.runtime.managementAllowed,
  );

  useEffect(() => {
    copySeqRef.current += 1;
    setCopiedError(false);
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  }, [plugin.lastError]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      copySeqRef.current += 1;
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    };
  }, []);

  const handleCopyCardError = async () => {
    if (!plugin.lastError) return;
    const seq = ++copySeqRef.current;
    const ok = await copyDiagnosticText(`[${id}@${plugin.manifest.version}] ${plugin.lastError}`);
    if (!ok || !mountedRef.current || seq !== copySeqRef.current) return;
    if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    setCopiedError(true);
    copiedTimerRef.current = window.setTimeout(() => {
      copiedTimerRef.current = null;
      if (mountedRef.current && seq === copySeqRef.current) setCopiedError(false);
    }, 2000);
  };

  return (
    <article className="plugin-card plugin-installed-card" data-state={plugin.state} data-selected={expanded ? 'true' : undefined}>
      <header className="plugin-card-header">
        <div className="plugin-installed-heading">
          <PluginLogo pluginId={id} name={plugin.manifest.name} version={plugin.manifest.version} installed remoteSources={logoSources} />
          <div className="plugin-installed-heading-text">
            <Typography.Title level={5}>{plugin.manifest.name}</Typography.Title>
            <code className="plugin-identity">{id}</code>
            <div className="plugin-installed-version-row">
              <Tag className="plugin-installed-version">{plugin.manifest.version}</Tag>
              {update && <Tag className="plugin-update-available">{t('plugin.update.available', { version: update.version })}</Tag>}
              {(plugin.generation ?? 0) > 0 && <span className="plugin-generation-chip">#{plugin.generation}</span>}
            </div>
          </div>
        </div>
        <Button type="link" size="small" aria-haspopup="dialog" aria-expanded={expanded} onClick={onToggle}>{t('plugin.market.details')}</Button>
      </header>
      {plugin.manifestDegraded && (
        <Alert showIcon type="warning" message={t('plugin.card.manifest_incompatible')} description={t('plugin.card.manifest_incompatible_hint')} />
      )}
      {plugin.lastError && (
        <div className="plugin-card-error-wrap">
          <Alert showIcon type="error" message={t('plugin.card.last_error')} description={plugin.lastError} />
          <div className="plugin-card-error-actions">
            <button type="button" className="plugin-error-copy-btn" data-testid="plugin-card-copy-error" onClick={() => void handleCopyCardError()}>
              {copiedError ? t('plugin.inspector.error_copied', { defaultValue: 'Copied' }) : t('plugin.inspector.copy_error', { defaultValue: 'Copy Diagnostics' })}
            </button>
          </div>
        </div>
      )}
      <PluginLifecycleControls
        plugin={plugin}
        allowed={manager.runtime.managementAllowed}
        safeMode={manager.runtime.safeMode}
        busy={Boolean(manager.busy[id])}
        onEnabled={(enabled) => void manager.setEnabled(id, enabled)}
        onRemove={() => void manager.remove(id, false)}
        update={update ? { label: t('plugin.update.action_short'), disabled: updateDisabled || !onUpdate, onClick: () => { if (!updateDisabled) onUpdate?.(); } } : undefined}
      />
      {expanded && (
        <Drawer open title={plugin.manifest.name} width="min(760px, 100vw)" onClose={onToggle} rootClassName="plugin-installed-details" destroyOnClose>
          <PluginInspectorPane plugin={plugin} manager={manager} active={active} webRuntime={webRuntime} update={update} onOpenWindow={() => void windowInvocation.openWindow()} />
        </Drawer>
      )}
    </article>
  );
}
