import { useMemo } from 'react';
import { useOptionalI18n } from '../../i18n/provider';
import { t as defaultTranslate } from '../../i18n';
import { useStore } from '../../store';
import {
  DEFAULT_TOOLBAR_CUSTOMIZATION,
  QUERY_TOOLBAR_ITEMS,
  QUERY_TOOLBAR_LOCKED_IDS,
} from '../../utils/toolbarButtonConfig';
import ToolbarCustomizationPanel, {
  type ToolbarCustomizationItem,
} from './ToolbarCustomizationPanel';

export default function QueryToolbarCustomizationSection() {
  const t = useOptionalI18n()?.t ?? defaultTranslate;
  const customization = useStore(
    (state) => state.appearance?.queryToolbarCustomization ?? DEFAULT_TOOLBAR_CUSTOMIZATION,
  );
  const setAppearance = useStore((state) => state.setAppearance);

  const items = useMemo<ToolbarCustomizationItem[]>(() => (
    QUERY_TOOLBAR_ITEMS.map((item) => ({
      id: item.id,
      label: t(item.labelKey),
      locked: item.locked,
      badge: item.locked
        ? t('settings.toolbar_customization.badge.locked')
        : item.modeScope === 'sql-only'
          ? t('settings.toolbar_customization.badge.sql_only')
          : undefined,
      badgeTone: item.locked ? ('locked' as const) : item.modeScope ? ('scope' as const) : undefined,
    }))
  ), [t]);

  return (
    <div data-toolbar-customization="query">
      <ToolbarCustomizationPanel
        items={items}
        customization={customization}
        lockedIds={QUERY_TOOLBAR_LOCKED_IDS}
        onChange={(next) => setAppearance({ queryToolbarCustomization: next })}
        testId="query-toolbar-customization-panel"
      />
    </div>
  );
}
