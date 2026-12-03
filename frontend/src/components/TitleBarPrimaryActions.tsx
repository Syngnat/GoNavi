import React from 'react';
import {
  getShortcutDisplayLabel,
  resolveShortcutBinding,
  type ShortcutOptions,
  type ShortcutPlatform,
} from '../utils/shortcuts';
import {
  DEFAULT_TOOLBAR_CUSTOMIZATION,
  TOP_TOOLBAR_ITEMS,
  hasCustomToolbarOrder,
  isToolbarItemVisible,
  resolveOrderedToolbarIds,
  resolveTopToolbarItemCssOrder,
} from '../utils/toolbarButtonConfig';
import { useStore } from '../store';
import {
  TitlebarDatabaseIcon,
  TitlebarDatabaseLineIcon,
  TitlebarGridIcon,
  TitlebarGridLineIcon,
  TitlebarPlugIcon,
  TitlebarPlugLineIcon,
} from './titlebar/gonaviTitlebarIcons';

const TOP_TOOLBAR_BASE_IDS = TOP_TOOLBAR_ITEMS.map((item) => item.id);

type TitleBarPrimaryShortcutAction = 'newQueryTab' | 'newConnection';

export const resolveTitleBarPrimaryActionShortcut = (
  shortcutOptions: Partial<ShortcutOptions> | null | undefined,
  action: TitleBarPrimaryShortcutAction,
  platform: ShortcutPlatform,
): string | undefined => {
  const binding = resolveShortcutBinding(shortcutOptions, action, platform);
  return binding.enabled && binding.combo
    ? getShortcutDisplayLabel(binding.combo, platform)
    : undefined;
};

interface TitleBarPrimaryActionsProps {
  layoutMode?: 'classic' | 'navicat';
  newQueryLabel: string;
  newConnectionLabel: string;
  newQueryShortcut?: string;
  newConnectionShortcut?: string;
  onNewQuery: () => void;
  onNewConnection: () => void;
  connectionGroupLabel?: string;
  onConnectionGroupManagement?: () => void;
  // 标题栏「图标 + 文字」模式的精简名称；显示与否由样式按模式决定。
  shortLabels?: TitleBarPrimaryShortLabels;
}

export interface TitleBarPrimaryShortLabels {
  newConnection: string;
  newQuery: string;
  connectionGroup: string;
}

const getActionTitle = (label: string, shortcut?: string): string => (
  shortcut ? `${label} · ${shortcut}` : label
);

// 工具条按钮的图标+文字内容。
//
// 图标挂在 `data-titlebar-toolbar-icon` 而不是通用的 `data-titlebar-icon`
// 上：后者是「快捷入口图标」的既有标记，语义不同，混用会让两侧的断言
// 互相干扰。
const renderToolbarActionContent = (
  label: string,
  icon: React.ReactNode,
  shortLabel?: string,
): React.ReactNode => (
  <>
    <span className="gn-titlebar-toolbar-item-icon" data-titlebar-toolbar-icon="true" aria-hidden="true">
      {icon}
    </span>
    <span className={`gn-titlebar-toolbar-item-label${shortLabel ? ' has-short-label' : ''}`}>{label}</span>
    {shortLabel && <span className="gn-titlebar-toolbar-item-short-label" aria-hidden="true">{shortLabel}</span>}
  </>
);

const TitleBarPrimaryActions: React.FC<TitleBarPrimaryActionsProps> = ({
  layoutMode, newQueryLabel,
  newConnectionLabel,
  newQueryShortcut,
  newConnectionShortcut,
  onNewQuery,
  onNewConnection,
  connectionGroupLabel,
  onConnectionGroupManagement,
  shortLabels,
}) => {
  // Navicat 布局用线稿图标；classic 保持原实心图标。
  const configuredLayout = useStore(state => state.appearance?.uiLayoutMode);
  const customization = useStore(state => state.appearance?.topToolbarCustomization) ?? DEFAULT_TOOLBAR_CUSTOMIZATION;
  const navicatLayout = (layoutMode ?? configuredLayout) === 'navicat';
  const PlugIcon = navicatLayout ? TitlebarPlugLineIcon : TitlebarPlugIcon;
  const QueryIcon = navicatLayout ? TitlebarGridLineIcon : TitlebarGridIcon;
  const GroupIcon = navicatLayout ? TitlebarDatabaseLineIcon : TitlebarDatabaseIcon;

  const customOrdered = hasCustomToolbarOrder(customization);
  const resolvedOrder = customOrdered
    ? resolveOrderedToolbarIds([...TOP_TOOLBAR_BASE_IDS, ...customization.order], customization)
    : [];

  const definitions: Array<{
    id: 'create-connection' | 'connection-groups' | 'new-query';
    label: string;
    title: string;
    shortLabel?: string;
    icon: React.ReactNode;
    dataAttr: Record<string, string>;
    onClick: () => void;
  }> = [
    {
      id: 'create-connection',
      label: newConnectionLabel,
      title: getActionTitle(newConnectionLabel, newConnectionShortcut),
      shortLabel: shortLabels?.newConnection,
      icon: <PlugIcon size="100%" />,
      dataAttr: { 'data-gonavi-create-connection-action': 'true' },
      onClick: onNewConnection,
    },
    ...(connectionGroupLabel && onConnectionGroupManagement
      ? [{
          id: 'connection-groups' as const,
          label: connectionGroupLabel,
          title: connectionGroupLabel,
          shortLabel: shortLabels?.connectionGroup,
          icon: <GroupIcon size="100%" />,
          dataAttr: { 'data-gonavi-connection-group-management-action': 'true' },
          onClick: onConnectionGroupManagement,
        }]
      : []),
    {
      id: 'new-query',
      label: newQueryLabel,
      title: getActionTitle(newQueryLabel, newQueryShortcut),
      shortLabel: shortLabels?.newQuery,
      icon: <QueryIcon size="100%" />,
      dataAttr: { 'data-gonavi-new-query-action': 'true' },
      onClick: onNewQuery,
    },
  ];

  const visibleItems = definitions.filter((item) => isToolbarItemVisible(item.id, customization));
  if (visibleItems.length === 0) {
    return null;
  }

  const orderedItems = customOrdered
    ? [...visibleItems].sort(
        (left, right) => resolveTopToolbarItemCssOrder(left.id, resolvedOrder) - resolveTopToolbarItemCssOrder(right.id, resolvedOrder),
      )
    : visibleItems;

  return (
    <div
      className="gonavi-titlebar-primary-actions"
      data-titlebar-primary-actions="true"
      data-no-titlebar-toggle="true"
      onDoubleClick={(event) => event.stopPropagation()}
    >
      {/* Connection precedes query by default, matching the application toolbar. */}
      {orderedItems.map((item) => (
        <button
          key={item.id}
          type="button"
          className="gonavi-titlebar-primary-action"
          aria-label={item.label}
          title={item.title}
          style={customOrdered ? { order: resolveTopToolbarItemCssOrder(item.id, resolvedOrder) } : undefined}
          {...item.dataAttr}
          onClick={item.onClick}
        >
          {renderToolbarActionContent(item.label, item.icon, item.shortLabel)}
        </button>
      ))}
    </div>
  );
};

export default TitleBarPrimaryActions;
