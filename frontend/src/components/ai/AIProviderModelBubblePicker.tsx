import React from 'react';
import { Dropdown, Input, Tooltip, type MenuProps } from 'antd';
import {
  CheckOutlined,
  CloseOutlined,
  CopyOutlined,
  DeleteOutlined,
  DownOutlined,
  EyeInvisibleOutlined,
  EyeOutlined,
  LoadingOutlined,
  PlusOutlined,
  SearchOutlined,
  SyncOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';

import {
  formatContextTier,
  modelCatalogEntryFor,
  type ModelCatalogEntry,
} from '../../utils/modelsDevCatalog';
import {
  brandLabelKeyFor,
  groupModelsByBrand,
  selectLatestPerFamily,
  type GroupableModelItem,
} from '../../utils/aiModelGrouping';
import { GonaviSlidingActivePill } from '../../ui-kit/primitives/SlidingActivePill';
import { passThroughHintTooltip } from '../common/tooltipTiming';
import { useModelsDevCatalog } from './useModelsDevCatalog';
import type { ModelsDevProviderModel } from './useModelsDevProviderPresets';
import './AIProviderModelBubblePicker.css';

const DEFAULT_VISIBLE_BUBBLES = 14;

type BubbleViewMode = 'all' | 'enabled' | 'latest';

export interface ModelBubbleTestState {
  status: 'testing' | 'success' | 'error';
  latencyMs?: number;
  message?: string;
}

export interface AIProviderModelBubbleManagement {
  disabledModels: string[];
  defaultModel: string;
  completionModel: string;
  allowDefaultFallback: boolean;
  onToggle: (model: string, enabled: boolean) => void;
  onBatchSetDisabled: (nextDisabled: string[]) => void;
  onSetCompletionModel: (model: string) => void;
  onAdd: (model: string) => void;
  onRemove: (model: string) => void;
}

export interface AIProviderModelBubblePickerProps {
  id?: string;
  value?: string;
  onChange?: (value: string) => void;
  options: Array<{ value: string; label: string }>;
  catalog?: Map<string, ModelCatalogEntry>;
  providerModelsById?: Map<string, ModelsDevProviderModel>;
  upstreamModelIds?: ReadonlySet<string>;
  strictOptions?: boolean;
  loading?: boolean;
  refreshing?: boolean;
  testing?: boolean;
  canRefresh?: boolean;
  refreshLabel?: string;
  refreshTooltip?: string;
  sourceCaption?: string;
  fallbackLabel?: string;
  modelTestStates?: Readonly<Record<string, ModelBubbleTestState>>;
  managementRequest?: number;
  management: AIProviderModelBubbleManagement;
  onRefreshModels?: () => void;
  onTestModel?: (modelId?: string) => void;
  onCopyModelId?: (modelId: string) => void;
  copy: (key: string, params?: Record<string, string | number>) => string;
}

interface ResolvedBubbleItem extends GroupableModelItem {
  contextTier: string;
  reasoning: boolean;
  multimodal: boolean;
  upstream: boolean;
  enabled: boolean;
}

const AIProviderModelBubblePicker: React.FC<AIProviderModelBubblePickerProps> = ({
  id,
  value = '',
  onChange,
  options,
  catalog,
  providerModelsById,
  upstreamModelIds,
  strictOptions = false,
  loading = false,
  refreshing = false,
  testing = false,
  canRefresh = false,
  refreshLabel,
  refreshTooltip,
  sourceCaption = '',
  fallbackLabel = '',
  modelTestStates = {},
  managementRequest = 0,
  management,
  onRefreshModels,
  onTestModel,
  onCopyModelId,
  copy,
}) => {
  const [viewMode, setViewMode] = React.useState<BubbleViewMode>('all');
  const [filterQuery, setFilterQuery] = React.useState('');
  const [addDraft, setAddDraft] = React.useState('');
  const [debouncedDraft, setDebouncedDraft] = React.useState('');
  const [expanded, setExpanded] = React.useState(false);
  const [managing, setManaging] = React.useState(false);
  const [copiedId, setCopiedId] = React.useState('');
  const viewSwitchRef = React.useRef<HTMLDivElement>(null);
  const prevManageRequestRef = React.useRef(managementRequest);

  React.useEffect(() => {
    if (managementRequest > prevManageRequestRef.current) {
      setManaging((open) => !open);
    }
    prevManageRequestRef.current = managementRequest;
  }, [managementRequest]);

  React.useEffect(() => {
    if (!copiedId) return undefined;
    const timer = setTimeout(() => setCopiedId(''), 1400);
    return () => clearTimeout(timer);
  }, [copiedId]);

  const trimmedDraft = addDraft.trim();
  const disabledSet = React.useMemo(() => new Set(management.disabledModels), [management.disabledModels]);

  const allIds = React.useMemo(() => {
    const ids: string[] = [];
    const seen = new Set<string>();
    const add = (raw: string) => {
      const clean = raw.trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      ids.push(clean);
    };
    if (!strictOptions && value) add(value);
    for (const opt of options) add(opt.value);
    return ids;
  }, [strictOptions, value, options]);

  React.useEffect(() => {
    if (trimmedDraft.length < 2) {
      setDebouncedDraft('');
      return undefined;
    }
    const timer = setTimeout(() => setDebouncedDraft(trimmedDraft), 160);
    return () => clearTimeout(timer);
  }, [trimmedDraft]);

  const liveDraftCatalog = useModelsDevCatalog(debouncedDraft ? [debouncedDraft] : []);
  const resolvedCatalog = React.useMemo(() => {
    if (!catalog?.size && !liveDraftCatalog.index.size) return undefined;
    const merged = new Map<string, ModelCatalogEntry>();
    catalog?.forEach((entry, key) => merged.set(key, entry));
    liveDraftCatalog.index.forEach((entry, key) => {
      if (!merged.has(key)) merged.set(key, entry);
    });
    return merged;
  }, [catalog, liveDraftCatalog.index]);

  const items: ResolvedBubbleItem[] = React.useMemo(() => {
    const rawItems: ResolvedBubbleItem[] = allIds.map((modelId) => {
      const norm = modelId.toLowerCase();
      const tail = norm.split('/').pop() || norm;
      const catEntry = modelCatalogEntryFor(resolvedCatalog, modelId);
      const presetMeta = providerModelsById?.get(norm) ?? providerModelsById?.get(tail);
      const name = catEntry?.name || presetMeta?.name || modelId;
      const contextTier = formatContextTier(catEntry?.contextWindow || presetMeta?.contextWindow);
      return {
        id: modelId,
        name,
        family: catEntry?.family || presetMeta?.family,
        providerId: presetMeta?.providerId,
        releaseDate: catEntry?.releaseDate || presetMeta?.releaseDate,
        contextTier,
        reasoning: Boolean(catEntry?.reasoning || presetMeta?.reasoning),
        multimodal: Boolean(catEntry?.multimodal || presetMeta?.multimodal || presetMeta?.vision),
        upstream: Boolean(upstreamModelIds?.has(modelId)),
        enabled: !disabledSet.has(modelId),
      };
    });
    // If multiple distinct provider model IDs map to the same models.dev display name
    // (e.g. "gpt-4o" and "openai/gpt-4o" or "deepseek-r1" and "deepseek-r1:free"),
    // show the exact provider model ID so every bubble remains unambiguous.
    const nameCounts = new Map<string, number>();
    for (const item of rawItems) {
      const key = item.name.toLowerCase();
      nameCounts.set(key, (nameCounts.get(key) || 0) + 1);
    }
    return rawItems.map((item) => (
      (nameCounts.get(item.name.toLowerCase()) || 0) > 1
        ? { ...item, name: item.id }
        : item
    ));
  }, [allIds, resolvedCatalog, providerModelsById, upstreamModelIds, disabledSet]);

  const totalEnabledCount = items.filter((item) => item.enabled).length;
  const needle = filterQuery.trim().toLowerCase();

  const viewFilteredItems = React.useMemo(() => {
    const byMode = viewMode === 'enabled'
      ? items.filter((item) => item.enabled)
      : viewMode === 'latest'
        ? selectLatestPerFamily(items, value)
        : items;
    if (!needle) return byMode;
    return byMode.filter((item) => (
      item.id.toLowerCase().includes(needle)
      || item.name.toLowerCase().includes(needle)
    ));
  }, [items, viewMode, value, needle]);

  const visibleItems = React.useMemo(() => {
    if (needle || expanded || managing || viewFilteredItems.length <= DEFAULT_VISIBLE_BUBBLES) {
      return viewFilteredItems;
    }
    const sliced = viewFilteredItems.slice(0, DEFAULT_VISIBLE_BUBBLES);
    if (value && !sliced.some((item) => item.id === value)) {
      const activeItem = viewFilteredItems.find((item) => item.id === value);
      if (activeItem) return [activeItem, ...sliced.slice(0, DEFAULT_VISIBLE_BUBBLES - 1)];
    }
    return sliced;
  }, [needle, expanded, managing, viewFilteredItems, value]);

  const brandGroups = React.useMemo(() => groupModelsByBrand(visibleItems), [visibleItems]);
  const showBrandHeaders = brandGroups.length > 1;
  const hiddenCount = viewFilteredItems.length - visibleItems.length;

  const handleSelectAllVisible = () => {
    const visibleSet = new Set(viewFilteredItems.map((item) => item.id));
    management.onBatchSetDisabled(management.disabledModels.filter((item) => !visibleSet.has(item)));
  };

  const handleDeselectAllVisible = () => {
    const protectedIds = new Set([management.defaultModel, management.completionModel].filter(Boolean));
    const next = new Set(management.disabledModels);
    for (const item of viewFilteredItems) {
      if (!protectedIds.has(item.id)) next.add(item.id);
    }
    management.onBatchSetDisabled(Array.from(next));
  };

  const handleAddModel = () => {
    if (!trimmedDraft) return;
    const existing = allIds.find((item) => item.toLowerCase() === trimmedDraft.toLowerCase());
    const canonical = existing ?? trimmedDraft;
    if (!existing) management.onAdd(canonical);
    if (disabledSet.has(canonical)) management.onToggle(canonical, true);
    onChange?.(canonical);
    setAddDraft('');
  };

  const handleCopyId = (modelId: string) => {
    setCopiedId(modelId);
    if (onCopyModelId) {
      onCopyModelId(modelId);
      return;
    }
    try { void navigator.clipboard?.writeText(modelId); } catch { /* ignore */ }
  };

  const buildContextMenu = (item: ResolvedBubbleItem): MenuProps['items'] => {
    const isDefault = item.id === management.defaultModel;
    const isCompletion = item.id === management.completionModel;
    const canDisable = !isDefault && !isCompletion && (totalEnabledCount > 1 || management.allowDefaultFallback);
    const canRemove = !isDefault && !isCompletion;
    return [
      {
        key: 'test',
        icon: <ThunderboltOutlined />,
        label: copy('ai_settings.provider.editor.ctx_test_model'),
        disabled: testing,
        onClick: () => onTestModel?.(item.id),
      },
      ...(!isDefault ? [{
        key: 'set-default',
        icon: <CheckOutlined />,
        label: copy('ai_settings.models.set_default'),
        onClick: () => {
          if (!item.enabled) management.onToggle(item.id, true);
          onChange?.(item.id);
        },
      }] : []),
      ...(!isCompletion ? [{
        key: 'set-completion',
        icon: <ThunderboltOutlined />,
        label: copy('ai_settings.provider.editor.ctx_set_completion'),
        onClick: () => {
          if (!item.enabled) management.onToggle(item.id, true);
          management.onSetCompletionModel(item.id);
        },
      }] : []),
      { type: 'divider' as const },
      {
        key: 'toggle',
        icon: item.enabled ? <EyeInvisibleOutlined /> : <EyeOutlined />,
        label: copy(item.enabled ? 'ai_settings.provider.editor.ctx_disable' : 'ai_settings.provider.editor.ctx_enable'),
        disabled: item.enabled && !canDisable,
        onClick: () => management.onToggle(item.id, !item.enabled),
      },
      {
        key: 'copy',
        icon: <CopyOutlined />,
        label: copy(copiedId === item.id ? 'ai_settings.provider.directory.promo_copied' : 'ai_settings.provider.editor.ctx_copy_id'),
        onClick: () => handleCopyId(item.id),
      },
      {
        key: 'remove',
        icon: <DeleteOutlined />,
        danger: true,
        label: copy('ai_settings.models.remove'),
        disabled: !canRemove,
        onClick: () => management.onRemove(item.id),
      },
    ];
  };

  const renderBubble = (item: ResolvedBubbleItem) => {
    const active = item.id === value;
    const isDefault = item.id === management.defaultModel;
    const isCompletion = item.id === management.completionModel;
    const testState = modelTestStates[item.id];
    const disableBlockReason = isDefault
      ? copy('ai_settings.models.default_required')
      : isCompletion
        ? copy('ai_settings.models.completion_required')
        : totalEnabledCount <= 1 && item.enabled && !management.allowDefaultFallback
          ? copy('ai_settings.models.one_required')
          : '';
    const removeBlockReason = isDefault
      ? copy('ai_settings.models.remove_default_blocked')
      : isCompletion
        ? copy('ai_settings.models.remove_completion_blocked')
        : '';

    const tooltipParts: string[] = [];
    if (item.name.toLowerCase() !== item.id.toLowerCase()) tooltipParts.push(item.id);
    if (testState?.status === 'error' && testState.message) tooltipParts.push(testState.message);
    const bubbleTooltip = tooltipParts.length > 0 ? tooltipParts.join('\n') : undefined;

    const tagsNode = (
      <span className="gonavi-ai-model-bubble-tags">
        {item.reasoning ? (
          <span className="gonavi-ai-model-bubble-tag is-reasoning">
            {copy('ai_settings.provider.editor.tag_reasoning')}
          </span>
        ) : null}
        {item.contextTier ? (
          <span className="gonavi-ai-model-bubble-tag is-context">{item.contextTier}</span>
        ) : null}
        {item.multimodal ? (
          <span className="gonavi-ai-model-bubble-tag is-multimodal">
            {copy('ai_settings.provider.editor.tag_multimodal')}
          </span>
        ) : null}
        {item.upstream && !strictOptions ? (
          <span className="gonavi-ai-model-bubble-tag is-upstream">
            {copy('ai_settings.provider.editor.tag_upstream')}
          </span>
        ) : null}
        {testState?.status === 'testing' ? (
          <span className="gonavi-ai-model-bubble-tag is-testing" aria-label={copy('ai_settings.provider.editor.diagnostics_testing')}>
            <LoadingOutlined />
          </span>
        ) : testState?.status === 'success' ? (
          <span className="gonavi-ai-model-bubble-tag is-test-ok">
            <CheckOutlined />
            {testState.latencyMs != null ? ` ${testState.latencyMs}ms` : ''}
          </span>
        ) : testState?.status === 'error' ? (
          <span className="gonavi-ai-model-bubble-tag is-test-err">
            <CloseOutlined />
          </span>
        ) : null}
      </span>
    );

    if (managing) {
      return (
        <div
          key={item.id}
          className={`gonavi-ai-model-bubble is-managing${active ? ' is-active' : ''}${item.enabled ? '' : ' is-disabled'}`}
        >
          <Tooltip {...passThroughHintTooltip} title={disableBlockReason || bubbleTooltip}>
            <button
              type="button"
              role="switch"
              aria-checked={item.enabled}
              aria-disabled={Boolean(disableBlockReason)}
              className="gonavi-ai-model-bubble-manage-toggle"
              onClick={() => {
                if (!disableBlockReason) management.onToggle(item.id, !item.enabled);
              }}
            >
              <span className="gonavi-ai-model-bubble-check" aria-hidden="true">
                {item.enabled ? <CheckOutlined /> : null}
              </span>
              <span className="gonavi-ai-model-bubble-name">{item.name}</span>
              {tagsNode}
            </button>
          </Tooltip>
          <Tooltip {...passThroughHintTooltip} title={removeBlockReason || copy('ai_settings.models.remove')}>
            <button
              type="button"
              className="gonavi-ai-model-bubble-remove"
              disabled={Boolean(removeBlockReason)}
              aria-label={`${copy('ai_settings.models.remove')}: ${item.name}`}
              onClick={() => {
                if (!removeBlockReason) management.onRemove(item.id);
              }}
            >
              <CloseOutlined aria-hidden="true" />
            </button>
          </Tooltip>
        </div>
      );
    }

    return (
      <Dropdown key={item.id} trigger={['contextMenu']} menu={{ items: buildContextMenu(item) }}>
        <Tooltip {...passThroughHintTooltip} title={bubbleTooltip}>
          <button
            type="button"
            className={`gonavi-ai-model-bubble${active ? ' is-active' : ''}${item.enabled ? '' : ' is-disabled'}`}
            aria-pressed={active}
            data-model-id={item.id}
            onClick={() => {
              if (!item.enabled) management.onToggle(item.id, true);
              onChange?.(item.id);
            }}
          >
            {active ? (
              <span className="gonavi-ai-model-bubble-check" aria-hidden="true">
                <CheckOutlined />
              </span>
            ) : null}
            <span className="gonavi-ai-model-bubble-name">{item.name}</span>
            {tagsNode}
          </button>
        </Tooltip>
      </Dropdown>
    );
  };

  const viewTabs: Array<{ key: BubbleViewMode; label: string }> = [
    { key: 'all', label: copy('ai_settings.provider.editor.view_all') },
    { key: 'enabled', label: copy('ai_settings.provider.editor.view_enabled') },
    { key: 'latest', label: copy('ai_settings.provider.editor.view_latest') },
  ];

  return (
    <div id={id} className="gonavi-ai-model-bubble-picker" data-testid="ai-provider-model-bubbles">
      <div className="gonavi-ai-model-bubble-top">
        <div
          ref={viewSwitchRef}
          className="gonavi-ai-model-view-switch"
          role="tablist"
          aria-label={copy('ai_settings.form.default_model')}
        >
          <GonaviSlidingActivePill
            containerRef={viewSwitchRef}
            activeSelector=".gonavi-ai-model-view-btn.is-active"
            deps={[viewMode]}
            className="gonavi-ai-model-view-pill"
          />
          {viewTabs.map((tab) => {
            const active = viewMode === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                className={`gonavi-ai-model-view-btn${active ? ' is-active' : ''}`}
                onClick={() => setViewMode(tab.key)}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="gonavi-ai-model-bubble-filter-row">
          <Input
            size="small"
            allowClear
            prefix={loading ? <LoadingOutlined /> : <SearchOutlined />}
            className="gonavi-ai-model-bubble-search"
            aria-label={copy('ai_settings.models.search')}
            placeholder={copy('ai_settings.provider.editor.models_filter_count', { count: items.length })}
            value={filterQuery}
            maxLength={150}
            onChange={(event) => setFilterQuery(event.target.value)}
          />
          <button
            type="button"
            className="gonavi-ai-model-bubble-batch-btn"
            onClick={handleSelectAllVisible}
            disabled={viewFilteredItems.length === 0}
          >
            {copy('ai_settings.provider.editor.models_select_all')}
          </button>
          <button
            type="button"
            className="gonavi-ai-model-bubble-batch-btn"
            onClick={handleDeselectAllVisible}
            disabled={viewFilteredItems.length === 0}
          >
            {copy('ai_settings.provider.editor.models_deselect_all')}
          </button>
          {managing ? (
            <button
              type="button"
              className="gonavi-ai-model-bubble-done-btn"
              onClick={() => setManaging(false)}
            >
              {copy('ai_settings.provider.editor.models_manage_done')}
            </button>
          ) : null}
        </div>
      </div>

      <div
        className="gonavi-ai-model-groups"
        role={managing ? 'dialog' : 'group'}
        aria-label={copy(managing ? 'ai_settings.models.actions' : 'ai_settings.form.default_model')}
      >
        {management.allowDefaultFallback && !managing && !needle ? (
          <div className="gonavi-ai-model-bubbles">
            <button
              type="button"
              className={`gonavi-ai-model-bubble is-fallback${value === '' ? ' is-active' : ''}`}
              aria-pressed={value === ''}
              data-model-id=""
              onClick={() => onChange?.('')}
            >
              {value === '' ? (
                <span className="gonavi-ai-model-bubble-check" aria-hidden="true">
                  <CheckOutlined />
                </span>
              ) : null}
              <span className="gonavi-ai-model-bubble-name">{fallbackLabel}</span>
            </button>
          </div>
        ) : null}

        {brandGroups.map((group) => (
          <div key={group.brandKey} className="gonavi-ai-model-brand-group">
            {showBrandHeaders ? (
              <div className="gonavi-ai-model-brand-title">
                {copy(brandLabelKeyFor(group.brandKey))}
              </div>
            ) : null}
            <div className="gonavi-ai-model-bubbles">
              {group.items.map(renderBubble)}
            </div>
          </div>
        ))}

        {visibleItems.length === 0 && !management.allowDefaultFallback ? (
          <span className="gonavi-ai-model-bubble-empty" role="status">
            {copy(needle ? 'ai_settings.provider.editor.models_empty_filter' : 'ai_settings.provider.editor.models_fetch_hint')}
          </span>
        ) : null}
      </div>

      {!managing && !needle && (hiddenCount > 0 || (expanded && viewFilteredItems.length > DEFAULT_VISIBLE_BUBBLES)) ? (
        <div className="gonavi-ai-model-expand-row">
          <button
            type="button"
            className={`gonavi-ai-model-expand-btn${expanded ? ' is-expanded' : ''}`}
            onClick={() => setExpanded((prev) => !prev)}
          >
            <span>
              {expanded
                ? copy('ai_settings.provider.editor.models_collapse')
                : copy('ai_settings.provider.editor.models_expand_all', { count: viewFilteredItems.length })}
            </span>
            <DownOutlined className="gonavi-ai-model-expand-caret" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      <div className="gonavi-ai-model-bottom-bar">
        <Input
          size="small"
          allowClear
          className="gonavi-ai-model-add-input"
          placeholder={copy('ai_settings.provider.editor.models_add_id_placeholder')}
          value={addDraft}
          maxLength={150}
          onChange={(event) => setAddDraft(event.target.value)}
          onPressEnter={(event) => {
            event.preventDefault();
            handleAddModel();
          }}
        />
        <button
          type="button"
          className="gonavi-ai-model-bubble-action-btn"
          disabled={!trimmedDraft}
          onClick={handleAddModel}
        >
          <PlusOutlined aria-hidden="true" />
          <span>{copy('ai_settings.provider.editor.models_add_btn')}</span>
        </button>
        {canRefresh && onRefreshModels ? (
          <Tooltip {...passThroughHintTooltip} title={refreshTooltip}>
            <button
              type="button"
              className="gonavi-ai-model-bubble-action-btn gonavi-ai-provider-model-sync"
              disabled={refreshing}
              aria-busy={refreshing}
              onClick={onRefreshModels}
            >
              <SyncOutlined spin={refreshing} aria-hidden="true" />
              <span>
                {refreshLabel || copy(
                  strictOptions || (upstreamModelIds && upstreamModelIds.size > 0)
                    ? 'ai_settings.provider.editor.models_refetch_btn'
                    : 'ai_settings.provider.editor.models_fetch_btn',
                )}
              </span>
            </button>
          </Tooltip>
        ) : null}
        {onTestModel ? (
          <button
            type="button"
            className="gonavi-ai-model-bubble-action-btn is-test"
            disabled={testing}
            onClick={() => onTestModel(value || management.defaultModel || undefined)}
          >
            <ThunderboltOutlined aria-hidden="true" />
            <span>{copy('ai_settings.provider.editor.models_test_btn')}</span>
          </button>
        ) : null}
      </div>

      <div className="gonavi-ai-model-footnote">
        {sourceCaption ? <span className="gonavi-ai-model-source-note">{sourceCaption}</span> : null}
        <span className="gonavi-ai-model-context-tip">{copy('ai_settings.provider.editor.models_context_menu_hint')}</span>
      </div>
    </div>
  );
};

export default AIProviderModelBubblePicker;
