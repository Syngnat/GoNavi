import React from 'react';
import { createPortal } from 'react-dom';
import {
  CodeOutlined,
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
  EyeOutlined,
  FieldTimeOutlined,
  FunctionOutlined,
} from '@ant-design/icons';
import { message } from 'antd';

import { t } from '../../i18n';
import { APP_POPUP_Z_INDEX } from '../../utils/overlayZIndex';
import type { ShortcutPlatform } from '../../utils/shortcuts';
import { GnNewQueryIcon } from '../icons/gnIcons';
import { OVERVIEW_CONTEXT_MENU_WIDTH } from '../tableOverview/tableOverviewModel';
import {
  V2MultiViewContextMenuView,
  type V2MultiViewContextMenuActionKey,
} from '../v2ContextMenu/V2MultiViewContextMenuView';
import {
  renderV2ContextMenuItems,
  V2ContextMenuHeader,
  type V2TableContextMenuItemConfig,
} from '../v2ContextMenu/v2ContextMenuPrimitives';
import type { ObjectOverviewViewActionsApi } from './hooks/useObjectOverviewViewActions';
import type { ObjectListKind, ObjectOverviewRow } from './objectOverviewModel';

export type ObjectOverviewContextMenuState = {
  x: number;
  y: number;
  sourceX: number;
  sourceY: number;
  maxHeight: number;
  row: ObjectOverviewRow;
};

type SingleViewMenuProps = {
  viewName: string;
  meta: string;
  shortcutPlatform: ShortcutPlatform;
  viewActions: ObjectOverviewViewActionsApi;
  onClose: () => void;
};

const SingleViewContextMenu: React.FC<SingleViewMenuProps> = ({
  viewName,
  meta,
  shortcutPlatform,
  viewActions,
  onClose,
}) => {
  const primaryItems: V2TableContextMenuItemConfig[] = [
    { action: 'open-data', icon: <EyeOutlined />, title: t('sidebar.menu.browse_view_data'), featured: true },
    { action: 'view-definition', icon: <CodeOutlined />, title: t('sidebar.menu.view_definition') },
    { action: 'edit-view', icon: <EditOutlined />, title: t('sidebar.menu.edit_view'), kbd: shortcutPlatform === 'mac' ? '⌘D' : 'Ctrl+D' },
    { action: 'new-query', icon: <GnNewQueryIcon />, title: t('sidebar.menu.new_query') },
  ];
  const copyItems: V2TableContextMenuItemConfig[] = [
    { action: 'copy-view-name', icon: <CopyOutlined />, title: t('sidebar.menu.copy_object_name') },
    { action: 'copy-view-definition', icon: <CopyOutlined />, title: t('sidebar.menu.copy_view_definition') },
    ...(viewActions.supportsCopyView ? [{ action: 'copy-view', icon: <CopyOutlined />, title: t('sidebar.menu.copy_view') }] : []),
  ];
  const maintenanceItems: V2TableContextMenuItemConfig[] = [
    { action: 'rename-view', icon: <EditOutlined />, title: t('sidebar.menu.rename_view'), kbd: 'F2' },
  ];
  const dangerItems: V2TableContextMenuItemConfig[] = [
    { action: 'drop-view', icon: <DeleteOutlined />, title: t('sidebar.menu.delete_view'), tone: 'danger' },
  ];

  const handleAction = (action: string) => {
    onClose();
    switch (action) {
      case 'open-data': viewActions.openViewData(viewName); return;
      case 'view-definition': viewActions.openViewDefinition(viewName); return;
      case 'edit-view': void viewActions.openEditView(viewName); return;
      case 'new-query': viewActions.openNewQueryForView(viewName); return;
      case 'copy-view-name': void viewActions.copyViewNames([viewName]); return;
      case 'copy-view-definition': void viewActions.copyViewDefinitions([viewName]); return;
      case 'copy-view': void viewActions.copyViewNodes([viewActions.buildViewNode(viewName)]); return;
      case 'rename-view': viewActions.renameView(viewName); return;
      case 'drop-view': viewActions.dropViews([viewName]); return;
      default: return;
    }
  };

  return (
    <div className="gn-v2-table-context-menu" data-v2-view-context-menu="true" role="menu">
      <V2ContextMenuHeader icon={<EyeOutlined />} title={viewName} meta={meta} />
      <div className="gn-v2-context-menu-body">
        {renderV2ContextMenuItems(primaryItems, handleAction)}
        <div className="gn-v2-context-menu-section-title">{t('sidebar.v2_table_menu.copy_section')}</div>
        {renderV2ContextMenuItems(copyItems, handleAction)}
        <div className="gn-v2-context-menu-section-title">{t('sidebar.v2_table_menu.maintenance_section')}</div>
        {renderV2ContextMenuItems(maintenanceItems, handleAction)}
        <div className="gn-v2-context-menu-section-title">{t('sidebar.menu.danger_operations')}</div>
        {renderV2ContextMenuItems(dangerItems, handleAction)}
      </div>
    </div>
  );
};

export interface ObjectOverviewContextMenuPortalProps {
  contextMenu: ObjectOverviewContextMenuState | null;
  portalRef: React.MutableRefObject<HTMLDivElement | null>;
  kind: ObjectListKind;
  dbName: string;
  schemaName?: string;
  selectedNames: string[];
  shortcutPlatform: ShortcutPlatform;
  viewActions: ObjectOverviewViewActionsApi;
  onMultiViewAction: (names: string[], action: V2MultiViewContextMenuActionKey) => void;
  onOpenObject: (row: ObjectOverviewRow) => void;
  onClose: () => void;
}

export const ObjectOverviewContextMenuPortal: React.FC<ObjectOverviewContextMenuPortalProps> = ({
  contextMenu,
  portalRef,
  kind,
  dbName,
  schemaName,
  selectedNames,
  shortcutPlatform,
  viewActions,
  onMultiViewAction,
  onOpenObject,
  onClose,
}) => {
  if (!contextMenu || typeof document === 'undefined') return null;
  const targetRow = contextMenu.row;
  const uniqueSelected = Array.from(new Set(selectedNames));
  const multiNames = uniqueSelected.length > 1 && uniqueSelected.includes(targetRow.name)
    ? uniqueSelected
    : [];
  const meta = [dbName, schemaName].filter(Boolean).join(' · ');

  let content: React.ReactNode;
  if (kind === 'views') {
    content = multiNames.length > 0 ? (
      <V2MultiViewContextMenuView
        viewNames={multiNames}
        supportsCopyView={viewActions.supportsCopyView}
        onAction={(action) => {
          onClose();
          onMultiViewAction(multiNames, action);
        }}
      />
    ) : (
      <SingleViewContextMenu
        viewName={targetRow.name}
        meta={meta}
        shortcutPlatform={shortcutPlatform}
        viewActions={viewActions}
        onClose={onClose}
      />
    );
  } else {
    const namesToCopy = multiNames.length > 0 ? multiNames : [targetRow.name];
    const items: V2TableContextMenuItemConfig[] = [
      ...(multiNames.length === 0 ? [{
        action: 'open-def',
        icon: <CodeOutlined />,
        title: t('sidebar.menu.view_object_definition'),
        featured: true,
      }] : []),
      { action: 'copy-names', icon: <CopyOutlined />, title: t('object_overview.row.copy_name') },
    ];
    content = (
      <div className="gn-v2-table-context-menu" role="menu">
        <V2ContextMenuHeader
          icon={kind === 'events' ? <FieldTimeOutlined /> : <FunctionOutlined />}
          title={multiNames.length > 0 ? t('object_overview.summary.count', { count: multiNames.length }) : targetRow.name}
          meta={meta}
        />
        <div className="gn-v2-context-menu-body">
          {renderV2ContextMenuItems(items, (action) => {
            onClose();
            if (action === 'open-def') {
              onOpenObject(targetRow);
              return;
            }
            if (action === 'copy-names') {
              void navigator.clipboard.writeText(namesToCopy.join('\n'))
                .then(() => message.success(t('object_overview.message.copy_name_success')))
                .catch((error: any) => message.error(t('object_overview.message.copy_name_failed', {
                  detail: error?.message || String(error),
                })));
            }
          })}
        </div>
      </div>
    );
  }

  return createPortal(
    <div
      ref={portalRef}
      className="gn-v2-table-overview-context-menu-portal gn-v2-table-context-menu-popup"
      data-gonavi-close-shortcut-guard="true"
      data-gonavi-close-shortcut-blocks-background="true"
      style={{
        position: 'fixed',
        left: contextMenu.x,
        top: contextMenu.y,
        zIndex: APP_POPUP_Z_INDEX,
        width: OVERVIEW_CONTEXT_MENU_WIDTH,
        maxWidth: 'calc(100vw - 24px)',
        '--gn-v2-context-menu-max-height': `${contextMenu.maxHeight}px`,
      } as React.CSSProperties}
      onMouseDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.preventDefault()}
    >
      {content}
    </div>,
    document.body,
  );
};
