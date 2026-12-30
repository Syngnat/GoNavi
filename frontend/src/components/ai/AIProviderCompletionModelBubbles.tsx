import React from 'react';
import { Input, Tooltip } from 'antd';
import { CheckOutlined, DownOutlined, SearchOutlined } from '@ant-design/icons';

import {
  formatContextTier,
  modelCatalogEntryFor,
  type ModelCatalogEntry,
} from '../../utils/modelsDevCatalog';
import { passThroughHintTooltip } from '../common/tooltipTiming';
import type { ModelsDevProviderModel } from './useModelsDevProviderPresets';
import './AIProviderEditorControls.css';

const DEFAULT_VISIBLE_COMPLETION_BUBBLES = 8;
const FILTER_THRESHOLD = 10;

export interface AIProviderCompletionModelBubblesProps {
  id?: string;
  value?: string;
  onChange?: (value: string) => void;
  options: Array<{ value: string; label: string }>;
  disabledModels?: readonly string[];
  catalog?: Map<string, ModelCatalogEntry>;
  providerModelsById?: Map<string, ModelsDevProviderModel>;
  followChatLabel: string;
  copy: (key: string, params?: Record<string, string | number>) => string;
}

interface CompletionBubbleItem {
  id: string;
  name: string;
  contextTier: string;
  reasoning: boolean;
  multimodal: boolean;
}

const AIProviderCompletionModelBubbles: React.FC<AIProviderCompletionModelBubblesProps> = ({
  id,
  value = '',
  onChange,
  options,
  disabledModels = [],
  catalog,
  providerModelsById,
  followChatLabel,
  copy,
}) => {
  const [filterQuery, setFilterQuery] = React.useState('');
  const [expanded, setExpanded] = React.useState(false);

  const disabledSet = React.useMemo(() => new Set(disabledModels), [disabledModels]);
  const selectedValue = String(value || '').trim();

  const items: CompletionBubbleItem[] = React.useMemo(() => {
    const ids: string[] = [];
    const seen = new Set<string>();
    const push = (raw: string) => {
      const clean = raw.trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      ids.push(clean);
    };
    for (const opt of options) {
      if (!disabledSet.has(opt.value)) push(opt.value);
    }
    if (selectedValue && !disabledSet.has(selectedValue)) {
      push(selectedValue);
    }
    const rawItems = ids.map((modelId) => {
      const norm = modelId.toLowerCase();
      const tail = norm.split('/').pop() || norm;
      const catEntry = modelCatalogEntryFor(catalog, modelId);
      const presetMeta = providerModelsById?.get(norm) ?? providerModelsById?.get(tail);
      return {
        id: modelId,
        name: catEntry?.name || presetMeta?.name || modelId,
        contextTier: formatContextTier(catEntry?.contextWindow || presetMeta?.contextWindow),
        reasoning: Boolean(catEntry?.reasoning || presetMeta?.reasoning),
        multimodal: Boolean(catEntry?.multimodal || presetMeta?.multimodal || presetMeta?.vision),
      };
    });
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
  }, [options, disabledSet, selectedValue, catalog, providerModelsById]);

  const needle = filterQuery.trim().toLowerCase();
  const filteredItems = React.useMemo(() => {
    if (!needle) return items;
    return items.filter(
      (item) => item.id.toLowerCase().includes(needle) || item.name.toLowerCase().includes(needle),
    );
  }, [items, needle]);

  const visibleItems = React.useMemo(() => {
    if (needle || expanded || filteredItems.length <= DEFAULT_VISIBLE_COMPLETION_BUBBLES) {
      return filteredItems;
    }
    const sliced = filteredItems.slice(0, DEFAULT_VISIBLE_COMPLETION_BUBBLES);
    if (selectedValue && !sliced.some((item) => item.id === selectedValue)) {
      const activeItem = filteredItems.find((item) => item.id === selectedValue);
      if (activeItem) return [activeItem, ...sliced.slice(0, DEFAULT_VISIBLE_COMPLETION_BUBBLES - 1)];
    }
    return sliced;
  }, [needle, expanded, filteredItems, selectedValue]);

  const hiddenCount = filteredItems.length - visibleItems.length;
  const showSearch = items.length > FILTER_THRESHOLD;

  return (
    <div
      id={id}
      className="gonavi-ai-completion-bubbles"
      role="radiogroup"
      aria-label={copy('ai_settings.form.inline_completion_model')}
      data-testid="ai-provider-completion-bubbles"
    >
      {showSearch ? (
        <div className="gonavi-ai-completion-bubbles-toolbar">
          <Input
            size="small"
            allowClear
            prefix={<SearchOutlined />}
            className="gonavi-ai-completion-bubbles-search"
            aria-label={copy('ai_settings.models.search')}
            placeholder={copy('ai_settings.provider.editor.models_filter_count', { count: items.length })}
            value={filterQuery}
            maxLength={150}
            onChange={(event) => setFilterQuery(event.target.value)}
          />
        </div>
      ) : null}

      <div className="gonavi-ai-model-bubbles">
        {!needle ? (
          <button
            type="button"
            role="radio"
            aria-checked={selectedValue === ''}
            data-completion-model-id=""
            className={`gonavi-ai-model-bubble is-follow-chat${selectedValue === '' ? ' is-active' : ''}`}
            onClick={() => onChange?.('')}
          >
            {selectedValue === '' ? (
              <span className="gonavi-ai-model-bubble-check" aria-hidden="true">
                <CheckOutlined />
              </span>
            ) : null}
            <span className="gonavi-ai-model-bubble-name">{followChatLabel}</span>
          </button>
        ) : null}

        {visibleItems.map((item) => {
          const active = item.id === selectedValue;
          const tooltipTitle = item.name.toLowerCase() !== item.id.toLowerCase() ? item.id : undefined;
          return (
            <Tooltip key={item.id} {...passThroughHintTooltip} title={tooltipTitle}>
              <button
                type="button"
                role="radio"
                aria-checked={active}
                data-completion-model-id={item.id}
                className={`gonavi-ai-model-bubble${active ? ' is-active' : ''}`}
                onClick={() => onChange?.(item.id)}
              >
                {active ? (
                  <span className="gonavi-ai-model-bubble-check" aria-hidden="true">
                    <CheckOutlined />
                  </span>
                ) : null}
                <span className="gonavi-ai-model-bubble-name">{item.name}</span>
                {item.reasoning || item.contextTier || item.multimodal ? (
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
                  </span>
                ) : null}
              </button>
            </Tooltip>
          );
        })}

        {!needle && (hiddenCount > 0 || (expanded && filteredItems.length > DEFAULT_VISIBLE_COMPLETION_BUBBLES)) ? (
          <button
            type="button"
            className={`gonavi-ai-completion-expand-chip${expanded ? ' is-expanded' : ''}`}
            onClick={() => setExpanded((prev) => !prev)}
          >
            <span>
              {expanded
                ? copy('ai_settings.provider.editor.models_collapse')
                : copy('ai_settings.provider.editor.models_expand_all', { count: filteredItems.length })}
            </span>
            <DownOutlined className="gonavi-ai-model-expand-caret" aria-hidden="true" />
          </button>
        ) : null}
      </div>
    </div>
  );
};

export default AIProviderCompletionModelBubbles;
