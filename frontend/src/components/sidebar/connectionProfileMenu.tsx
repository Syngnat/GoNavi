import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckSquareOutlined,
  ControlOutlined,
  RightOutlined,
  SwapOutlined,
  UserOutlined,
} from '@ant-design/icons';
import type { MenuProps } from 'antd';
import type { SavedConnection } from '../../types';
import { t } from '../../i18n';
import {
  buildConnectionProfileMenuOptions,
  DEFAULT_CONNECTION_PROFILE_ID,
  getActiveConnectionProfileBadge,
} from '../../utils/connectionProfiles';
import { APP_POPUP_Z_INDEX } from '../../utils/overlayZIndex';
import {
  V2TableContextMenuItem,
  type V2TableContextMenuItemConfig,
} from '../v2ContextMenu/v2ContextMenuPrimitives';

export interface V2ConnectionContextMenuProfileItem {
  id: string;
  name: string;
  selected: boolean;
  isDefault?: boolean;
}

const SUBMENU_WIDTH = 224;
const SUBMENU_GAP = 4;
const VIEWPORT_MARGIN = 12;

export const resolveV2ConnectionProfileMenuProps = (
  conn: SavedConnection | undefined,
): {
  profiles: V2ConnectionContextMenuProfileItem[];
  activeProfileName: string;
} => {
  const hasSubProfiles = Array.isArray(conn?.profiles) && conn.profiles.length > 0;
  const profiles = hasSubProfiles
    ? buildConnectionProfileMenuOptions(conn, t('connection.profile.default_name')).map((option) => ({
        id: option.id,
        name: option.name,
        selected: option.selected,
        isDefault: option.isDefault,
      }))
    : [];
  const activeProfileName = getActiveConnectionProfileBadge(conn);
  return { profiles, activeProfileName };
};

export interface V2ConnectionProfileMenuItemProps {
  profiles: V2ConnectionContextMenuProfileItem[];
  activeProfileName?: string;
  onAction?: (action: any) => void;
}

export const V2ConnectionProfileMenuItem: React.FC<V2ConnectionProfileMenuItemProps> = ({
  profiles,
  activeProfileName,
  onAction,
}) => {
  const [submenuOpen, setSubmenuOpen] = useState(false);
  const [flyoutPosition, setFlyoutPosition] = useState<{ top: number; left: number }>({
    top: 0,
    left: 0,
  });
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearCloseTimer(), [clearCloseTimer]);

  const updateFlyoutPosition = useCallback(() => {
    if (typeof window === 'undefined' || !triggerRef.current?.getBoundingClientRect) {
      return;
    }
    const rect = triggerRef.current.getBoundingClientRect();
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const estimatedHeight = Math.min(340, (profiles.length + 2) * 34 + 18);
    const fitsRight = rect.right + SUBMENU_GAP + SUBMENU_WIDTH <= vw - VIEWPORT_MARGIN;
    const rawLeft = fitsRight
      ? rect.right + SUBMENU_GAP
      : Math.max(VIEWPORT_MARGIN, rect.left - SUBMENU_WIDTH - SUBMENU_GAP);
    const maxTop = Math.max(VIEWPORT_MARGIN, vh - estimatedHeight - VIEWPORT_MARGIN);
    const rawTop = Math.min(Math.max(VIEWPORT_MARGIN, rect.top - 4), maxTop);
    setFlyoutPosition({ top: Math.round(rawTop), left: Math.round(rawLeft) });
  }, [profiles.length]);

  const handleOpenSubmenu = useCallback(() => {
    clearCloseTimer();
    updateFlyoutPosition();
    setSubmenuOpen(true);
  }, [clearCloseTimer, updateFlyoutPosition]);

  const handleScheduleClose = useCallback(() => {
    clearCloseTimer();
    if (typeof window === 'undefined') {
      setSubmenuOpen(false);
      return;
    }
    closeTimerRef.current = window.setTimeout(() => {
      setSubmenuOpen(false);
      closeTimerRef.current = null;
    }, 120);
  }, [clearCloseTimer]);

  if (profiles.length === 0) {
    return (
      <V2TableContextMenuItem
        item={{
          action: 'manage-profiles',
          icon: <ControlOutlined />,
          title: t('connection.profile.menu.manage'),
        }}
        onAction={onAction}
      />
    );
  }

  const badgeLabel = activeProfileName || t('connection.profile.default_name');
  const submenuItems: V2TableContextMenuItemConfig[] = profiles.map((profile) => ({
    action: `switch-profile:${profile.id || DEFAULT_CONNECTION_PROFILE_ID}`,
    icon: profile.selected ? <CheckSquareOutlined /> : <UserOutlined />,
    title: profile.name,
    kbd: profile.selected ? t('connection.sidebar.menu.current') : undefined,
    selected: profile.selected,
  }));

  const flyoutNode = submenuOpen ? (
    <div
      className="gn-v2-table-context-menu gn-v2-context-menu-submenu-flyout"
      data-v2-profile-submenu="true"
      role="menu"
      style={{
        position: 'fixed',
        top: flyoutPosition.top,
        left: flyoutPosition.left,
        width: SUBMENU_WIDTH,
        zIndex: APP_POPUP_Z_INDEX + 200,
      }}
      onMouseEnter={clearCloseTimer}
      onMouseLeave={handleScheduleClose}
    >
      <div className="gn-v2-context-menu-body">
        {submenuItems.map((item) => (
          <V2TableContextMenuItem key={item.action} item={item} onAction={onAction} />
        ))}
        <div className="gn-v2-context-menu-divider" />
        <V2TableContextMenuItem
          item={{
            action: 'manage-profiles',
            icon: <ControlOutlined />,
            title: t('connection.profile.menu.manage'),
          }}
          onAction={onAction}
        />
      </div>
    </div>
  ) : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={submenuOpen}
        data-v2-profile-submenu-trigger="true"
        className={[
          'gn-v2-context-menu-item',
          'gn-v2-context-menu-submenu-trigger',
          submenuOpen ? 'is-submenu-open' : '',
        ].filter(Boolean).join(' ')}
        onMouseEnter={handleOpenSubmenu}
        onMouseLeave={handleScheduleClose}
        onFocus={handleOpenSubmenu}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          onAction?.('manage-profiles');
        }}
      >
        <span className="gn-v2-context-menu-item-icon">
          <SwapOutlined />
        </span>
        <span className="gn-v2-context-menu-item-title">
          {t('connection.profile.menu.switch')}
        </span>
        <span className="gn-v2-context-menu-submenu-pill">{badgeLabel}</span>
        <RightOutlined className="gn-v2-context-menu-submenu-arrow" />
      </button>
      {flyoutNode && (typeof document !== 'undefined' && document.body
        ? createPortal(flyoutNode, document.body)
        : flyoutNode)}
    </>
  );
};

export const buildConnectionProfileAntdMenuItems = ({
  conn,
  onManageProfiles,
  onSwitchProfile,
}: {
  conn: SavedConnection | undefined;
  onManageProfiles: () => void;
  onSwitchProfile: (profileId: string) => void;
}): NonNullable<MenuProps['items']> => {
  const hasSubProfiles = Array.isArray(conn?.profiles) && conn.profiles.length > 0;
  const items: NonNullable<MenuProps['items']> = [
    {
      key: 'manage-profiles',
      label: t('connection.profile.menu.manage'),
      icon: <ControlOutlined />,
      onClick: onManageProfiles,
    },
  ];
  if (hasSubProfiles) {
    const options = buildConnectionProfileMenuOptions(conn, t('connection.profile.default_name'));
    items.push({
      key: 'switch-profile',
      label: t('connection.profile.menu.switch'),
      icon: <SwapOutlined />,
      children: options.map((option) => ({
        key: `switch-profile-${option.id || DEFAULT_CONNECTION_PROFILE_ID}`,
        label: option.selected ? `${option.name} (${t('connection.sidebar.menu.current')})` : option.name,
        icon: option.selected ? <CheckSquareOutlined /> : <UserOutlined />,
        onClick: () => onSwitchProfile(option.id),
      })),
    });
  }
  return items;
};
