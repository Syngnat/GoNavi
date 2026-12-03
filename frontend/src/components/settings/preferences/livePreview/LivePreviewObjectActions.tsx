import { useOptionalI18n } from '../../../../i18n/provider';
import { t as defaultTranslate } from '../../../../i18n';
import { useStore } from '../../../../store';
import {
  DEFAULT_TOOLBAR_CUSTOMIZATION,
  TOP_TOOLBAR_ITEMS,
  hasCustomToolbarOrder,
  isToolbarItemVisible,
  resolveOrderedToolbarIds,
  resolveTopToolbarItemCssOrder,
  type ToolbarCustomization,
} from '../../../../utils/toolbarButtonConfig';
import WorkbenchToolbarObjectActions, { type WorkbenchToolbarObjectActionItem } from '../../../../appShell/layout/WorkbenchToolbarObjectActions';
import {
  TitlebarTableIcon, TitlebarViewIcon, TitlebarFunctionIcon, TitlebarEventIcon,
  TitlebarSavedQueryIcon, TitlebarBackupIcon, TitlebarOpenTableIcon, TitlebarDesignTableIcon,
  TitlebarImportIcon, TitlebarExportIcon, TitlebarErModelIcon, TitlebarExternalSqlIcon,
} from '../../../titlebar/gonaviTitlebarObjectIcons';

const TOP_TOOLBAR_BASE_IDS = TOP_TOOLBAR_ITEMS.map((item) => item.id);

const LIVE_PREVIEW_OBJECT_DEFINITIONS = [
  ['tables', 'tables', TitlebarTableIcon],
  ['views', 'views', TitlebarViewIcon],
  ['functions', 'routines', TitlebarFunctionIcon],
  ['events', 'events', TitlebarEventIcon],
  ['saved_queries', 'saved-queries', TitlebarSavedQueryIcon],
  ['backup', 'backup', TitlebarBackupIcon],
  ['open_table', 'more', TitlebarOpenTableIcon],
  ['design_table', 'more', TitlebarDesignTableIcon],
  ['import_wizard', 'more', TitlebarImportIcon],
  ['export_wizard', 'more', TitlebarExportIcon],
  ['model', 'more', TitlebarErModelIcon],
  ['external_sql', 'more', TitlebarExternalSqlIcon],
] as const;

export function hasVisibleLivePreviewObjectActions(customization: ToolbarCustomization): boolean {
  return LIVE_PREVIEW_OBJECT_DEFINITIONS.some(([, toolbarId]) => isToolbarItemVisible(toolbarId, customization));
}

type Props = { onOpenTable: () => void; onLocalAction: () => void };
export function LivePreviewObjectActions({ onOpenTable, onLocalAction }: Props) {
  const t = useOptionalI18n()?.t ?? defaultTranslate;
  const customization = useStore((state) => state.appearance?.topToolbarCustomization) ?? DEFAULT_TOOLBAR_CUSTOMIZATION;
  const customOrdered = hasCustomToolbarOrder(customization);
  const resolvedOrder = customOrdered
    ? resolveOrderedToolbarIds([...TOP_TOOLBAR_BASE_IDS, ...customization.order], customization)
    : [];

  const visibleDefinitions = LIVE_PREVIEW_OBJECT_DEFINITIONS.filter(([, toolbarId]) => (
    isToolbarItemVisible(toolbarId, customization)
  ));
  if (visibleDefinitions.length === 0) {
    return null;
  }

  if (customOrdered) {
    const items: WorkbenchToolbarObjectActionItem[] = visibleDefinitions
      .map(([key, toolbarId, Icon], index) => {
        const label = t(`workbench.toolbar.${key}`);
        const cssOrder = resolveTopToolbarItemCssOrder(toolbarId, resolvedOrder);
        return {
          sortOrder: cssOrder,
          index,
          item: {
            type: 'button' as const,
            key,
            label,
            title: label,
            icon: <Icon size="100%" />,
            disabled: false,
            order: cssOrder,
            onClick: key === 'open_table' || key === 'tables' ? onOpenTable : onLocalAction,
          },
        };
      })
      .sort((left, right) => left.sortOrder - right.sortOrder || left.index - right.index)
      .map((entry) => entry.item);
    return <WorkbenchToolbarObjectActions items={items} />;
  }

  let hasPreviousButton = false;
  const items = visibleDefinitions.flatMap(([key, , Icon]): WorkbenchToolbarObjectActionItem[] => {
    const label = t(`workbench.toolbar.${key}`);
    const button: WorkbenchToolbarObjectActionItem = {
      type: 'button',
      key,
      label,
      title: label,
      icon: <Icon size="100%" />,
      disabled: false,
      onClick: key === 'open_table' || key === 'tables' ? onOpenTable : onLocalAction,
    };
    const needsDivider = hasPreviousButton && ['open_table', 'import_wizard', 'model', 'external_sql'].includes(key);
    hasPreviousButton = true;
    return needsDivider ? [{ type: 'divider', key: `divider-${key}` }, button] : [button];
  });
  return <WorkbenchToolbarObjectActions items={items} />;
}
