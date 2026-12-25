import React from 'react';
import {
  CodeOutlined,
  CopyOutlined,
  DeleteOutlined,
  EyeOutlined,
} from '@ant-design/icons';

import { t } from '../../i18n';
import {
  renderV2ContextMenuItems,
  V2ContextMenuHeader,
  type V2TableContextMenuItemConfig,
} from './v2ContextMenuPrimitives';

// 多视图右键菜单：保留对多个视图同时有意义的动作（浏览数据 / 查看定义 / 复制名称 /
// 复制定义 / 复制视图 / 批量删除）。
export type V2MultiViewContextMenuActionKey =
  | 'open-data'
  | 'view-definition'
  | 'copy-view-name'
  | 'copy-view-definition'
  | 'copy-view'
  | 'drop-view';

export const V2MultiViewContextMenuView: React.FC<{
  viewNames: string[];
  supportsOpenData?: boolean;
  supportsViewDefinition?: boolean;
  supportsCopyView?: boolean;
  supportsDropView?: boolean;
  onAction?: (action: V2MultiViewContextMenuActionKey) => void;
}> = ({
  viewNames,
  supportsOpenData = true,
  supportsViewDefinition = true,
  supportsCopyView = false,
  supportsDropView = true,
  onAction,
}) => {
  const renderItems = (items: V2TableContextMenuItemConfig[]) => renderV2ContextMenuItems(
    items,
    onAction as (action: string) => void,
  );
  const preview = viewNames.slice(0, 3).join('、') + (viewNames.length > 3 ? ' …' : '');

  const primaryItems: V2TableContextMenuItemConfig[] = [
    ...(supportsOpenData ? [{
      action: 'open-data',
      icon: <EyeOutlined />,
      title: t('sidebar.menu.browse_view_data'),
      featured: true,
    }] : []),
    ...(supportsViewDefinition ? [{
      action: 'view-definition',
      icon: <CodeOutlined />,
      title: t('sidebar.menu.view_definition'),
    }] : []),
  ];

  const copyItems: V2TableContextMenuItemConfig[] = [
    {
      action: 'copy-view-name',
      icon: <CopyOutlined />,
      title: t('sidebar.menu.copy_object_name'),
    },
    {
      action: 'copy-view-definition',
      icon: <CopyOutlined />,
      title: t('sidebar.menu.copy_view_definition'),
    },
    ...(supportsCopyView ? [{
      action: 'copy-view',
      icon: <CopyOutlined />,
      title: t('sidebar.menu.copy_view'),
    }] : []),
  ];

  const dangerItems: V2TableContextMenuItemConfig[] = supportsDropView ? [{
    action: 'drop-view',
    icon: <DeleteOutlined />,
    title: t('sidebar.menu.delete_view'),
    tone: 'danger',
  }] : [];

  return (
    <div className="gn-v2-table-context-menu" data-v2-multi-view-context-menu="true" role="menu">
      <V2ContextMenuHeader
        icon={<EyeOutlined />}
        title={t('sidebar.multi_view_menu.title', { count: viewNames.length })}
        meta={preview}
      />
      <div className="gn-v2-context-menu-body">
        {primaryItems.length > 0 && renderItems(primaryItems)}

        <div className="gn-v2-context-menu-section-title">{t('sidebar.v2_table_menu.copy_section')}</div>
        {renderItems(copyItems)}

        {dangerItems.length > 0 && <>
          <div className="gn-v2-context-menu-section-title">{t('sidebar.menu.danger_operations')}</div>
          {renderItems(dangerItems)}
        </>}
      </div>
    </div>
  );
};

export default V2MultiViewContextMenuView;
