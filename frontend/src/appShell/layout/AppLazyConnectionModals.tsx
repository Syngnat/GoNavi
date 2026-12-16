import React from 'react';
import type { SavedConnection } from '../../types';
import { APP_NESTED_MODAL_Z_INDEX } from '../../utils/overlayZIndex';

// 连接配置与连接分组弹窗体积较大（20+ 数据源表单与分组管理），改为按需加载并只在打开时挂载。
const LazyConnectionModal = React.lazy(() => import('../../components/ConnectionModal'));
const LazyConnectionGroupManagementModal = React.lazy(() => import('../../components/sidebar/ConnectionGroupManagementModal'));

export interface AppLazyConnectionModalsProps {
  isConnectionModalMounted: boolean;
  isModalOpen: boolean;
  editingConnection: SavedConnection | null;
  isConnectionGroupManagementOpen: boolean;
  onCloseConnectionModal: () => void;
  onOpenDriverManager: () => void;
  onConnectionSaved: (savedConnection: SavedConnection) => Promise<void> | void;
  onOpenConnectionHealth: (connection: SavedConnection) => void;
  onCloseGroupManagement: () => void;
  onOpenTagForm: (parentTagId?: string) => void;
  onCreateConnectionInGroup: (tagId: string) => void;
  onEditConnection: (conn: SavedConnection) => void;
  onCloseTabsByConnection: (connectionId: string) => void;
  onConnectionGroupDeleted: () => Promise<void>;
}

export const AppLazyConnectionModals: React.FC<AppLazyConnectionModalsProps> = ({
  isConnectionModalMounted,
  isModalOpen,
  editingConnection,
  isConnectionGroupManagementOpen,
  onCloseConnectionModal,
  onOpenDriverManager,
  onConnectionSaved,
  onOpenConnectionHealth,
  onCloseGroupManagement,
  onOpenTagForm,
  onCreateConnectionInGroup,
  onEditConnection,
  onCloseTabsByConnection,
  onConnectionGroupDeleted,
}) => (
  <>
    {isConnectionModalMounted && (
      <React.Suspense fallback={null}>
        <LazyConnectionModal
          open={isModalOpen}
          onClose={onCloseConnectionModal}
          initialValues={editingConnection}
          modalZIndex={isConnectionGroupManagementOpen ? APP_NESTED_MODAL_Z_INDEX : undefined}
          onOpenDriverManager={onOpenDriverManager}
          onSaved={onConnectionSaved}
          onOpenConnectionHealth={onOpenConnectionHealth}
        />
      </React.Suspense>
    )}
    {isConnectionGroupManagementOpen && (
      <React.Suspense fallback={null}>
        <LazyConnectionGroupManagementModal
          open={isConnectionGroupManagementOpen}
          onClose={onCloseGroupManagement}
          onOpenTagForm={onOpenTagForm}
          onCreateConnectionInGroup={onCreateConnectionInGroup}
          onEditConnection={onEditConnection}
          onCloseTabsByConnection={onCloseTabsByConnection}
          onConnectionGroupDeleted={onConnectionGroupDeleted}
        />
      </React.Suspense>
    )}
  </>
);
