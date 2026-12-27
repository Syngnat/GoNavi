import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, InputNumber, Select, Switch } from 'antd';

import { t as catalogTranslate } from '../../i18n/catalog';
import { useOptionalI18n } from '../../i18n/provider';
import type { I18nParams } from '../../i18n/types';
import { useStore } from '../../store';
import type { OverlayWorkbenchTheme } from '../../utils/overlayWorkbenchTheme';
import {
  normalizeHealthPatrolSettings,
  readHealthPatrolReports,
  readHealthPatrolSettings,
  runDatabaseHealthPatrol,
  saveHealthPatrolSettings,
  type AIHealthPatrolReport,
  type AIHealthPatrolSettings,
} from './aiPhase6Client';

interface AISettingsHealthPatrolPanelProps {
  overlayTheme: OverlayWorkbenchTheme;
  cardBorder: string;
}

const resolvePatrolStatusColor = (status: string): string => {
  switch (status.toLowerCase()) {
    case 'critical':
      return '#dc2626';
    case 'warning':
      return '#d97706';
    case 'healthy':
      return '#16a34a';
    default:
      return '#64748b';
  }
};

const useHealthPatrolPanelState = () => {
  const [settings, setSettings] = useState<AIHealthPatrolSettings>(() => normalizeHealthPatrolSettings({}));
  const [reports, setReports] = useState<AIHealthPatrolReport[]>([]);
  const [saving, setSaving] = useState(false);
  const [runningPatrol, setRunningPatrol] = useState(false);
  const [errorText, setErrorText] = useState('');
  const mountedRef = useRef(true);
  const dirtyRef = useRef(false);

  const patchSettings = useCallback((patch: Partial<AIHealthPatrolSettings>) => {
    dirtyRef.current = true;
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;
    void Promise.all([readHealthPatrolSettings(), readHealthPatrolReports('')])
      .then(([loadedCfg, loadedReports]) => {
        if (!cancelled && mountedRef.current) {
          if (!dirtyRef.current) setSettings(loadedCfg);
          setReports(loadedReports);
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
    try {
      const updated = await saveHealthPatrolSettings(settings);
      if (mountedRef.current) {
        dirtyRef.current = false;
        setSettings(updated);
      }
    } catch (err: unknown) {
      if (mountedRef.current) setErrorText(err instanceof Error ? err.message : String(err || ''));
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  }, [settings]);

  const handleRunNow = useCallback(async () => {
    setRunningPatrol(true);
    setErrorText('');
    try {
      await runDatabaseHealthPatrol('');
      const latest = await readHealthPatrolReports('');
      if (mountedRef.current) setReports(latest);
    } catch (err: unknown) {
      if (mountedRef.current) setErrorText(err instanceof Error ? err.message : String(err || ''));
    } finally {
      if (mountedRef.current) setRunningPatrol(false);
    }
  }, []);

  return { settings, patchSettings, reports, saving, runningPatrol, errorText, handleSave, handleRunNow };
};

export const AISettingsHealthPatrolPanel: React.FC<AISettingsHealthPatrolPanelProps> = ({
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
  const patrol = useHealthPatrolPanelState();

  return (
    <div
      data-testid="ai-health-patrol-panel"
      style={{ borderTop: `1px solid ${cardBorder}`, marginTop: 20, paddingTop: 18, display: 'flex', flexDirection: 'column', gap: 12 }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontSize: 'var(--gn-font-size-sm, 12px)', fontWeight: 600, color: overlayTheme.titleText }}>
            {copy('ai_settings.health_patrol.title')}
          </div>
          <div style={{ fontSize: 'var(--gn-font-size-xs, 11px)', color: overlayTheme.mutedText, marginTop: 2 }}>
            {copy('ai_settings.health_patrol.description')}
          </div>
        </div>
        <Button size="small" loading={patrol.runningPatrol} onClick={() => { void patrol.handleRunNow(); }}>
          {copy('ai_settings.health_patrol.run_now')}
        </Button>
      </div>

      {patrol.errorText && <Alert type="error" showIcon message={patrol.errorText} />}

      <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Switch size="small" checked={patrol.settings.enabled} onChange={(enabled) => patrol.patchSettings({ enabled })} />
          <span style={{ fontSize: 12, color: overlayTheme.titleText }}>{copy('ai_settings.health_patrol.enabled')}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ fontSize: 12, color: overlayTheme.mutedText }}>{copy('ai_settings.health_patrol.interval_minutes')}</span>
          <InputNumber
            min={15}
            max={1440}
            value={patrol.settings.intervalMinutes}
            onChange={(val) => {
              if (typeof val === 'number' && Number.isFinite(val)) patrol.patchSettings({ intervalMinutes: Math.round(val) });
            }}
          />
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ fontSize: 12, color: overlayTheme.mutedText }}>{copy('ai_settings.health_patrol.slow_threshold_ms')}</span>
          <InputNumber
            min={200}
            max={120000}
            value={patrol.settings.slowSessionThresholdMs}
            onChange={(val) => {
              if (typeof val === 'number' && Number.isFinite(val)) patrol.patchSettings({ slowSessionThresholdMs: Math.round(val) });
            }}
          />
        </div>
      </div>

      {connections.length > 0 && (
        <Select
          mode="multiple"
          value={patrol.settings.connectionIds}
          onChange={(connectionIds: string[]) => patrol.patchSettings({ connectionIds })}
          options={connections.map((c) => ({ value: c.id, label: c.name }))}
          placeholder={copy('ai_settings.health_patrol.connections_placeholder')}
        />
      )}

      <div>
        <Button type="primary" size="small" loading={patrol.saving} onClick={() => { void patrol.handleSave(); }}>
          {copy('ai_settings.health_patrol.save')}
        </Button>
      </div>

      {patrol.reports.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
          {patrol.reports.slice(0, 5).map((rep) => (
            <div
              key={rep.id}
              style={{ padding: '8px 10px', borderRadius: 6, border: `1px solid ${cardBorder}`, fontSize: 12, fontVariantNumeric: 'tabular-nums' }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <strong>{rep.connectionName || rep.connectionId}</strong>
                <span style={{ fontWeight: 700, color: resolvePatrolStatusColor(rep.status) }}>{rep.status.toUpperCase()}</span>
              </div>
              <div style={{ color: overlayTheme.mutedText, marginTop: 2 }}>{rep.summary}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default AISettingsHealthPatrolPanel;
