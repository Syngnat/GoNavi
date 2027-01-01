import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Input, Select, Switch } from 'antd';

import { t as catalogTranslate } from '../../i18n/catalog';
import { useOptionalI18n } from '../../i18n/provider';
import type { I18nParams } from '../../i18n/types';
import type { AIProviderConfig } from '../../types';
import type { OverlayWorkbenchTheme } from '../../utils/overlayWorkbenchTheme';
import { waitForAIService } from './aiSettingsModalConfig';
import {
  normalizeModelRoutingSettings,
  readModelRoutingSettings,
  saveModelRoutingSettings,
  type AIModelRoutingSettings,
} from './aiPhase6Client';
import AISettingsSQLArenaModal from './AISettingsSQLArenaModal';

interface AISettingsModelRoutingPanelProps {
  overlayTheme: OverlayWorkbenchTheme;
  cardBorder?: string;
}

const readConfiguredProviders = async (): Promise<AIProviderConfig[]> => {
  const svc = (await waitForAIService()) as { AIGetProviders?: () => Promise<unknown> } | undefined;
  if (!svc || typeof svc.AIGetProviders !== 'function') return [];
  const raw = await svc.AIGetProviders();
  return Array.isArray(raw) ? (raw as AIProviderConfig[]) : [];
};

const useModelRoutingPanelState = () => {
  const [settings, setSettings] = useState<AIModelRoutingSettings>(() => normalizeModelRoutingSettings({}));
  const [providers, setProviders] = useState<AIProviderConfig[]>([]);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [errorText, setErrorText] = useState('');
  const mountedRef = useRef(true);
  const dirtyRef = useRef(false);

  const patchSettings = useCallback((patch: Partial<AIModelRoutingSettings>) => {
    dirtyRef.current = true;
    setSavedNotice(false);
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;
    void Promise.all([readModelRoutingSettings(), readConfiguredProviders()])
      .then(([loadedRouting, loadedProviders]) => {
        if (!cancelled && mountedRef.current) {
          if (!dirtyRef.current) setSettings(loadedRouting);
          setProviders(loadedProviders);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled && mountedRef.current) {
          setErrorText(err instanceof Error ? err.message : String(err || ''));
        }
      });
    return () => {
      cancelled = true;
      mountedRef.current = false;
    };
  }, []);

  const handleSave = useCallback(async () => {
    setSaving(true);
    setErrorText('');
    setSavedNotice(false);
    try {
      const updated = await saveModelRoutingSettings(settings);
      if (mountedRef.current) {
        dirtyRef.current = false;
        setSettings(updated);
        setSavedNotice(true);
      }
    } catch (err: unknown) {
      if (mountedRef.current) {
        setErrorText(err instanceof Error ? err.message : String(err || ''));
      }
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  }, [settings]);

  return { settings, patchSettings, providers, saving, savedNotice, errorText, handleSave };
};

export const AISettingsModelRoutingPanel: React.FC<AISettingsModelRoutingPanelProps> = ({
  overlayTheme,
  cardBorder = 'rgba(128,128,128,0.2)',
}) => {
  const i18n = useOptionalI18n();
  const copy = useCallback(
    (key: string, params?: I18nParams) =>
      (i18n?.t ?? ((catalogKey, catalogParams) => catalogTranslate('en-US', catalogKey, catalogParams)))(key, params),
    [i18n?.t],
  );
  const [arenaOpen, setArenaOpen] = useState(false);
  const { settings, patchSettings, providers, saving, savedNotice, errorText, handleSave } = useModelRoutingPanelState();

  const providerOptions = [
    { value: '', label: copy('ai_settings.model_routing.follow_default') },
    ...providers.map((p) => ({ value: p.id, label: `${p.name || p.id}${p.model ? ` (${p.model})` : ''}` })),
  ];

  const switchItems: Array<{ checked: boolean; labelKey: string; onToggle: (val: boolean) => void }> = [
    { checked: settings.enabled, labelKey: 'ai_settings.model_routing.enabled', onToggle: (enabled) => patchSettings({ enabled }) },
    { checked: settings.autoRouteOneShot, labelKey: 'ai_settings.model_routing.auto_oneshot', onToggle: (autoRouteOneShot) => patchSettings({ autoRouteOneShot }) },
    { checked: settings.autoRouteChat, labelKey: 'ai_settings.model_routing.auto_chat', onToggle: (autoRouteChat) => patchSettings({ autoRouteChat }) },
  ];

  return (
    <div
      data-testid="ai-model-routing-panel"
      style={{ borderTop: `1px solid ${cardBorder}`, paddingTop: 20, display: 'flex', flexDirection: 'column', gap: 12 }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 13, fontWeight: 600, color: overlayTheme.titleText }}>
            {copy('ai_settings.model_routing.title')}
          </h3>
          <div style={{ fontSize: 12, color: overlayTheme.mutedText, marginTop: 2 }}>
            {copy('ai_settings.model_routing.description')}
          </div>
        </div>
        <Button size="small" onClick={() => setArenaOpen(true)}>{copy('ai_settings.arena.launch_button')}</Button>
      </div>

      {errorText && <Alert type="error" showIcon message={errorText} />}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        {switchItems.map((item) => (
          <div key={item.labelKey} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Switch size="small" checked={item.checked} onChange={item.onToggle} />
            <span style={{ fontSize: 12, color: overlayTheme.titleText }}>{copy(item.labelKey)}</span>
          </div>
        ))}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <Select value={settings.fastProviderId || ''} options={providerOptions} onChange={(fastProviderId) => patchSettings({ fastProviderId })} />
        <Input value={settings.fastModel || ''} placeholder={copy('ai_settings.model_routing.fast_model_placeholder')} onChange={(e) => patchSettings({ fastModel: e.target.value })} />
        <Select value={settings.reasoningProviderId || ''} options={providerOptions} onChange={(reasoningProviderId) => patchSettings({ reasoningProviderId })} />
        <Input value={settings.reasoningModel || ''} placeholder={copy('ai_settings.model_routing.reasoning_model_placeholder')} onChange={(e) => patchSettings({ reasoningModel: e.target.value })} />
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <Button type="primary" size="small" loading={saving} onClick={() => { void handleSave(); }}>
          {copy('ai_settings.model_routing.save')}
        </Button>
        {savedNotice && <span style={{ fontSize: 12, color: '#16a34a' }}>{copy('ai_settings.model_routing.saved')}</span>}
      </div>

      <AISettingsSQLArenaModal
        open={arenaOpen}
        providers={providers}
        overlayTheme={overlayTheme}
        cardBorder={cardBorder}
        copy={copy}
        onClose={() => setArenaOpen(false)}
      />
    </div>
  );
};

export default AISettingsModelRoutingPanel;
