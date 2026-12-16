import React from 'react';
import type { SavedConnection } from '../../types';

// 侧边栏按需弹窗：全库查找依赖 antd Table，消息发布依赖 MQ 表单；未打开时不加载 chunk、不挂载组件树。
const LazyFindInDatabaseModal = React.lazy(() => import('../FindInDatabaseModal'));
const LazyMessagePublishModal = React.lazy(() => import('../MessagePublishModal'));

export interface SidebarLazyModalsProps {
  findInDbOpen: boolean;
  findInDbConnectionId: string;
  findInDbName: string;
  onCloseFindInDb: () => void;
  messagePublishTarget: {
    connection: SavedConnection;
    executionDbName?: string;
    destination?: string;
    exchange?: string;
  } | null;
  onCancelMessagePublish: () => void;
  onSuccessMessagePublish: (result: { destination: string; affectedRows: number }) => void;
}

export const SidebarLazyModals: React.FC<SidebarLazyModalsProps> = ({
  findInDbOpen,
  findInDbConnectionId,
  findInDbName,
  onCloseFindInDb,
  messagePublishTarget,
  onCancelMessagePublish,
  onSuccessMessagePublish,
}) => (
  <>
    {findInDbOpen && (
      <React.Suspense fallback={null}>
        <LazyFindInDatabaseModal
          open={findInDbOpen}
          onClose={onCloseFindInDb}
          connectionId={findInDbConnectionId}
          dbName={findInDbName}
        />
      </React.Suspense>
    )}
    {messagePublishTarget && (
      <React.Suspense fallback={null}>
        <LazyMessagePublishModal
          open
          connection={messagePublishTarget.connection}
          executionDbName={messagePublishTarget.executionDbName || ''}
          defaultDestination={messagePublishTarget.destination || ''}
          defaultExchange={messagePublishTarget.exchange || ''}
          onCancel={onCancelMessagePublish}
          onSuccess={onSuccessMessagePublish}
        />
      </React.Suspense>
    )}
  </>
);
