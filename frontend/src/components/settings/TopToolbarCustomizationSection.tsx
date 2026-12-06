import { useEffect, useMemo, useState } from 'react';
import { useOptionalI18n } from '../../i18n/provider';
import { t as defaultTranslate } from '../../i18n';
import { pluginAPI } from '../../plugins/api';
import { useStore } from '../../store';
import { isWebRuntime } from '../../utils/browserFileTransfer';
import {
  DEFAULT_TOOLBAR_CUSTOMIZATION,
  TOP_TOOLBAR_ITEMS,
  TOP_TOOLBAR_PLUGIN_ID_PREFIX,
  isCustomizableTopToolbarPluginId,
} from '../../utils/toolbarButtonConfig';
import ToolbarCustomizationPanel, {
  type ToolbarCustomizationItem,
} from './ToolbarCustomizationPanel';

export default function TopToolbarCustomizationSection() {
  const t = useOptionalI18n()?.t ?? defaultTranslate;
  const customization = useStore(
    (state) => state.appearance?.topToolbarCustomization ?? DEFAULT_TOOLBAR_CUSTOMIZATION,
  );
  const uiLayoutMode = useStore((state) => state.appearance?.uiLayoutMode ?? 'classic');
  const setAppearance = useStore((state) => state.setAppearance);
  const [pluginItems, setPluginItems] = useState<ToolbarCustomizationItem[]>([]);

  useEffect(() => {
    let alive = true;
    const loadPluginTools = async () => {
      try {
        const plugins = await pluginAPI.list();
        if (!alive || !Array.isArray(plugins)) return;
        const web = isWebRuntime();
        const nextItems: ToolbarCustomizationItem[] = [];
        for (const plugin of plugins) {
          if (!plugin.desiredEnabled || plugin.state !== 'running') continue;
          const navEntries = (plugin.manifest.contributes?.navigation ?? [])
            .filter((entry) => entry.location === 'tools');
          const hasTarget = navEntries.some((entry) => {
            if ((entry.target ?? 'page') === 'window') {
              return Boolean(plugin.manifest.window) && !web;
            }
            return Boolean(
              plugin.manifest.contributes?.pages?.some(
                (page) => (
                  page.id === entry.page
                  && page.id.trim().length > 0
                  && (Boolean(page.html?.source) || page.body !== undefined)
                ),
              ),
            );
          });
          if (!hasTarget) continue;
          const id = `${TOP_TOOLBAR_PLUGIN_ID_PREFIX}${plugin.manifest.id}`;
          if (!isCustomizableTopToolbarPluginId(id)) continue;
          nextItems.push({
            id,
            label: plugin.manifest.name || plugin.manifest.id,
            groupLabel: t('settings.toolbar_customization.group.plugins'),
            badge: t('settings.toolbar_customization.badge.plugin'),
            badgeTone: 'plugin',
          });
        }
        setPluginItems(nextItems);
      } catch {
        // Ignore when Wails runtime / plugin host is unavailable (e.g. unit tests).
      }
    };
    void loadPluginTools();
    return () => {
      alive = false;
    };
  }, [t]);

  const items = useMemo<ToolbarCustomizationItem[]>(() => [
    ...TOP_TOOLBAR_ITEMS.map((item) => ({
      id: item.id,
      label: t(item.labelKey),
      groupLabel: t(`settings.toolbar_customization.group.${item.group}`),
      badge: item.layoutScope === 'navicat'
        ? t('settings.toolbar_customization.badge.navicat_only')
        : item.layoutScope === 'classic'
          ? t('settings.toolbar_customization.badge.classic_only')
          : undefined,
      badgeTone: item.layoutScope ? ('scope' as const) : undefined,
      muted: Boolean(item.layoutScope && item.layoutScope !== uiLayoutMode),
    })),
    ...pluginItems,
  ], [pluginItems, t, uiLayoutMode]);

  return (
    <section
      className="gn-preference-section"
      aria-label={t('settings.toolbar_customization.top.title')}
      data-toolbar-customization="top"
    >
      <h3>{t('settings.toolbar_customization.top.title')}</h3>
      <p className="gn-toolbar-custom-description">
        {t('settings.toolbar_customization.top.description')}
      </p>
      <ToolbarCustomizationPanel
        items={items}
        customization={customization}
        onChange={(next) => setAppearance({ topToolbarCustomization: next })}
        testId="top-toolbar-customization-panel"
      />
    </section>
  );
}
