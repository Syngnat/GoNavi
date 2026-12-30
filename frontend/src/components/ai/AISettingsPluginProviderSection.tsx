import { useMemo } from 'react';
import type { PluginPresetOption } from './AIProviderPresetSelect';
import AISettingsProvidersSection, { type AISettingsProvidersSectionProps } from './AISettingsProvidersSection';
import { isPluginAIProviderNamespace } from '../../plugins/aiProvider/identity';
import { usePluginProviderCatalog } from '../../plugins/aiProvider/context';
import { useOptionalI18n } from '../../i18n/provider';
import { t as translate } from '../../i18n';
import { AIPluginProviderEditor } from './AIPluginProviderEditor';
import './AIPluginProvider.css';

export default function AISettingsPluginProviderSection(props: AISettingsProvidersSectionProps) {
  const t = useOptionalI18n()?.t ?? translate;
  const activeType = props.editingProvider?.type || props.watchedPresetKey;
  const plugin = isPluginAIProviderNamespace(activeType);
  const catalog = usePluginProviderCatalog();
  const pluginPresets = useMemo<PluginPresetOption[]>(() => {
    const items = catalog?.items ?? [];
    const nameCounts = new Map<string, number>();
    for (const item of items) {
      const normalized = item.name.trim().toLowerCase();
      nameCounts.set(normalized, (nameCounts.get(normalized) ?? 0) + 1);
    }
    return items.map((item) => {
      const normalized = item.name.trim().toLowerCase();
      const duplicateName = (nameCounts.get(normalized) ?? 0) > 1;
      const summaryParts: string[] = [];
      if (item.version) summaryParts.push(`v${item.version}`);
      if (item.models.length > 0) summaryParts.push(t('plugin.ai_provider.model_count', { count: item.models.length }));
      if (item.supportsTools) summaryParts.push(t('plugin.ai_provider.tools_supported'));
      const detail = item.available
        ? (summaryParts.join(' · ') || t('plugin.ai_provider.label'))
        : (item.reason || t('plugin.ai_provider.unavailable'));
      return {
        key: item.type,
        label: duplicateName ? `${item.name} (${item.pluginId})` : item.name,
        available: item.available,
        iconSrc: item.icon,
        detail,
      };
    });
  }, [catalog?.items, t]);
  if (props.isEditing && plugin) return <AIPluginProviderEditor {...props} />;
  return <div className="gn-plugin-provider-section"><div className="gn-plugin-provider-builtin">
    <AISettingsProvidersSection
      {...props}
      pluginPresets={pluginPresets}
      onRefreshPluginProviders={catalog ? () => { void catalog.refresh(); } : undefined}
      pluginProvidersLoading={Boolean(catalog?.loading)}
      providers={props.providers}
    />
  </div></div>;
}
