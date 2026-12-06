import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@ant-design/icons', async () => {
  const ReactModule = await import('react');
  const Icon = (props: Record<string, unknown>) => ReactModule.createElement('i', props);
  const iconNames = [
    'AppstoreOutlined',
    'CheckSquareOutlined',
    'ClearOutlined',
    'ClockCircleOutlined',
    'CloudOutlined',
    'CodeOutlined',
    'ColumnWidthOutlined',
    'ConsoleSqlOutlined',
    'ControlOutlined',
    'CopyOutlined',
    'DashboardOutlined',
    'DatabaseOutlined',
    'DeleteOutlined',
    'DisconnectOutlined',
    'EditOutlined',
    'ExportOutlined',
    'EyeInvisibleOutlined',
    'FileAddOutlined',
    'FileTextOutlined',
    'FolderAddOutlined',
    'FolderOpenOutlined',
    'FolderOutlined',
    'HddOutlined',
    'InboxOutlined',
    'PlayCircleOutlined',
    'PushpinOutlined',
    'ReloadOutlined',
    'RightOutlined',
    'SaveOutlined',
    'SendOutlined',
    'SettingOutlined',
    'SortAscendingOutlined',
    'SortDescendingOutlined',
    'SwapOutlined',
    'TableOutlined',
    'TeamOutlined',
    'ThunderboltOutlined',
    'UndoOutlined',
    'UserOutlined',
    'VerticalAlignBottomOutlined',
  ];
  const entries = iconNames.map((name) => [name, Icon]);
  return {
    __esModule: true,
    default: Icon,
    ...Object.fromEntries(entries),
  };
});

import { V2ConnectionContextMenuView, type V2ConnectionContextMenuActionKey } from './V2TableContextMenu';
import { DEFAULT_CONNECTION_PROFILE_ID } from '../utils/connectionProfiles';
import { t } from '../i18n';

const findButtonWithText = (root: ReactTestInstance, text: string): ReactTestInstance | undefined =>
  root.findAll((node) => {
    if (node.type !== 'button') {
      return false;
    }
    const content = node.findAll((child) => typeof child.children?.[0] === 'string' && child.children.join('') === text);
    return content.length > 0;
  })[0];

describe('V2ConnectionContextMenuView connection profiles hover submenu', () => {
  it('renders switch trigger with active profile pill instead of flattening profile list inline', () => {
    const markup = renderToStaticMarkup(
      <V2ConnectionContextMenuView
        connectionName="Conn A"
        driverLabel="mysql"
        activeProfileName="A_user1"
        profiles={[
          { id: '', name: 'DefaultProfileLabel', selected: false, isDefault: true },
          { id: 'prof-1', name: 'A_user1', selected: true },
          { id: 'prof-2', name: 'A_user2', selected: false },
        ]}
      />,
    );

    expect(markup).toContain(t('connection.profile.menu.switch'));
    expect(markup).toContain('A_user1');
    expect(markup).not.toContain('data-v2-profile-submenu="true"');
  });

  it('opens flyout submenu on hover and triggers switch-profile:<id> or manage-profiles on click', () => {
    const onAction = vi.fn<(action: V2ConnectionContextMenuActionKey) => void>();
    let renderer: ReactTestRenderer;
    act(() => {
      renderer = create(
        <V2ConnectionContextMenuView
          connectionName="Conn A"
          driverLabel="mysql"
          activeProfileName="A_user1"
          profiles={[
            { id: '', name: 'DefaultProfileLabel', selected: false, isDefault: true },
            { id: 'prof-1', name: 'A_user1', selected: true },
            { id: 'prof-2', name: 'A_user2', selected: false },
          ]}
          onAction={onAction}
        />,
      );
    });

    const trigger = renderer!.root.find((node) => node.props['data-v2-profile-submenu-trigger'] === 'true');
    expect(renderer!.root.findAll((node) => node.props['data-v2-profile-submenu'] === 'true')).toHaveLength(0);

    act(() => {
      trigger.props.onMouseEnter();
    });

    const submenu = renderer!.root.find((node) => node.props['data-v2-profile-submenu'] === 'true');
    const switchDefaultBtn = findButtonWithText(submenu, 'DefaultProfileLabel');
    const switchSubBtn = findButtonWithText(submenu, 'A_user2');
    const manageInSubmenuBtn = findButtonWithText(submenu, t('connection.profile.menu.manage'));

    expect(switchDefaultBtn).toBeDefined();
    expect(switchSubBtn).toBeDefined();
    expect(manageInSubmenuBtn).toBeDefined();

    const mockEvent = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
    act(() => {
      switchDefaultBtn!.props.onClick(mockEvent);
      switchSubBtn!.props.onClick(mockEvent);
      manageInSubmenuBtn!.props.onClick(mockEvent);
      trigger.props.onClick(mockEvent);
    });

    expect(onAction).toHaveBeenNthCalledWith(1, `switch-profile:${DEFAULT_CONNECTION_PROFILE_ID}`);
    expect(onAction).toHaveBeenNthCalledWith(2, 'switch-profile:prof-2');
    expect(onAction).toHaveBeenNthCalledWith(3, 'manage-profiles');
    expect(onAction).toHaveBeenNthCalledWith(4, 'manage-profiles');

    act(() => {
      renderer!.unmount();
    });
  });

  it('renders direct manage-profiles item without submenu when connection has no sub-profiles', () => {
    const markup = renderToStaticMarkup(
      <V2ConnectionContextMenuView
        connectionName="Conn B"
        driverLabel="mysql"
        profiles={[]}
      />,
    );

    expect(markup).toContain(t('connection.profile.menu.manage'));
    expect(markup).not.toContain('data-v2-profile-submenu-trigger="true"');
  });
});
