import { memo, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { invokeAccountCommand, parseScanAccountModels, type ScannedModelItem } from './aiPluginProviderAccountApi';
import {
  formatContextTier,
  modelCatalogNameFor,
  modelCatalogWindowFor,
  type ModelCatalogEntry,
} from '../../utils/modelsDevCatalog';

type CopyText = (key: string, params?: Record<string, string | number>) => string;

interface DeclaredModel {
  id: string;
  name: string;
  contextWindow: number;
}

interface AIPluginProviderModelScanProps {
  pluginId?: string;
  t: CopyText;
  selected: string[];
  // Models declared in the plugin manifest take precedence for display metadata.
  declared?: readonly DeclaredModel[];
  // Public models.dev catalog fallback when manifest metadata is absent.
  catalog: Map<string, ModelCatalogEntry>;
  onChange: (models: string[]) => void;
  /** Saves the provider right here so the model list never needs the footer. */
  onSave?: () => void;
  saving?: boolean;
  // Reports scanned models back to the editor for per-key model validation before test.
  onScanned?: (items: ScannedModelItem[]) => void;
}

const dedupeModelIds = (ids: readonly string[]): string[] => {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const raw of ids) {
    if (typeof raw !== 'string') continue;
    const id = raw.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    unique.push(id);
  }
  return unique;
};

// One row per model, toggled by click: the union of every key's model list,
// because each key group reaches a different set on the gateway. Each row shows
// the catalog name and context tier so a gateway alias stays readable.
function AIPluginProviderModelScanInner({
  pluginId, t, selected, declared = [], catalog, onChange, onSave, saving, onScanned,
}: AIPluginProviderModelScanProps) {
  const [scanning, setScanning] = useState(false);
  const [scanned, setScanned] = useState<ScannedModelItem[]>(() =>
    dedupeModelIds(selected).map((id) => ({ id, name: '', contextWindow: 0, keyIds: [] })),
  );
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState('');
  const [message, setMessage] = useState('');
  const mountedRef = useRef(true);
  const scannedRef = useRef(scanned);
  scannedRef.current = scanned;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Keep externally added selections (e.g. picking a free model from Benefits) visible in the scan list.
  useEffect(() => {
    const uniqueSelected = dedupeModelIds(selected);
    setScanned((current) => {
      const existing = new Set(current.map((item) => item.id));
      const missing = uniqueSelected.filter((id) => !existing.has(id));
      if (missing.length === 0) return current;
      return [...missing.map((id) => ({ id, name: '', contextWindow: 0, keyIds: [] })), ...current];
    });
  }, [selected]);
  const chosen = useMemo(() => new Set(selected), [selected]);
  const scannedById = useMemo(() => new Map(scanned.map((item) => [item.id, item])), [scanned]);
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle ? scanned.filter((item) => item.id.toLowerCase().includes(needle)) : scanned;
  }, [scanned, query]);

  // 名称与窗口的优先级：网关扫描给的元数据 → 插件声明 → models.dev 目录 → 原始 ID。
  const labelFor = (id: string) => {
    const scannedModel = scannedById.get(id);
    const declaredModel = declared.find((item) => item.id === id);
    const name = scannedModel?.name || declaredModel?.name || modelCatalogNameFor(catalog, id) || id;
    const tier = formatContextTier(scannedModel?.contextWindow || modelCatalogWindowFor(catalog, id) || declaredModel?.contextWindow);
    return tier ? `${name} · ${tier}` : name;
  };

  const scan = async () => {
    if (!pluginId || scanning) return;
    setScanning(true);
    setMessage('');
    const outcome = await invokeAccountCommand(pluginId, 'account.listModels', parseScanAccountModels);
    if (!mountedRef.current) return;
    setScanning(false);
    if (outcome.kind !== 'ok') {
      setMessage(outcome.kind === 'error' && outcome.message ? outcome.message : t('plugin.ai_provider.models_scan_failed'));
      return;
    }
    // Merge freshly scanned models with the latest live list so models added or
    // chosen from Benefits while the scan was in flight are never dropped.
    const merged: ScannedModelItem[] = [];
    const seen = new Set<string>();
    for (const item of [...outcome.data, ...scannedRef.current]) {
      const existing = seen.has(item.id) ? merged.find((entry) => entry.id === item.id) : undefined;
      if (existing) {
        if (!existing.name) existing.name = item.name;
        if (item.contextWindow > existing.contextWindow) existing.contextWindow = item.contextWindow;
        continue;
      }
      seen.add(item.id);
      merged.push({ ...item });
    }
    setScanned(merged);
    onScanned?.(merged);
    if (outcome.data.length === 0) setMessage(t('plugin.ai_provider.models_scan_empty'));
    // Everything reachable is selected on the first scan; the user trims it down.
    else onChange(merged.map((item) => item.id));
  };

  const toggle = (id: string) => {
    onChange(chosen.has(id) ? selected.filter((item) => item !== id) : [...selected, id]);
  };

  // 目录里没有、扫描也没返回的模型（私有部署、别名）直接手填 ID。
  const addDraft = () => {
    const id = draft.trim();
    if (!id) return;
    setScanned((current) => (current.some((item) => item.id === id) ? current : [...current, { id, name: '', contextWindow: 0, keyIds: [] }]));
    if (!chosen.has(id)) onChange([...selected, id]);
    setDraft('');
  };

  return (
    <div className="gn-model-scan">
      <div className="gn-model-scan-head">
        {scanned.length > 0 && (
          <span className="gn-model-scan-count">
            {t('plugin.ai_provider.models_scan_count', { count: selected.length, total: scanned.length })}
          </span>
        )}
        <span className="gn-model-scan-actions">
          {scanned.length > 0 && (
            <>
              <button type="button" className="gn-model-scan-link" onClick={() => onChange(scanned.map((item) => item.id))}>
                {t('plugin.ai_provider.models_all')}
              </button>
              <button type="button" className="gn-model-scan-link" onClick={() => onChange([])}>
                {t('plugin.ai_provider.models_none')}
              </button>
            </>
          )}
          <button type="button" className="gn-model-scan-button" disabled={!pluginId || scanning} onClick={() => void scan()}>
            {t(scanning ? 'plugin.ai_provider.models_scan_running' : 'plugin.ai_provider.models_scan')}
          </button>
          {onSave && (
            <button type="button" className="gn-model-scan-save" disabled={selected.length === 0 || Boolean(saving)} onClick={onSave}>
              {t('plugin.ai_provider.models_save')}
            </button>
          )}
        </span>
      </div>
      {scanned.length > 1 && (
        <label className="gn-model-scan-search">
          <input
            type="search"
            value={query}
            placeholder={t('plugin.ai_provider.models_filter')}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      )}
      {visible.length > 0 && (
        <div className="gn-model-chips">
          {visible.map((item, index) => (
            <button
              type="button"
              key={item.id}
              className={chosen.has(item.id) ? 'gn-model-chip is-on' : 'gn-model-chip'}
              style={{ '--gn-stagger-index': Math.min(index, 12) } as CSSProperties}
              aria-pressed={chosen.has(item.id)}
              title={item.id}
              onClick={() => toggle(item.id)}
            >
              {chosen.has(item.id) && <span className="gn-model-chip-check" aria-hidden="true">✓</span>}
              <span>{labelFor(item.id)}</span>
            </button>
          ))}
        </div>
      )}
      <div className="gn-model-scan-add-row">
        <input
          className="gn-model-scan-input"
          value={draft}
          maxLength={256}
          placeholder={t('plugin.ai_provider.models_add_placeholder')}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            addDraft();
          }}
        />
        <button type="button" className="gn-model-scan-add-btn" disabled={!draft.trim()} onClick={addDraft}>
          {t('plugin.ai_provider.models_add')}
        </button>
      </div>
      <p className="gn-model-scan-source">
        {t(catalog.size > 0 ? 'plugin.ai_provider.models_source' : 'plugin.ai_provider.models_catalog_unavailable')}
      </p>
      {message && <p className="gn-model-scan-message" role="alert">{message}</p>}
    </div>
  );
}

const AIPluginProviderModelScan = memo(AIPluginProviderModelScanInner);
export default AIPluginProviderModelScan;
