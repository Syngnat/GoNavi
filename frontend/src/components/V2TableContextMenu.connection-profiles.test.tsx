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

describe('V2ConnectionContextMenuView connection profiles', () => {
  it('renders active profile meta and quick switch items alongside manage action', () => {
    const markup = renderToStaticMarkup(
      <V2ConnectionContextMenuView
        connectionName="Conn A"
        driverLabel="mysql"
        activeProfileName="A_user1"
        profiles={[
          { id: '', name: '默认配置', selected: false, isDefault: true },
          { id: 'prof-1', name: 'A_user1', selected: true },
          { id: 'prof-2', name: 'A_user2', selected: false },
        ]}
      />,
    );

    expect(markup).toContain(t('connection.profile.menu.section'));
    expect(markup).toContain(t('connection.profile.menu.manage'));
    expect(markup).toContain('A_user1');
    expect(markup).toContain('A_user2');
  });

  it('triggers switch-profile:<id> and manage-profiles callbacks on click', () => {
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

    const switchDefaultBtn = findButtonWithText(renderer!.root, 'DefaultProfileLabel');
    const switchSubBtn = findButtonWithText(renderer!.root, 'A_user2');
    const manageBtn = findButtonWithText(renderer!.root, t('connection.profile.menu.manage'));

    expect(switchDefaultBtn).toBeDefined();
    expect(switchSubBtn).toBeDefined();
    expect(manageBtn).toBeDefined();

    const mockEvent = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
    act(() => {
      switchDefaultBtn!.props.onClick(mockEvent);
      switchSubBtn!.props.onClick(mockEvent);
      manageBtn!.props.onClick(mockEvent);
    });

    expect(onAction).toHaveBeenNthCalledWith(1, `switch-profile:${DEFAULT_CONNECTION_PROFILE_ID}`);
    expect(onAction).toHaveBeenNthCalledWith(2, 'switch-profile:prof-2');
    expect(onAction).toHaveBeenNthCalledWith(3, 'manage-profiles');

    act(() => {
      renderer!.unmount();
    });
  });
});
