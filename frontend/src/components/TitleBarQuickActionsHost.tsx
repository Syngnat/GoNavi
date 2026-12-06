import { useLayoutEffect, useReducer } from 'react';
import { createPortal } from 'react-dom';

import { useOptionalI18n } from '../i18n/provider';
import { useStore } from '../store';
import {
  DEFAULT_TOOLBAR_CUSTOMIZATION,
  TOP_TOOLBAR_ITEMS,
  hasCustomToolbarOrder,
  isCustomizableTopToolbarPluginId,
  isToolbarItemVisible,
  resolveOrderedToolbarIds,
  resolveTopToolbarItemCssOrder,
} from '../utils/toolbarButtonConfig';
import TitleBarQuickActions, { type TitleBarQuickAction } from './TitleBarQuickActions';
import { TITLEBAR_AFTER_AI_ACTIONS_SLOT_ID, TITLEBAR_QUICK_ACTIONS_SLOT_ID } from './titlebar/TitleBarActionRow';
import { resolveTitlebarQuickActionShortLabel } from './titlebar/titlebarShortLabels';

interface TitleBarQuickActionsHostProps {
  label: string;
  actions: TitleBarQuickAction[];
  trailingActions?: TitleBarQuickAction[];
}

const ABOUT_SLOT_ID = 'gonavi-titlebar-about-action';
const TOP_TOOLBAR_BASE_IDS = TOP_TOOLBAR_ITEMS.map((item) => item.id);
const PRIMARY_AND_AI_IDS = TOP_TOOLBAR_ITEMS
  .filter((item) => item.group === 'primary' || item.group === 'ai')
  .map((item) => item.id);
const OBJECT_IDS = TOP_TOOLBAR_ITEMS
  .filter((item) => item.group === 'objects')
  .map((item) => item.id);
const NON_HIDEABLE_PLUGIN_FALLBACK_KEYS = new Set(['plugin-window-failure', 'plugin-window-retry']);

const findSlot = (id: string): HTMLElement | null => (
  typeof document === 'undefined' ? null : document.getElementById(id)
);

// 工具入口和「关于」分开放，标题栏才能把「视图」插在「关于」前面。
// 插槽在渲染期按 id 查找，但「功能入口位置」切换时插槽会在工具条与标题栏之间重建：
// 渲染期拿到的是即将卸载的旧节点，首次挂载时插槽也可能尚未进入 DOM。
// 因此订阅该设置保证与 App 同批重渲染，并在提交后复查，插槽换新就补渲染一次。
export default function TitleBarQuickActionsHost({
  label,
  actions: sourceActions,
  trailingActions: sourceTrailingActions,
}: TitleBarQuickActionsHostProps) {
  const placement = useStore((state) => state.appearance?.titlebarActionsPlacement);
  const uiLayoutMode = useStore((state) => state.appearance?.uiLayoutMode) ?? 'navicat';
  const customization = useStore((state) => state.appearance?.topToolbarCustomization) ?? DEFAULT_TOOLBAR_CUSTOMIZATION;
  const t = useOptionalI18n()?.t;
  // 只有内联到标题栏时才可能用到精简名称，工具条保持原有结构。
  const withShortLabels = (items: TitleBarQuickAction[] | undefined) => (
    placement === 'titlebar' && t && items
      ? items.map((item) => ({ ...item, shortLabel: resolveTitlebarQuickActionShortLabel(item.key, t) }))
      : items
  );
  const actions = (withShortLabels(sourceActions) ?? []).filter((action) => (
    NON_HIDEABLE_PLUGIN_FALLBACK_KEYS.has(action.key) || isToolbarItemVisible(action.key, customization)
  ));
  const rawTrailingActions = withShortLabels(sourceTrailingActions);
  const [, refreshSlots] = useReducer((count: number) => count + 1, 0);
  const quickTarget = findSlot(TITLEBAR_QUICK_ACTIONS_SLOT_ID);
  const aboutTarget = findSlot(ABOUT_SLOT_ID);
  const afterAITarget = findSlot(TITLEBAR_AFTER_AI_ACTIONS_SLOT_ID);
  useLayoutEffect(() => {
    if (findSlot(TITLEBAR_QUICK_ACTIONS_SLOT_ID) !== quickTarget || findSlot(ABOUT_SLOT_ID) !== aboutTarget ||
      findSlot(TITLEBAR_AFTER_AI_ACTIONS_SLOT_ID) !== afterAITarget) {
      refreshSlots();
    }
  });
  if (!quickTarget) {
    return null;
  }

  const customOrdered = hasCustomToolbarOrder(customization);
  const pluginIds = actions
    .filter((action) => isCustomizableTopToolbarPluginId(action.key))
    .map((action) => action.key);
  const resolvedOrder = customOrdered
    ? resolveOrderedToolbarIds([...TOP_TOOLBAR_BASE_IDS, ...customization.order, ...pluginIds], customization)
    : [];

  const rawBeforeAI = afterAITarget ? actions.filter((action) => !action.afterAI) : actions;
  const rawAfterAI = afterAITarget
    ? actions.filter((action) => action.afterAI && action.priority !== 'secondary')
    : [];

  let beforeAI: TitleBarQuickAction[];
  let afterAI: TitleBarQuickAction[];

  if (customOrdered) {
    const applyOrder = (items: TitleBarQuickAction[]) => [...items]
      .sort(
        (left, right) => resolveTopToolbarItemCssOrder(left.key, resolvedOrder) - resolveTopToolbarItemCssOrder(right.key, resolvedOrder),
      )
      .map((action) => ({
        ...action,
        dividerBefore: false,
        order: resolveTopToolbarItemCssOrder(action.key, resolvedOrder),
      }));
    beforeAI = applyOrder(rawBeforeAI);
    afterAI = applyOrder(rawAfterAI);
  } else {
    let seenBeforePrimary = false;
    beforeAI = rawBeforeAI.map((action) => {
      const isPrimary = action.priority !== 'secondary';
      const dividerBefore = Boolean(action.dividerBefore && seenBeforePrimary);
      if (isPrimary) {
        seenBeforePrimary = true;
      }
      return action.dividerBefore ? { ...action, dividerBefore } : action;
    });
    const hasVisibleNonPluginBefore = beforeAI.some((action) => action.priority !== 'secondary')
      || PRIMARY_AND_AI_IDS.some((id) => isToolbarItemVisible(id, customization))
      || (uiLayoutMode === 'navicat' && placement !== 'titlebar' && OBJECT_IDS.some((id) => isToolbarItemVisible(id, customization)));
    afterAI = rawAfterAI.map((action, index) => ({
      ...action,
      dividerBefore: index === 0 && hasVisibleNonPluginBefore,
    }));
  }

  const trailingActions = customOrdered && rawTrailingActions
    ? rawTrailingActions.map((action) => ({ ...action, order: 999 }))
    : rawTrailingActions;

  const separateTrailing = !!aboutTarget && !!trailingActions?.length;
  return (
    <>
      {createPortal(
        <TitleBarQuickActions label={label} actions={beforeAI} trailingActions={separateTrailing ? undefined : trailingActions} />,
        quickTarget,
      )}
      {afterAITarget && afterAI.length > 0 && createPortal(
        <TitleBarQuickActions label={label} actions={afterAI} />,
        afterAITarget,
      )}
      {separateTrailing && createPortal(
        <TitleBarQuickActions label={label} actions={trailingActions!} />,
        aboutTarget!,
      )}
    </>
  );
}
