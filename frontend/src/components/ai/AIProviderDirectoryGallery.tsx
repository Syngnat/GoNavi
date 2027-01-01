import React, { useMemo, useState } from 'react';
import { Input } from 'antd';
import {
  CheckOutlined,
  CopyOutlined,
  ExportOutlined,
  PlusOutlined,
  SearchOutlined,
  SyncOutlined,
} from '@ant-design/icons';

import AIProviderLogo from './AIProviderLogo';
import type { PluginPresetOption } from './AIProviderPresetSelect';
import './AIProviderDirectoryGallery.css';

export interface DirectoryPresetItem {
  key: string;
  label: string;
  desc?: string;
}

export interface DirectoryPartnerItem {
  key: string;
  label: string;
  logoSrc: string;
  url: string;
  baseUrl: string;
  endpointDisplay: string;
  benefit: string;
  description: string;
  promoCode?: string;
}

type CopyFn = (key: string, params?: Record<string, string | number>) => string;

export interface AIProviderDirectoryGalleryProps {
  presets: readonly DirectoryPresetItem[];
  canSelect: (preset: DirectoryPresetItem) => boolean;
  partners: readonly DirectoryPartnerItem[];
  pluginPresets: readonly PluginPresetOption[];
  configuredPluginTypes?: ReadonlySet<string>;
  onRefreshPlugins?: () => void;
  pluginsRefreshing?: boolean;
  disabled?: boolean;
  dark?: boolean;
  copy: CopyFn;
  onSelectPreset: (presetKey: string) => void;
  onCopyPartnerCode?: (code: string) => Promise<void>;
  onApplyPartnerBaseUrl?: (baseUrl: string, label: string) => void | Promise<void>;
  onOpenPartner?: (url: string) => void;
}

interface SponsorCardProps {
  partner: DirectoryPartnerItem;
  index: number;
  disabled?: boolean;
  copy: CopyFn;
  copiedKey: string;
  copyErrorKey: string;
  onCopyCode: (partner: DirectoryPartnerItem) => void;
  onApplyBaseUrl?: (baseUrl: string, label: string) => void | Promise<void>;
  onOpenPartner?: (url: string) => void;
}

const SponsorSpotlightCard: React.FC<SponsorCardProps> = ({
  partner,
  index,
  disabled,
  copy,
  copiedKey,
  copyErrorKey,
  onCopyCode,
  onApplyBaseUrl,
  onOpenPartner,
}) => {
  const promoCode = (partner.promoCode ?? '').trim();
  const isCopied = copiedKey === partner.key;
  const isCopyError = copyErrorKey === partner.key;

  return (
    <article
      className="gonavi-ai-dir-sponsor-card"
      data-sponsor-card={partner.key}
      style={{ '--gn-stagger-index': index } as React.CSSProperties}
    >
      <div className="gonavi-ai-dir-sponsor-top">
        <span className="gonavi-ai-dir-sponsor-logo" aria-hidden="true">
          <img src={partner.logoSrc} alt="" />
        </span>
        <div className="gonavi-ai-dir-sponsor-head">
          <div className="gonavi-ai-dir-sponsor-title-row">
            <h3 className="gonavi-ai-dir-sponsor-name" title={partner.label}>{partner.label}</h3>
            <span className="gonavi-ai-dir-sponsor-badge" title={partner.benefit}>
              <span className="gonavi-ai-dir-sponsor-badge-text">{partner.benefit}</span>
            </span>
          </div>
          <p className="gonavi-ai-dir-sponsor-desc" title={partner.description}>{partner.description}</p>
        </div>
      </div>

      <div className="gonavi-ai-dir-sponsor-foot">
        {promoCode ? (
          <button
            type="button"
            className={`gonavi-ai-dir-sponsor-meta-btn${isCopied ? ' is-copied' : ''}${isCopyError ? ' is-error' : ''}`}
            disabled={disabled}
            title={`${copy('ai_settings.provider.partner.promo_label')}: ${promoCode}`}
            onClick={() => onCopyCode(partner)}
          >
            <code>{promoCode}</code>
            <span className="gonavi-ai-dir-sponsor-meta-icon" aria-hidden="true">
              {isCopied ? <CheckOutlined /> : <CopyOutlined />}
            </span>
            {isCopied && (
              <span className="gonavi-ai-dir-sponsor-meta-state">
                {copy('ai_settings.provider.directory.promo_copied')}
              </span>
            )}
          </button>
        ) : (
          <span className="gonavi-ai-dir-sponsor-endpoint" title={partner.baseUrl}>
            <code>{partner.endpointDisplay}</code>
          </span>
        )}
        <div className="gonavi-ai-dir-sponsor-actions">
          <button
            type="button"
            className="gonavi-ai-dir-btn is-secondary"
            disabled={disabled}
            onClick={() => onOpenPartner?.(partner.url)}
          >
            <span>{copy('ai_settings.provider.directory.sponsor_visit_action')}</span>
            <ExportOutlined aria-hidden="true" />
          </button>
          <button
            type="button"
            className="gonavi-ai-dir-btn is-primary"
            disabled={disabled}
            onClick={() => { void onApplyBaseUrl?.(partner.baseUrl, partner.label); }}
          >
            <span>{copy('ai_settings.provider.directory.sponsor_apply_action')}</span>
          </button>
        </div>
      </div>
    </article>
  );
};

const AIProviderDirectoryGallery: React.FC<AIProviderDirectoryGalleryProps> = ({
  presets,
  canSelect,
  partners,
  pluginPresets,
  configuredPluginTypes,
  onRefreshPlugins,
  pluginsRefreshing,
  disabled,
  dark,
  copy,
  onSelectPreset,
  onCopyPartnerCode,
  onApplyPartnerBaseUrl,
  onOpenPartner,
}) => {
  const [query, setQuery] = useState('');
  const [copiedKey, setCopiedKey] = useState('');
  const [copyErrorKey, setCopyErrorKey] = useState('');
  const normalizedQuery = query.trim().toLowerCase();

  const visiblePartners = useMemo(() => partners.filter((partner) => (
    !normalizedQuery
    || partner.label.toLowerCase().includes(normalizedQuery)
    || partner.benefit.toLowerCase().includes(normalizedQuery)
    || partner.description.toLowerCase().includes(normalizedQuery)
    || partner.endpointDisplay.toLowerCase().includes(normalizedQuery)
  )), [partners, normalizedQuery]);

  const visiblePlugins = useMemo(() => pluginPresets.filter((preset) => (
    !normalizedQuery
    || preset.label.toLowerCase().includes(normalizedQuery)
    || preset.key.toLowerCase().includes(normalizedQuery)
    || (preset.detail ?? '').toLowerCase().includes(normalizedQuery)
  )), [pluginPresets, normalizedQuery]);

  const visiblePresets = useMemo(() => presets.filter((preset) => (
    !normalizedQuery
    || preset.label.toLowerCase().includes(normalizedQuery)
    || preset.key.toLowerCase().includes(normalizedQuery)
    || (preset.desc ?? '').toLowerCase().includes(normalizedQuery)
  )), [presets, normalizedQuery]);

  const hasCustomPreset = useMemo(
    () => presets.some((preset) => preset.key === 'custom' && canSelect(preset)),
    [presets, canSelect],
  );

  const handleCopyCode = async (partner: DirectoryPartnerItem) => {
    const code = (partner.promoCode ?? '').trim();
    if (!code) return;
    setCopyErrorKey('');
    try {
      if (!onCopyPartnerCode) throw new Error('copy unavailable');
      await onCopyPartnerCode(code);
      setCopiedKey(partner.key);
      window.setTimeout(() => {
        setCopiedKey((current) => (current === partner.key ? '' : current));
      }, 1800);
    } catch {
      setCopiedKey('');
      setCopyErrorKey(partner.key);
    }
  };

  const hasAnyResult = visiblePartners.length > 0 || visiblePlugins.length > 0 || visiblePresets.length > 0;

  return (
    <div className="gonavi-ai-dir-gallery" data-testid="ai-provider-directory-gallery">
      <header className="gonavi-ai-dir-header">
        <div className="gonavi-ai-dir-heading">
          <h2 className="gonavi-ai-dir-title">{copy('ai_settings.provider.directory.title')}</h2>
          <p className="gonavi-ai-dir-subtitle">{copy('ai_settings.provider.directory.subtitle')}</p>
        </div>
        <div className="gonavi-ai-dir-toolbar">
          <Input
            className="gonavi-ai-dir-search"
            size="middle"
            allowClear
            prefix={<SearchOutlined />}
            value={query}
            placeholder={copy('ai_settings.provider.directory.search_placeholder')}
            aria-label={copy('ai_settings.provider.directory.search_placeholder')}
            onChange={(event) => setQuery(event.target.value)}
          />
          {hasCustomPreset && (
            <button
              type="button"
              className="gonavi-ai-dir-btn is-primary"
              disabled={disabled}
              data-testid="ai-provider-directory-custom"
              onClick={() => onSelectPreset('custom')}
            >
              <PlusOutlined aria-hidden="true" />
              <span>{copy('ai_settings.provider.directory.custom_action')}</span>
            </button>
          )}
        </div>
      </header>

      {!hasAnyResult && (
        <div className="gonavi-ai-dir-empty" role="status">
          {copy('ai_settings.provider.no_matches')}
        </div>
      )}

      {visiblePartners.length > 0 && (
        <section className="gonavi-ai-dir-section" aria-label={copy('ai_settings.provider.directory.sponsors_title')}>
          <div className="gonavi-ai-dir-section-head">
            <span className="gonavi-ai-dir-section-title">{copy('ai_settings.provider.directory.sponsors_title')}</span>
            <span className="gonavi-ai-dir-section-pill">{copy('ai_settings.provider.directory.sponsors_badge')}</span>
          </div>
          <div className="gonavi-ai-dir-sponsor-grid">
            {visiblePartners.map((partner, index) => (
              <SponsorSpotlightCard
                key={partner.key}
                partner={partner}
                index={index}
                disabled={disabled}
                copy={copy}
                copiedKey={copiedKey}
                copyErrorKey={copyErrorKey}
                onCopyCode={(target) => { void handleCopyCode(target); }}
                onApplyBaseUrl={onApplyPartnerBaseUrl}
                onOpenPartner={onOpenPartner}
              />
            ))}
          </div>
        </section>
      )}

      {visiblePlugins.length > 0 && (
        <section className="gonavi-ai-dir-section" aria-label={copy('ai_settings.provider.directory.plugins_title')}>
          <div className="gonavi-ai-dir-section-head">
            <span className="gonavi-ai-dir-section-title">{copy('ai_settings.provider.directory.plugins_title')}</span>
            <div className="gonavi-ai-dir-section-meta">
              <span className="gonavi-ai-dir-section-pill">{copy('ai_settings.provider.directory.plugins_badge')}</span>
              {onRefreshPlugins && (
                <button
                  type="button"
                  className="gonavi-ai-dir-section-refresh"
                  disabled={disabled || pluginsRefreshing}
                  title={copy('plugin.action.refresh')}
                  aria-label={copy('plugin.action.refresh')}
                  onClick={onRefreshPlugins}
                >
                  <SyncOutlined spin={Boolean(pluginsRefreshing)} aria-hidden="true" />
                  <span>{copy('plugin.action.refresh')}</span>
                </button>
              )}
            </div>
          </div>
          <div className="gonavi-ai-dir-plugin-grid">
            {visiblePlugins.map((preset, index) => (
              <div
                key={preset.key}
                className={`gonavi-ai-dir-plugin-card${preset.available ? '' : ' is-unavailable'}`}
                data-dir-plugin={preset.key}
                style={{ '--gn-stagger-index': index } as React.CSSProperties}
              >
                <span className="gonavi-ai-dir-plugin-icon" aria-hidden="true">
                  <AIProviderLogo presetKey={preset.key} label={preset.label} iconPath={preset.iconSrc} dark={dark} />
                </span>
                <div className="gonavi-ai-dir-plugin-copy">
                  <span className="gonavi-ai-dir-plugin-name" title={preset.label}>{preset.label}</span>
                  {preset.detail && (
                    <span className="gonavi-ai-dir-plugin-detail" title={preset.detail}>
                      {preset.detail}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  className="gonavi-ai-dir-btn is-secondary"
                  disabled={disabled || !preset.available}
                  onClick={() => onSelectPreset(preset.key)}
                >
                  <span>
                    {preset.available
                      ? copy(
                        configuredPluginTypes?.has(preset.key)
                          ? 'ai_settings.provider.action.edit'
                          : 'ai_settings.provider.directory.plugin_use_action',
                      )
                      : copy('plugin.ai_provider.unavailable')}
                  </span>
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {visiblePresets.length > 0 && (
        <section className="gonavi-ai-dir-section" aria-label={copy('ai_settings.provider.builtin')}>
          <div className="gonavi-ai-dir-section-head">
            <span className="gonavi-ai-dir-section-title">{copy('ai_settings.provider.builtin')}</span>
            <span className="gonavi-ai-dir-section-pill">
              {copy('ai_settings.provider.directory.builtin_count', { count: visiblePresets.length })}
            </span>
          </div>
          <div className="gonavi-ai-dir-builtin-grid">
            {visiblePresets.map((preset, index) => {
              const selectable = canSelect(preset);
              return (
                <button
                  key={preset.key}
                  type="button"
                  className="gonavi-ai-dir-builtin-card"
                  data-dir-preset={preset.key}
                  disabled={disabled || !selectable}
                  title={preset.desc ? `${preset.label} · ${preset.desc}` : preset.label}
                  style={{ '--gn-stagger-index': Math.min(index, 12) } as React.CSSProperties}
                  onClick={() => onSelectPreset(preset.key)}
                >
                  <span className="gonavi-ai-dir-builtin-icon" aria-hidden="true">
                    <AIProviderLogo presetKey={preset.key} label={preset.label} dark={dark} />
                  </span>
                  <span className="gonavi-ai-dir-builtin-name">{preset.label}</span>
                  {preset.desc && <span className="gonavi-ai-dir-builtin-desc">{preset.desc}</span>}
                </button>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};

export default AIProviderDirectoryGallery;
