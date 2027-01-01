import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Form, Input, Space } from 'antd';
import {
  BackChevronIcon,
  BoltGlyphIcon,
  PlugGlyphIcon,
  ShieldGlyphIcon,
} from './AIPluginProviderIcons';
import type { AISettingsProvidersSectionProps } from './AISettingsProvidersSection';
import { usePluginProviderCatalog } from '../../plugins/aiProvider/context';
import { clearedPluginProviderSettings, hasForeignPluginProviderSettings } from '../../plugins/aiProvider/configValidation';
import { useOptionalI18n } from '../../i18n/provider';
import { t as translate } from '../../i18n';
import AIPluginProviderAccount from './AIPluginProviderAccount';
import { usePluginProviderAccount } from './usePluginProviderAccount';
import { useAccountBenefits } from './useAccountBenefits';
import AIPluginProviderBenefitsCard from './AIPluginProviderBenefitsCard';
import AIPluginProviderAdvanced from './AIPluginProviderAdvanced';
import AIPluginProviderFields, { pluginAPIFormatLabelKey } from './AIPluginProviderFields';
import { AIPluginProviderSection } from './AIPluginProviderSection';
import AISettingsProviderTestResult from './AISettingsProviderTestResult';
import { PluginLogo } from '../pluginManager/PluginLogo';
import { RollingNumber } from '../common/RollingNumber';
import { usePluginProviderHealth, type PluginProviderLatencyTier } from './usePluginProviderHealth';
import { normalizeProviderModels } from '../../utils/aiProviderManagement';
import AIPluginProviderModelScan from './AIPluginProviderModelScan';
import AIPluginProviderContextPicker from './AIPluginProviderContextPicker';
import { useModelsDevCatalog } from './useModelsDevCatalog';
import { formatContextTier, modelCatalogWindowFor } from '../../utils/modelsDevCatalog';
import { modelsForKey, previewModelList, resolveProviderKeyId } from './pluginProviderKeyScope';
import type { ScannedModelItem } from './aiPluginProviderAccountApi';
import { BrowserOpenURL } from '../../../wailsjs/runtime';

type CopyFn = (key: string, params?: Record<string, string | number>) => string;

interface InspectorRailProps {
  t: CopyFn;
  online: boolean;
  probing: boolean;
  latencyMs: number | null;
  latencyTier: PluginProviderLatencyTier;
  available: boolean;
  modelId: string;
  apiFormat: string;
  contextLabel: string;
  hasBaseUrl: boolean;
  hasSavedKey: boolean;
  supportsTools: boolean;
  testing: boolean;
  loading: boolean;
  canTest: boolean;
  testStatus: AISettingsProvidersSectionProps['testStatus'];
  testResult: AISettingsProvidersSectionProps['testResult'];
  onTest: () => void;
}

function AIPluginProviderInspectorRail({
  t,
  online,
  probing,
  latencyMs,
  latencyTier,
  available,
  modelId,
  apiFormat,
  contextLabel,
  hasBaseUrl,
  hasSavedKey,
  supportsTools,
  testing,
  loading,
  canTest,
  testStatus,
  testResult,
  onTest,
}: InspectorRailProps) {
  return (
    <aside className="gn-plugin-workbench-rail" aria-label={t('ai_settings.provider.editor.diagnostics_title')}>
      <section className="gn-plugin-rail-card">
        <header className="gn-plugin-rail-head">
          <span className="gn-plugin-rail-title">
            <PlugGlyphIcon />
            <span>{t('ai_settings.provider.editor.diagnostics_title')}</span>
          </span>
          <span className={`gn-plugin-rail-dot is-latency-${latencyTier}${online ? ' is-on' : ''}`} aria-hidden="true" />
        </header>

        <dl className="gn-plugin-rail-facts">
          <div className="gn-plugin-rail-fact">
            <dt>{t('plugin.ai_provider.label')}</dt>
            <dd className={`gn-plugin-rail-latency is-latency-${latencyTier}`}>
              <span>{online
                ? t('plugin.ai_provider.online')
                : t(available ? 'plugin.ai_provider.offline' : 'plugin.ai_provider.unavailable')}</span>
              {probing ? (
                <span> · ...</span>
              ) : online && latencyMs !== null ? (
                <span className="gn-plugin-rail-latency-num">
                  <span> · </span>
                  <RollingNumber value={latencyMs} />
                  <span>ms</span>
                </span>
              ) : null}
            </dd>
          </div>
          <div className="gn-plugin-rail-fact">
            <dt>{t('ai_settings.provider.editor.diagnostics_model')}</dt>
            <dd className="is-mono" title={modelId || '-'}>{modelId || '-'}</dd>
          </div>
          <div className="gn-plugin-rail-fact">
            <dt>{t('ai_settings.provider.editor.diagnostics_context')}</dt>
            <dd className="is-mono">{contextLabel || '-'}</dd>
          </div>
          <div className="gn-plugin-rail-fact">
            <dt>{t('ai_settings.provider.editor.diagnostics_protocol')}</dt>
            <dd title={t(pluginAPIFormatLabelKey(apiFormat))}>
              {t(pluginAPIFormatLabelKey(apiFormat))}
            </dd>
          </div>
        </dl>

        <div className="gn-plugin-rail-readiness">
          <span className={`gn-plugin-ready-pill${hasBaseUrl ? ' is-ok' : ''}`}>
            <span className="gn-plugin-ready-dot" aria-hidden="true" />
            <span>{t('ai_settings.provider.editor.ready_endpoint')}</span>
          </span>
          <span className={`gn-plugin-ready-pill${hasSavedKey ? ' is-ok' : ' is-warn'}`}>
            <span className="gn-plugin-ready-dot" aria-hidden="true" />
            <span>{t('ai_settings.provider.editor.ready_secret')}</span>
          </span>
          <span className={`gn-plugin-ready-pill${modelId ? ' is-ok' : ''}`}>
            <span className="gn-plugin-ready-dot" aria-hidden="true" />
            <span>{t('ai_settings.provider.editor.ready_model')}</span>
          </span>
        </div>

        <Button
          className="gn-plugin-rail-test-btn"
          icon={<BoltGlyphIcon />}
          onClick={onTest}
          loading={testing}
          disabled={!canTest || loading}
        >
          {t('plugin.ai_provider.test')}
        </Button>

        <AISettingsProviderTestResult
          testStatus={testStatus}
          testResult={testResult ?? null}
          copy={t}
          testAction={null}
          saveAction={null}
        />
      </section>

      <section className="gn-plugin-rail-note">
        <span className="gn-plugin-rail-note-icon" aria-hidden="true">
          <ShieldGlyphIcon />
        </span>
        <p>{t('plugin.ai_provider.keychain_hint')}</p>
      </section>
    </aside>
  );
}

// Split Bento workbench aligned with AIProviderEditorWorkbench while keeping all
// plugin provider account, optional benefits, model scan, and safety contracts intact.
export function AIPluginProviderEditor(props: AISettingsProvidersSectionProps) {
  const t = useOptionalI18n()?.t ?? translate;
  const catalog = usePluginProviderCatalog();
  const { form, editingProvider, onValuesChange } = props;
  const watchedType = Form.useWatch('type', { form, preserve: true }) as string | undefined;
  const watchedModel = Form.useWatch('model', { form, preserve: true }) as string | undefined;
  const watchedCustomModels = Form.useWatch('customModels', { form, preserve: true }) as unknown;
  const watchedApiKey = Form.useWatch('apiKey', { form, preserve: true }) as string | undefined;
  const watchedBaseUrl = Form.useWatch('baseUrl', { form, preserve: true }) as string | undefined;
  const watchedApiFormat = Form.useWatch('apiFormat', { form, preserve: true }) as string | undefined;
  const watchedContextWindow = Form.useWatch('contextWindow', { form, preserve: true }) as number | undefined;
  const watchedAuthMode = Form.useWatch('authMode', { form, preserve: true }) as string | undefined;
  const watchedCliPath = Form.useWatch('cliPath', { form, preserve: true }) as string | undefined;
  const watchedEffort = Form.useWatch('effort', { form, preserve: true }) as string | undefined;
  const watchedThinkingIntensity = Form.useWatch('thinkingIntensity', { form, preserve: true }) as string | undefined;
  const watchedSupportsImages = Form.useWatch('supportsImages', { form, preserve: true }) as boolean | undefined;
  const watchedHeaderTimeout = Form.useWatch('headerTimeoutSeconds', { form, preserve: true }) as number | undefined;
  const watchedCliEnv = Form.useWatch('cliEnv', { form, preserve: true }) as unknown;
  const watchedCliEnvRows = Form.useWatch('cliEnvRows', { form, preserve: true }) as unknown;
  const watchedExtraBody = Form.useWatch('extraBody', { form, preserve: true }) as unknown;
  const watchedExtraBodyJson = Form.useWatch('extraBodyJson', { form, preserve: true }) as string | undefined;
  const watchedUnsupportedCleared = Form.useWatch('pluginUnsupportedCleared', { form, preserve: true }) as boolean | undefined;

  const [replacingKey, setReplacingKey] = useState(false);
  const [scannedModels, setScannedModels] = useState<ScannedModelItem[]>([]);
  const [testBlocked, setTestBlocked] = useState('');
  const handleScanned = useCallback((items: ScannedModelItem[]) => setScannedModels(items), []);

  const type = editingProvider?.type || String(watchedType || props.watchedPresetKey || '');
  const editSessionKey = `${type}:${editingProvider?.id ?? 'new'}`;
  const source = catalog?.find(type);
  const account = usePluginProviderAccount(source?.pluginId);
  const accountReady = account.status?.state === 'ready';
  const benefits = useAccountBenefits(source?.pluginId, accountReady);

  const rawCustomModels = normalizeProviderModels(watchedCustomModels ?? editingProvider?.customModels);
  const customModelsKey = rawCustomModels.join('\u0000');
  const customModels = useMemo(() => (customModelsKey ? customModelsKey.split('\u0000') : []), [customModelsKey]);

  const rawModelId = String(watchedModel ?? editingProvider?.model ?? '');
  const modelId = customModels.length > 0 && !customModels.includes(rawModelId)
    ? customModels[0]
    : rawModelId;
  const model = source?.models.find((item) => item.id === modelId);
  const formSnapshot = form.getFieldsValue(true) as Record<string, unknown>;
  const foreignCleaned = Boolean(watchedUnsupportedCleared ?? formSnapshot?.pluginUnsupportedCleared);
  const unsupported = hasForeignPluginProviderSettings(
    {
      ...(foreignCleaned ? {} : editingProvider),
      ...formSnapshot,
      apiFormat: watchedApiFormat ?? (foreignCleaned ? '' : editingProvider?.apiFormat),
      authMode: watchedAuthMode ?? (foreignCleaned ? 'api-key' : editingProvider?.authMode),
      cliPath: watchedCliPath ?? (foreignCleaned ? '' : editingProvider?.cliPath),
      effort: watchedEffort ?? (foreignCleaned ? '' : editingProvider?.effort),
      thinkingIntensity: watchedThinkingIntensity ?? (foreignCleaned ? '' : editingProvider?.thinkingIntensity),
      supportsImages: watchedSupportsImages ?? (foreignCleaned ? false : editingProvider?.supportsImages),
      headerTimeoutSeconds: watchedHeaderTimeout ?? (foreignCleaned ? 0 : editingProvider?.headerTimeoutSeconds),
      cliEnv: watchedCliEnv ?? (foreignCleaned ? {} : editingProvider?.cliEnv),
      cliEnvRows: watchedCliEnvRows,
      extraBody: watchedExtraBody ?? (foreignCleaned ? undefined : editingProvider?.extraBody),
      extraBodyJson: watchedExtraBodyJson,
    },
    source?.supportsImages === true,
  );

  const declaredIdsKey = (source?.models.map((item) => item.id) ?? []).join('\u0000');
  const modelsDevLookupIds = useMemo(() => {
    const declaredIds = declaredIdsKey ? declaredIdsKey.split('\u0000') : [];
    return [...declaredIds, ...customModels, modelId];
  }, [declaredIdsKey, customModels, modelId]);
  const modelsDev = useModelsDevCatalog(modelsDevLookupIds);
  const contextPickerModelIds = useMemo(
    () => (customModels.length > 0 ? customModels : [modelId]),
    [customModels, modelId],
  );

  const formKey = String(watchedApiKey ?? '').trim();
  const storedKey = String(editingProvider?.apiKey ?? '').trim();
  const hasSavedKey = Boolean(formKey || storedKey || editingProvider?.hasSecret || editingProvider?.secretRef);
  const hintSource = formKey || storedKey;
  const savedKeyHint = hintSource.length >= 8 ? hintSource.slice(-4) : '';
  const baseUrlValue = String(watchedBaseUrl ?? editingProvider?.baseUrl ?? source?.defaultBaseUrl ?? '').trim();
  const apiFormatValue = String(watchedApiFormat ?? editingProvider?.apiFormat ?? '').trim();
  const health = usePluginProviderHealth(source?.pluginId, source?.available === true, baseUrlValue);

  // Reset transient editor UI state when switching provider identities or editing records.
  useEffect(() => {
    setReplacingKey(false);
    setScannedModels([]);
    setTestBlocked('');
  }, [editSessionKey]);

  // Clear stale model-availability warning as soon as the user updates model or API key.
  useEffect(() => {
    setTestBlocked('');
  }, [modelId, formKey]);

  const modelIdRef = useRef(modelId);
  modelIdRef.current = modelId;
  const customModelsRef = useRef(customModels);
  customModelsRef.current = customModels;
  const formKeyRef = useRef(formKey);
  formKeyRef.current = formKey;
  const baseUrlRef = useRef(baseUrlValue);
  baseUrlRef.current = baseUrlValue;

  const applyModels = useCallback((ids: string[]) => {
    const currentModel = modelIdRef.current;
    const nextModel = ids.includes(currentModel) ? currentModel : ids[0];
    const patch = nextModel ? { customModels: ids, model: nextModel } : { customModels: ids };
    form.setFieldsValue(patch);
    onValuesChange?.(patch);
  }, [form, onValuesChange]);

  const selectFreeModel = useCallback((nextModelId: string) => {
    const trimmed = nextModelId.trim();
    if (!trimmed) return;
    const currentIds = customModelsRef.current;
    const alreadySelected = currentIds.includes(trimmed);
    if (alreadySelected && modelIdRef.current === trimmed) return;
    const nextIds = alreadySelected ? currentIds : [trimmed, ...currentIds];
    const patch = { customModels: nextIds, model: trimmed };
    form.setFieldsValue(patch);
    onValuesChange?.(patch);
  }, [form, onValuesChange]);

  const applyKey = useCallback((key: string) => {
    setReplacingKey(false);
    if (formKeyRef.current === key.trim()) return;
    form.setFieldsValue({ apiKey: key });
    onValuesChange?.({ apiKey: key });
  }, [form, onValuesChange]);

  const applyFreeKey = useCallback((key: string, apiBaseUrl?: string) => {
    const patch: Record<string, string> = {};
    if (formKeyRef.current !== key.trim()) patch.apiKey = key;
    if (apiBaseUrl && baseUrlRef.current !== apiBaseUrl.trim()) patch.baseUrl = apiBaseUrl;
    setReplacingKey(false);
    if (Object.keys(patch).length === 0) return;
    form.setFieldsValue(patch);
    onValuesChange?.(patch);
  }, [form, onValuesChange]);

  const handleReplaceKey = useCallback(() => setReplacingKey(true), []);
  const handlePickedKey = useCallback(() => setReplacingKey(false), []);
  const handleContextWindowChange = useCallback((next: number) => {
    form.setFieldsValue({ contextWindow: next });
    onValuesChange?.({ contextWindow: next });
  }, [form, onValuesChange]);

  const firstKey = account.keys.items.find((item) => item.key)?.key ?? '';
  useEffect(() => {
    if (editingProvider?.id || !firstKey || hasSavedKey) return;
    if (String(form.getFieldValue('apiKey') ?? '').trim()) return;
    form.setFieldsValue({ apiKey: firstKey });
  }, [editingProvider?.id, firstKey, hasSavedKey, form]);

  const keyChoices = useMemo(() => {
    const items = account.keys.items;
    if (!formKey || items.some((item) => item.key === formKey)) return items;
    return [{ id: 'pending', name: '', key: formKey, status: '', groupName: '', lastUsedAt: '' }, ...items];
  }, [account.keys.items, formKey]);

  const unsupportedRef = useRef(unsupported);
  unsupportedRef.current = unsupported;
  const onSaveProviderRef = useRef(props.onSaveProvider);
  onSaveProviderRef.current = props.onSaveProvider;

  const runClean = (action?: () => void) => () => {
    if (unsupportedRef.current) {
      form.setFieldsValue(clearedPluginProviderSettings);
      onValuesChange?.(clearedPluginProviderSettings);
    }
    action?.();
  };

  const handleInlineModelSave = useCallback(() => {
    if (unsupportedRef.current) {
      form.setFieldsValue(clearedPluginProviderSettings);
      onValuesChange?.(clearedPluginProviderSettings);
    }
    onSaveProviderRef.current?.();
  }, [form, onValuesChange]);

  const runTest = runClean(() => {
    const keyId = resolveProviderKeyId(account.keys.items, formKey, savedKeyHint);
    const available = modelsForKey(scannedModels, keyId);
    if (keyId && available.length > 0 && !available.includes(modelId)) {
      setTestBlocked(t('plugin.ai_provider.test_model_unavailable', { model: modelId, models: previewModelList(available) }));
      return;
    }
    setTestBlocked('');
    props.onTestProvider?.();
  });

  const configuredContext = typeof watchedContextWindow === 'number' && watchedContextWindow > 0
    ? watchedContextWindow
    : (model ? modelCatalogWindowFor(modelsDev.index, model.id) || model.contextWindow : 0);
  const contextLabel = configuredContext > 0 ? formatContextTier(configuredContext) : '';

  const openExternal = useCallback((url: string) => {
    try {
      BrowserOpenURL(url);
    } catch {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  }, []);

  return (
    <div className="gn-plugin-provider-editor">
      <header className="gn-plugin-workbench-header">
        <div className="gn-plugin-workbench-header-left">
          <button
            type="button"
            className="gn-plugin-back-btn"
            disabled={props.loading || Boolean(props.testing)}
            onClick={props.onCancelEdit}
          >
            <BackChevronIcon />
            <span>{t('ai_settings.provider.editor.back_to_directory')}</span>
          </button>
          <span className="gn-plugin-header-sep" aria-hidden="true" />
          {source && <PluginLogo pluginId={source.pluginId} name={source.name} version={source.version} />}
          <div className="gn-provider-identity">
            <div className="gn-provider-title-row">
              <h2 className="gn-provider-name" title={type}>{source?.name || editingProvider?.name || type}</h2>
              <span className="gn-provider-chip">{t('plugin.ai_provider.label')}</span>
              {source?.version && <span className="gn-provider-ver">v{source.version}</span>}
            </div>
            <div className="gn-provider-meta">
              <span className="gn-provider-fact">{t('plugin.ai_provider.model_count', { count: source?.models.length ?? 0 })}</span>
              <span className="gn-provider-dot">·</span>
              <span className="gn-provider-fact">{t(source?.supportsTools ? 'plugin.ai_provider.tools_supported' : 'plugin.ai_provider.tools_unavailable')}</span>
            </div>
          </div>
        </div>
        {source && (
          <button
            type="button"
            className={`gn-provider-live is-latency-${health.latencyTier}${health.online ? ' is-on' : ' is-off'}`}
            data-latency-tier={health.latencyTier}
            role="status"
            title={health.probedHost
              ? `${health.probedHost}${health.latencyMs !== null ? ` · ${health.latencyMs}ms` : (!health.online && health.error ? ` · ${health.error}` : '')}`
              : (!health.online && health.error ? `${baseUrlValue}${baseUrlValue ? ' · ' : ''}${health.error}` : baseUrlValue)}
            onClick={health.reprobe}
          >
            <span className="gn-provider-live-dot" aria-hidden="true" />
            <span className="gn-provider-live-label">
              {health.online ? t('plugin.ai_provider.online') : t('plugin.ai_provider.offline')}
            </span>
            {health.probing ? (
              <span className="gn-provider-live-latency">· ...</span>
            ) : health.online && health.latencyMs !== null ? (
              <span className="gn-provider-live-latency">
                <span>·</span>
                <RollingNumber value={health.latencyMs} />
                <span>ms</span>
              </span>
            ) : null}
          </button>
        )}
      </header>

      {(!source?.available || unsupported || testBlocked) && (
        <div className="gn-plugin-workbench-alerts">
          {!source?.available && <Alert type="warning" showIcon message={t('plugin.ai_provider.error.unavailable')} />}
          {unsupported && <Alert type="error" showIcon message={t('plugin.ai_provider.error.unsupported_settings')} />}
          {testBlocked && <Alert type="warning" showIcon message={testBlocked} />}
        </div>
      )}

      <div className="gn-plugin-workbench-body">
        <div className="gn-plugin-workbench-main">
          <Form form={form} layout="vertical" onValuesChange={props.onValuesChange}>
            <Form.Item name="id" hidden><Input /></Form.Item>
            <Form.Item name="type" hidden><Input /></Form.Item>
            <Form.Item name="presetKey" hidden><Input /></Form.Item>

            {(account.visible || account.pending) && (
              <AIPluginProviderSection
                title={t('plugin.ai_provider.section_account')}
                hint={t('plugin.ai_provider.section_account_hint')}
                staggerIndex={0}
              >
                <AIPluginProviderAccount
                  pluginId={source?.pluginId}
                  providerName={source?.name}
                  showTitle={false}
                  account={account}
                  onUseKey={applyKey}
                />
              </AIPluginProviderSection>
            )}

            {accountReady && benefits.visible && (
              <AIPluginProviderSection
                title={t('plugin.ai_provider.benefits.title')}
                hint={t('plugin.ai_provider.benefits.subtitle')}
                staggerIndex={1}
              >
                <AIPluginProviderBenefitsCard
                  benefits={benefits}
                  onApplyFreeKey={applyFreeKey}
                  onSelectModel={selectFreeModel}
                  onOpenExternalUrl={openExternal}
                />
              </AIPluginProviderSection>
            )}

            <AIPluginProviderSection
              title={t('plugin.ai_provider.section_model')}
              hint={t('plugin.ai_provider.section_model_hint')}
              staggerIndex={2}
            >
              <AIPluginProviderFields
                t={t}
                model={model}
                apiFormat={apiFormatValue}
                catalog={modelsDev.index}
                hasSavedKey={hasSavedKey}
                savedKeyHint={savedKeyHint}
                replacingKey={replacingKey}
                onReplaceKey={handleReplaceKey}
                onPickedKey={handlePickedKey}
                keyChoices={keyChoices}
              />
              <AIPluginProviderModelScan
                key={editSessionKey}
                pluginId={source?.pluginId}
                t={t}
                selected={customModels}
                declared={source?.models}
                catalog={modelsDev.index}
                onChange={applyModels}
                onSave={editingProvider?.id ? handleInlineModelSave : undefined}
                saving={props.loading || Boolean(props.testing)}
                onScanned={handleScanned}
              />
              <AIPluginProviderContextPicker
                catalog={modelsDev.index}
                modelIds={contextPickerModelIds}
                value={typeof watchedContextWindow === 'number' ? watchedContextWindow : 0}
                onChange={handleContextWindowChange}
              />
            </AIPluginProviderSection>

            <AIPluginProviderSection
              title={t('plugin.ai_provider.section_advanced')}
              hint={t('plugin.ai_provider.section_advanced_hint')}
              staggerIndex={3}
            >
              <AIPluginProviderAdvanced t={t} form={form} model={model} />
            </AIPluginProviderSection>
          </Form>
        </div>

        <AIPluginProviderInspectorRail
          t={t}
          online={health.online}
          probing={health.probing}
          latencyMs={health.latencyMs}
          latencyTier={health.latencyTier}
          available={source?.available === true}
          modelId={modelId}
          apiFormat={apiFormatValue}
          contextLabel={contextLabel}
          hasBaseUrl={Boolean(baseUrlValue)}
          hasSavedKey={hasSavedKey}
          supportsTools={source?.supportsTools === true}
          testing={Boolean(props.testing)}
          loading={props.loading}
          canTest={Boolean(source?.available && (model || modelId))}
          testStatus={props.testStatus}
          testResult={props.testResult}
          onTest={runTest}
        />
      </div>

      <footer className="gn-provider-footer">
        <span className={`gn-footer-status${props.dirty ? ' is-dirty' : ''}`}>
          <span className="gn-footer-status-dot" aria-hidden="true" />
          <span>{t(props.dirty ? 'ai_settings.provider.editor.draft_unsaved' : 'ai_settings.provider.saved')}</span>
        </span>
        <Space wrap>
          <Button onClick={props.onCancelEdit} disabled={props.loading || Boolean(props.testing)}>{t('common.cancel')}</Button>
          {editingProvider?.id && props.onSaveProviderAsCopy && (
            <Button onClick={runClean(props.onSaveProviderAsCopy)} disabled={props.loading || props.testing}>
              {t('plugin.ai_provider.save_copy')}
            </Button>
          )}
          <Button type="primary" onClick={runClean(props.onSaveProvider)} loading={props.loading} disabled={props.testing}>
            {t('common.save')}
          </Button>
        </Space>
      </footer>
    </div>
  );
}
