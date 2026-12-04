import React from 'react';
import {
  CheckSquareOutlined,
  ControlOutlined,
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
import type { V2TableContextMenuItemConfig } from '../v2ContextMenu/v2ContextMenuPrimitives';

export interface V2ConnectionContextMenuProfileItem {
  id: string;
  name: string;
  selected: boolean;
  isDefault?: boolean;
}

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

export const renderV2ConnectionProfileMenuSection = ({
  profiles,
  renderItems,
}: {
  profiles: V2ConnectionContextMenuProfileItem[];
  renderItems: (items: V2TableContextMenuItemConfig[]) => React.ReactNode;
}): React.ReactNode => {
  if (profiles.length === 0) {
    return null;
  }
  return (
    <>
      <div className="gn-v2-context-menu-section-title">{t('connection.profile.menu.section')}</div>
      {renderItems(
        profiles.map((profile): V2TableContextMenuItemConfig => ({
          action: `switch-profile:${profile.id || DEFAULT_CONNECTION_PROFILE_ID}`,
          icon: profile.selected ? <CheckSquareOutlined /> : <UserOutlined />,
          title: profile.name,
          kbd: profile.selected ? t('connection.sidebar.menu.current') : undefined,
          selected: profile.selected,
        })),
      )}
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
