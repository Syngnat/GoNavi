import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Alert, Button, Select, Switch } from 'antd';

import { t as catalogTranslate } from '../../i18n/catalog';
import { useOptionalI18n } from '../../i18n/provider';
import type { I18nParams } from '../../i18n/types';
import { useStore } from '../../store';
import type { SavedConnection } from '../../types';
import type { OverlayWorkbenchTheme } from '../../utils/overlayWorkbenchTheme';
import {
  readAIFenceSettings,
  saveAIFenceSettings,
  type AIAIFenceSettings,
  type AIConnectionFenceMode,
  type AIConnectionFenceRule,
} from './aiPhase5Client';

interface AISettingsPrivacyFencePanelProps {
  overlayTheme: OverlayWorkbenchTheme;
  cardBorder: string;
}

const renderConnectionFenceEditor = ({
  connections,
  selectedConnId,
  setSelectedConnId,
  currentRule,
  updateCurrentRule,
  activeRulesCount,
  connSelectId,
  modeSelectId,
  modeOptions,
  overlayTheme,
  cardBorder,
  copy,
}: {
  connections: SavedConnection[];
  selectedConnId: string;
  setSelectedConnId: (id: string) => void;
  currentRule: AIConnectionFenceRule;
  updateCurrentRule: (patch: Partial<AIConnectionFenceRule>) => void;
  activeRulesCount: number;
  connSelectId: string;
  modeSelectId: string;
  modeOptions: { label: string; value: AIConnectionFenceMode }[];
  overlayTheme: OverlayWorkbenchTheme;
  cardBorder: string;
  copy: (key: string, params?: I18nParams) => string;
}) => (
  <div
    style={{
      display: 'flex',
      flexDirection: 'column',
      gap: 10,
      padding: '12px 14px',
      borderRadius: 8,
      border: `1px solid ${cardBorder}`,
    }}
  >
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
      <div style={{ flex: '1 1 200px', minWidth: 180 }}>
        <label
          htmlFor={connSelectId}
          style={{ display: 'block', fontSize: 'var(--gn-font-size-xs, 11px)', color: overlayTheme.mutedText, marginBottom: 4 }}
        >
          {copy('ai_settings.privacy_fence.connection_label')}
        </label>
        <Select
          id={connSelectId}
          value={selectedConnId}
          onChange={(val) => setSelectedConnId(val)}
          style={{ width: '100%' }}
          options={connections.map((conn) => ({
            label: conn.environmentType ? `${conn.name} (${conn.environmentType})` : conn.name,
            value: conn.id,
          }))}
        />
      </div>
      <div style={{ flex: '1 1 220px', minWidth: 180 }}>
        <label
          htmlFor={modeSelectId}
          style={{ display: 'block', fontSize: 'var(--gn-font-size-xs, 11px)', color: overlayTheme.mutedText, marginBottom: 4 }}
        >
          {copy('ai_settings.privacy_fence.mode_label')}
        </label>
        <Select
          id={modeSelectId}
          value={currentRule.mode}
          onChange={(mode) => updateCurrentRule({ mode })}
          style={{ width: '100%' }}
          options={modeOptions}
        />
      </div>
    </div>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, marginTop: 2 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <Switch
          size="small"
          checked={currentRule.blockExternalMcp === true}
          onChange={(blockExternalMcp) => updateCurrentRule({ blockExternalMcp })}
        />
        <span style={{ fontSize: 'var(--gn-font-size-sm, 12px)', color: overlayTheme.titleText }}>
          {copy('ai_settings.privacy_fence.block_external_mcp')}
        </span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <Switch
          size="small"
          checked={currentRule.forceValueMasking === true}
          onChange={(forceValueMasking) => updateCurrentRule({ forceValueMasking })}
        />
        <span style={{ fontSize: 'var(--gn-font-size-sm, 12px)', color: overlayTheme.titleText }}>
          {copy('ai_settings.privacy_fence.force_value_masking')}
        </span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <Switch
          size="small"
          checked={currentRule.forceReadOnly === true}
          onChange={(forceReadOnly) => updateCurrentRule({ forceReadOnly })}
        />
        <span style={{ fontSize: 'var(--gn-font-size-sm, 12px)', color: overlayTheme.titleText }}>
          {copy('ai_settings.privacy_fence.force_read_only')}
        </span>
      </div>
    </div>
    {activeRulesCount > 0 && (
      <div style={{ fontSize: 'var(--gn-font-size-xs, 11px)', color: overlayTheme.mutedText }}>
        {copy('ai_settings.privacy_fence.active_rules_count', { count: activeRulesCount })}
      </div>
    )}
  </div>
);

const AISettingsPrivacyFencePanel: React.FC<AISettingsPrivacyFencePanelProps> = ({
  overlayTheme,
  cardBorder,
}) => {
  const i18n = useOptionalI18n();
  const copy = useCallback(
    (key: string, params?: I18nParams) =>
      (i18n?.t ?? ((catalogKey, catalogParams) => catalogTranslate('en-US', catalogKey, catalogParams)))(key, params),
    [i18n?.t],
  );
  const rawConnections = useStore((state) => state?.connections);
  const connections = useMemo(() => (Array.isArray(rawConnections) ? rawConnections : []), [rawConnections]);
  const connSelectId = useId();
  const modeSelectId = useId();

  const [settings, setSettings] = useState<AIAIFenceSettings | null>(null);
  const [selectedConnId, setSelectedConnId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorText, setErrorText] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;
    void readAIFenceSettings()
      .then((loaded) => {
        if (!cancelled && mountedRef.current) setSettings(loaded);
      })
      .catch((err: unknown) => {
        if (!cancelled && mountedRef.current) setErrorText(err instanceof Error ? err.message : String(err || ''));
      })
      .finally(() => {
        if (!cancelled && mountedRef.current) setLoading(false);
      });
    return () => {
      cancelled = true;
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!selectedConnId && connections.length > 0) setSelectedConnId(connections[0].id);
  }, [connections, selectedConnId]);

  const currentRule = useMemo<AIConnectionFenceRule>(
    () =>
      settings?.rules.find((rule) => rule.connectionId === selectedConnId) ?? {
        connectionId: selectedConnId,
        mode: '',
        blockExternalMcp: false,
        forceValueMasking: false,
        forceReadOnly: false,
      },
    [selectedConnId, settings?.rules],
  );

  if (!loading && !settings && !errorText) return null;

  const updateCurrentRule = (patch: Partial<AIConnectionFenceRule>) => {
    if (!settings || !selectedConnId) return;
    setSavedNotice(false);
    const nextRule: AIConnectionFenceRule = { ...currentRule, ...patch, connectionId: selectedConnId };
    const isDefault =
      !nextRule.mode &&
      nextRule.blockExternalMcp !== true &&
      nextRule.forceValueMasking !== true &&
      nextRule.forceReadOnly !== true;
    const others = settings.rules.filter((rule) => rule.connectionId !== selectedConnId);
    setSettings({ ...settings, rules: isDefault ? others : [...others, nextRule] });
  };

  const handleSave = async () => {
    if (!settings) return;
    setSaving(true);
    setErrorText('');
    setSavedNotice(false);
    try {
      await saveAIFenceSettings(settings);
      if (mountedRef.current) setSavedNotice(true);
    } catch (err: unknown) {
      if (mountedRef.current) setErrorText(err instanceof Error ? err.message : copy('ai_settings.privacy_fence.save_failed'));
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const modeOptions: { label: string; value: AIConnectionFenceMode }[] = [
    { label: copy('ai_settings.privacy_fence.mode.inherit'), value: '' },
    { label: copy('ai_settings.privacy_fence.mode.schema_only'), value: 'schema_only' },
    { label: copy('ai_settings.privacy_fence.mode.local_only'), value: 'local_only' },
    { label: copy('ai_settings.privacy_fence.mode.disabled'), value: 'disabled' },
  ];

  return (
    <div data-testid="ai-privacy-fence-panel" style={{ borderTop: `1px solid ${cardBorder}`, marginTop: 20, paddingTop: 18 }}>
      <div style={{ fontSize: 'var(--gn-font-size-sm, 12px)', fontWeight: 600, color: overlayTheme.titleText }}>
        {copy('ai_settings.privacy_fence.title')}
      </div>
      <div style={{ fontSize: 'var(--gn-font-size-xs, 11px)', lineHeight: '17px', color: overlayTheme.mutedText, marginTop: 4, marginBottom: 12 }}>
        {copy('ai_settings.privacy_fence.description')}
      </div>
      {errorText && <Alert type="error" showIcon message={errorText} style={{ marginBottom: 12 }} />}
      {savedNotice && <Alert type="success" showIcon message={copy('ai_settings.privacy_fence.saved')} style={{ marginBottom: 12 }} />}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <Switch
          checked={settings?.productionAutoFence === true}
          disabled={loading || saving || !settings}
          onChange={(productionAutoFence) => {
            if (!settings) return;
            setSavedNotice(false);
            setSettings({ ...settings, productionAutoFence });
          }}
        />
        <span style={{ fontSize: 'var(--gn-font-size-sm, 12px)', color: overlayTheme.titleText }}>
          {copy('ai_settings.privacy_fence.prod_auto.label')}
        </span>
      </div>
      <div style={{ fontSize: 'var(--gn-font-size-xs, 11px)', lineHeight: '17px', color: overlayTheme.mutedText, marginBottom: 14 }}>
        {copy('ai_settings.privacy_fence.prod_auto.desc')}
      </div>
      {connections.length > 0 && settings && renderConnectionFenceEditor({
        connections, selectedConnId, setSelectedConnId, currentRule, updateCurrentRule,
        activeRulesCount: settings.rules.length, connSelectId, modeSelectId, modeOptions, overlayTheme, cardBorder, copy,
      })}
      <Button type="primary" loading={saving} disabled={loading || !settings} onClick={() => { void handleSave(); }} style={{ marginTop: 14 }}>
        {copy('ai_settings.privacy_fence.save')}
      </Button>
    </div>
  );
};

export default AISettingsPrivacyFencePanel;
