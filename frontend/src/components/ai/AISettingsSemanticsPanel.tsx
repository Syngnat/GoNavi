import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Alert, Button, Input, Select } from 'antd';

import { t as catalogTranslate } from '../../i18n/catalog';
import { useOptionalI18n } from '../../i18n/provider';
import type { I18nParams } from '../../i18n/types';
import { useStore } from '../../store';
import type { SavedConnection } from '../../types';
import type { OverlayWorkbenchTheme } from '../../utils/overlayWorkbenchTheme';
import {
  distillConnectionSemantics,
  exportConnectionSemanticsYAML,
  importConnectionSemanticsYAML,
  readConnectionSemantics,
  saveConnectionSemantics,
  scanCodebaseSemantics,
  type AIQuerySample,
  type AISemanticCatalog,
} from './aiPhase5Client';

interface AISettingsSemanticsPanelProps {
  overlayTheme: OverlayWorkbenchTheme;
  cardBorder: string;
}

const renderSemanticsFields = ({
  connections,
  selectedConnId,
  onSelectConnection,
  catalog,
  setCatalog,
  yamlDraft,
  setYamlDraft,
  busyAction,
  onSave,
  onDistill,
  onScan,
  onApplyYaml,
  ids,
  overlayTheme,
  copy,
}: {
  connections: SavedConnection[];
  selectedConnId: string;
  onSelectConnection: (id: string) => void;
  catalog: AISemanticCatalog;
  setCatalog: (next: AISemanticCatalog) => void;
  yamlDraft: string;
  setYamlDraft: (val: string) => void;
  busyAction: '' | 'save' | 'distill' | 'scan' | 'yaml';
  onSave: () => void;
  onDistill: () => void;
  onScan: () => void;
  onApplyYaml: () => void;
  ids: { conn: string; domain: string; deprecated: string; codebase: string; yaml: string };
  overlayTheme: OverlayWorkbenchTheme;
  copy: (key: string, params?: I18nParams) => string;
}) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
    <div>
      <label htmlFor={ids.conn} style={{ display: 'block', fontSize: 'var(--gn-font-size-sm, 12px)', color: overlayTheme.titleText, marginBottom: 4 }}>
        {copy('ai_settings.semantics.connection_label')}
      </label>
      <Select
        id={ids.conn}
        value={selectedConnId}
        onChange={onSelectConnection}
        style={{ width: '100%', maxWidth: 340 }}
        options={connections.map((conn) => ({ label: conn.name, value: conn.id }))}
      />
    </div>
    <div>
      <label htmlFor={ids.domain} style={{ display: 'block', fontSize: 'var(--gn-font-size-sm, 12px)', color: overlayTheme.titleText, marginBottom: 4 }}>
        {copy('ai_settings.semantics.domain.label')}
      </label>
      <Input
        id={ids.domain}
        value={catalog.businessDomain || ''}
        placeholder={copy('ai_settings.semantics.domain.placeholder')}
        onChange={(e) => setCatalog({ ...catalog, businessDomain: e.target.value })}
      />
    </div>
    <div>
      <label htmlFor={ids.deprecated} style={{ display: 'block', fontSize: 'var(--gn-font-size-sm, 12px)', color: overlayTheme.titleText, marginBottom: 4 }}>
        {copy('ai_settings.semantics.deprecated.label')}
      </label>
      <Input
        id={ids.deprecated}
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        value={(catalog.deprecatedTables || []).join(', ')}
        placeholder={copy('ai_settings.semantics.deprecated.placeholder')}
        onChange={(e) =>
          setCatalog({
            ...catalog,
            deprecatedTables: e.target.value.split(/[,\n]/).map((s) => s.trim()).filter(Boolean),
          })
        }
      />
    </div>
    <div>
      <label htmlFor={ids.codebase} style={{ display: 'block', fontSize: 'var(--gn-font-size-sm, 12px)', color: overlayTheme.titleText, marginBottom: 4 }}>
        {copy('ai_settings.semantics.codebase.label')}
      </label>
      <div style={{ display: 'flex', gap: 8 }}>
        <Input
          id={ids.codebase}
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          value={catalog.codebasePath || ''}
          placeholder={copy('ai_settings.semantics.codebase.placeholder')}
          onChange={(e) => setCatalog({ ...catalog, codebasePath: e.target.value })}
        />
        <Button loading={busyAction === 'scan'} disabled={!String(catalog.codebasePath || '').trim() || busyAction !== ''} onClick={onScan}>
          {copy('ai_settings.semantics.scan_button')}
        </Button>
      </div>
    </div>
    <div style={{ fontSize: 'var(--gn-font-size-xs, 11px)', color: overlayTheme.mutedText }}>
      {copy('ai_settings.semantics.stats_summary', {
        metrics: catalog.metrics?.length ?? 0,
        joins: catalog.implicitJoins?.length ?? 0,
        golden: catalog.goldenQueries?.length ?? 0,
        entities: catalog.codeEntities?.length ?? 0,
      })}
    </div>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
      <Button type="primary" loading={busyAction === 'save'} disabled={busyAction !== ''} onClick={onSave}>
        {copy('ai_settings.semantics.save_button')}
      </Button>
      <Button loading={busyAction === 'distill'} disabled={busyAction !== ''} onClick={onDistill}>
        {copy('ai_settings.semantics.distill_button')}
      </Button>
    </div>
    <details style={{ marginTop: 4 }}>
      <summary style={{ cursor: 'pointer', fontSize: 'var(--gn-font-size-sm, 12px)', color: overlayTheme.titleText, userSelect: 'none' }}>
        {copy('ai_settings.semantics.yaml_summary')}
      </summary>
      <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <label htmlFor={ids.yaml} style={{ fontSize: 'var(--gn-font-size-xs, 11px)', color: overlayTheme.mutedText }}>
          {copy('ai_settings.semantics.yaml_hint')}
        </label>
        <Input.TextArea
          id={ids.yaml}
          rows={7}
          value={yamlDraft}
          onChange={(e) => setYamlDraft(e.target.value)}
          style={{ fontFamily: 'var(--gn-font-mono, monospace)', fontSize: 12 }}
        />
        <div>
          <Button size="small" loading={busyAction === 'yaml'} disabled={busyAction !== ''} onClick={onApplyYaml}>
            {copy('ai_settings.semantics.yaml_apply')}
          </Button>
        </div>
      </div>
    </details>
  </div>
);

const AISettingsSemanticsPanel: React.FC<AISettingsSemanticsPanelProps> = ({ overlayTheme, cardBorder }) => {
  const i18n = useOptionalI18n();
  const copy = useCallback(
    (key: string, params?: I18nParams) =>
      (i18n?.t ?? ((catalogKey, catalogParams) => catalogTranslate('en-US', catalogKey, catalogParams)))(key, params),
    [i18n?.t],
  );
  const rawConnections = useStore((state) => state?.connections);
  const connections = useMemo(() => (Array.isArray(rawConnections) ? rawConnections : []), [rawConnections]);
  const ids = { conn: useId(), domain: useId(), deprecated: useId(), codebase: useId(), yaml: useId() };

  const [selectedConnId, setSelectedConnId] = useState<string>(() => connections[0]?.id || '');
  const [supported, setSupported] = useState(false);
  const [catalog, setCatalog] = useState<AISemanticCatalog>({});
  const [yamlDraft, setYamlDraft] = useState('');
  const [busyAction, setBusyAction] = useState<'' | 'save' | 'distill' | 'scan' | 'yaml'>('');
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const mountedRef = useRef(true);
  const latestConnIdRef = useRef(selectedConnId);
  latestConnIdRef.current = selectedConnId;
  const requestSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  useEffect(() => {
    if (!selectedConnId && connections.length > 0) setSelectedConnId(connections[0].id);
  }, [connections, selectedConnId]);

  const isCurrentRequest = (seq: number, connId: string) =>
    mountedRef.current && seq === requestSeqRef.current && latestConnIdRef.current === connId;

  useEffect(() => {
    const connId = selectedConnId;
    if (!connId) {
      const hasApi = typeof window !== 'undefined' &&
        typeof (window as unknown as { go?: { aiservice?: { Service?: { AIGetConnectionSemantics?: unknown } } } })
          .go?.aiservice?.Service?.AIGetConnectionSemantics === 'function';
      setSupported(hasApi);
      return undefined;
    }
    const seq = ++requestSeqRef.current;
    setCatalog({});
    setYamlDraft('');
    setErrorMessage('');
    setStatusMessage('');
    void (async () => {
      try {
        const loaded = await readConnectionSemantics(connId);
        if (!isCurrentRequest(seq, connId)) return;
        if (!loaded) { setSupported(false); return; }
        setSupported(true);
        setCatalog(loaded);
        const yaml = await exportConnectionSemanticsYAML(connId);
        if (isCurrentRequest(seq, connId)) setYamlDraft(yaml);
      } catch (err: unknown) {
        if (isCurrentRequest(seq, connId)) setErrorMessage(err instanceof Error ? err.message : String(err || ''));
      }
    })();
    return () => { requestSeqRef.current += 1; };
  }, [selectedConnId]);

  if (!supported || connections.length === 0) return null;

  const runConnAction = async (
    kind: 'save' | 'distill' | 'scan' | 'yaml',
    action: (connId: string) => Promise<{ next: AISemanticCatalog; notice: string }>,
  ) => {
    const connId = selectedConnId;
    if (!connId) return;
    const seq = ++requestSeqRef.current;
    setBusyAction(kind);
    setErrorMessage('');
    setStatusMessage('');
    try {
      const { next, notice } = await action(connId);
      if (!isCurrentRequest(seq, connId)) return;
      setCatalog(next);
      const yaml = await exportConnectionSemanticsYAML(connId);
      if (isCurrentRequest(seq, connId)) {
        setYamlDraft(yaml);
        setStatusMessage(notice);
      }
    } catch (err: unknown) {
      if (isCurrentRequest(seq, connId)) setErrorMessage(err instanceof Error ? err.message : String(err || ''));
    } finally {
      if (mountedRef.current && latestConnIdRef.current === connId) setBusyAction('');
    }
  };

  return (
    <div data-testid="ai-semantics-panel" style={{ borderTop: `1px solid ${cardBorder}`, marginTop: 24, paddingTop: 18 }}>
      <h3 style={{ fontSize: 'var(--gn-font-size, 14px)', lineHeight: '20px', fontWeight: 600, color: overlayTheme.titleText, margin: '0 0 2px' }}>
        {copy('ai_settings.semantics.title')}
      </h3>
      <div style={{ fontSize: 'var(--gn-font-size-sm, 12px)', lineHeight: '18px', color: overlayTheme.mutedText, marginBottom: 12 }}>
        {copy('ai_settings.semantics.description')}
      </div>
      {errorMessage && <Alert type="error" showIcon message={errorMessage} style={{ marginBottom: 12 }} />}
      {statusMessage && <Alert type="success" showIcon message={statusMessage} style={{ marginBottom: 12 }} />}
      {renderSemanticsFields({
        connections,
        selectedConnId,
        onSelectConnection: (id) => setSelectedConnId(id),
        catalog,
        setCatalog,
        yamlDraft,
        setYamlDraft,
        busyAction,
        ids,
        overlayTheme,
        copy,
        onSave: () => {
          void runConnAction('save', async (connId) => ({
            next: await saveConnectionSemantics(connId, catalog),
            notice: copy('ai_settings.semantics.saved'),
          }));
        },
        onDistill: () => {
          void runConnAction('distill', async (connId) => {
            const savedQueries = useStore.getState()?.savedQueries || [];
            const samples: AIQuerySample[] = savedQueries
              .filter((item) => !item.connectionId || item.connectionId === connId)
              .map((item) => ({ title: item.name, sql: item.sql, source: 'saved_query' }))
              .filter((item) => item.sql && item.sql.trim().length > 0);
            const res = await distillConnectionSemantics(connId, samples);
            return {
              next: res.catalog,
              notice: copy('ai_settings.semantics.distill_done', { golden: res.addedGoldenQueries, joins: res.addedImplicitJoins }),
            };
          });
        },
        onScan: () => {
          const path = String(catalog.codebasePath || '').trim();
          if (!path) return;
          void runConnAction('scan', async (connId) => {
            const saved = await scanCodebaseSemantics(connId, path);
            return { next: saved, notice: copy('ai_settings.semantics.scan_done', { count: saved.codeEntities?.length ?? 0 }) };
          });
        },
        onApplyYaml: () => {
          void runConnAction('yaml', async (connId) => ({
            next: await importConnectionSemanticsYAML(connId, yamlDraft),
            notice: copy('ai_settings.semantics.saved'),
          }));
        },
      })}
    </div>
  );
};

export default AISettingsSemanticsPanel;
