import { useCallback, useEffect, useRef } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { message } from 'antd';
import Modal from '../common/ResizableDraggableModal';
import { t } from '../../i18n';
import type { SavedConnection, SwitchConnectionProfileResult } from '../../types';
import { useStore } from '../../store';
import { SwitchConnectionProfile } from '../../../wailsjs/go/app/App';
import {
  CONNECTION_PROFILE_SWITCHED_EVENT,
  getActiveConnectionProfileBadge,
  normalizeConnectionProfileId,
  type ConnectionProfileSwitchedEventDetail,
} from '../../utils/connectionProfiles';
import { invalidateQueryEditorSessionMetadata } from '../queryEditor/metadata/queryEditorSessionMetadataStore';
import { isConnectionTreeKey } from './sidebarRootHelpers';
import type { SidebarConnectionState, SidebarTreeNode as TreeNode } from '../sidebarV2Utils';

export interface UseSidebarConnectionProfilesInput {
  connections: SavedConnection[];
  treeDataRef: MutableRefObject<TreeNode[]>;
  expandedKeys?: React.Key[];
  expandedKeysRef?: MutableRefObject<React.Key[]>;
  findTreeNodeByKeyRef: MutableRefObject<(nodes: TreeNode[], targetKey: React.Key) => TreeNode | null>;
  refreshConnectionResources: (node: any) => Promise<void>;
  invalidateConnectionLoads: (connectionId: string) => void;
  setConnectionStates: Dispatch<SetStateAction<Record<string, SidebarConnectionState>>>;
  setLoadedKeys: Dispatch<SetStateAction<React.Key[]>>;
  replaceTreeNodeChildren: (key: React.Key, children: TreeNode[] | undefined) => void;
  loadingNodesRef: MutableRefObject<Set<string>>;
}

export const useSidebarConnectionProfiles = ({
  connections,
  treeDataRef,
  expandedKeys,
  expandedKeysRef,
  findTreeNodeByKeyRef,
  refreshConnectionResources,
  invalidateConnectionLoads,
  setConnectionStates,
  setLoadedKeys,
  replaceTreeNodeChildren,
  loadingNodesRef,
}: UseSidebarConnectionProfilesInput) => {
  const localExpandedKeysRef = useRef<React.Key[]>(expandedKeys || []);
  localExpandedKeysRef.current = expandedKeys || [];

  const applySwitchedConnectionProfile = useCallback(
    async (nextConnection: SavedConnection) => {
      const connId = String(nextConnection?.id || '').trim();
      if (!connId) return;

      useStore.getState().updateConnection(nextConnection);
      invalidateConnectionLoads(connId);
      invalidateQueryEditorSessionMetadata(connId);

      setConnectionStates((prev) => {
        const next = { ...prev };
        Object.keys(next).forEach((key) => {
          if (key === connId || key.startsWith(`${connId}-`)) {
            delete next[key];
          }
        });
        return next;
      });

      const currentExpandedKeys = expandedKeysRef?.current ?? localExpandedKeysRef.current;
      const isExpanded = Boolean(
        currentExpandedKeys.some((key) => String(key) === connId),
      );
      const existingNode = findTreeNodeByKeyRef.current(treeDataRef.current, connId);

      if (isExpanded && existingNode) {
        await refreshConnectionResources({
          ...existingNode,
          title: nextConnection.name,
          dataRef: nextConnection,
        });
        return;
      }

      setLoadedKeys((previous) =>
        previous.filter((key) => !isConnectionTreeKey(String(key), connId)),
      );
      Array.from(loadingNodesRef.current).forEach((loadingKey) => {
        if (loadingKey === `dbs-${connId}` || loadingKey.startsWith(`tables-${connId}-`)) {
          loadingNodesRef.current.delete(loadingKey);
        }
      });
      replaceTreeNodeChildren(connId, undefined);
    },
    [
      expandedKeysRef,
      findTreeNodeByKeyRef,
      invalidateConnectionLoads,
      loadingNodesRef,
      refreshConnectionResources,
      replaceTreeNodeChildren,
      setConnectionStates,
      setLoadedKeys,
      treeDataRef,
    ],
  );

  const applyRef = useRef(applySwitchedConnectionProfile);
  applyRef.current = applySwitchedConnectionProfile;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleProfileSwitched = (event: Event) => {
      const detail = (event as CustomEvent<ConnectionProfileSwitchedEventDetail>).detail;
      if (!detail?.connection?.id) return;
      void applyRef.current(detail.connection);
    };
    window.addEventListener(
      CONNECTION_PROFILE_SWITCHED_EVENT,
      handleProfileSwitched as EventListener,
    );
    return () => {
      window.removeEventListener(
        CONNECTION_PROFILE_SWITCHED_EVENT,
        handleProfileSwitched as EventListener,
      );
    };
  }, []);

  const switchConnectionProfile = useCallback(
    async (connOrId: SavedConnection | string, rawProfileId: string) => {
      const targetConnId = typeof connOrId === 'string'
        ? String(connOrId || '').trim()
        : String(connOrId?.id || '').trim();
      if (!targetConnId) return;
      const latestConn = connections.find((item) => item.id === targetConnId)
        || (typeof connOrId === 'object' ? connOrId : undefined);
      const normalizedProfileId = normalizeConnectionProfileId(rawProfileId);
      if (
        latestConn
        && normalizeConnectionProfileId(latestConn.activeProfileId) === normalizedProfileId
      ) {
        return;
      }

      const executeSwitch = async (rollbackPendingTransactions: boolean) => {
        const res = (await SwitchConnectionProfile(
          targetConnId,
          normalizedProfileId,
          rollbackPendingTransactions,
        )) as unknown as SwitchConnectionProfileResult;
        if (!res) {
          return;
        }
        if (res.requiresTransactionConfirmation) {
          await new Promise<void>((resolve) => {
            Modal.confirm({
              title: t('connection.profile.switch.tx_confirm_title'),
              content: t('connection.profile.switch.tx_confirm_content', {
                count: Number(res.pendingTransactionCount || 1),
              }),
              okText: t('connection.profile.switch.tx_confirm_ok'),
              cancelText: t('common.cancel'),
              okButtonProps: { danger: true },
              onOk: async () => {
                try {
                  await executeSwitch(true);
                } finally {
                  resolve();
                }
              },
              onCancel: () => resolve(),
            });
          });
          return;
        }
        if (res.switched && res.connection) {
          await applySwitchedConnectionProfile(res.connection);
          const badge = getActiveConnectionProfileBadge(res.connection);
          message.success(
            badge
              ? t('connection.profile.message.switched', { name: badge })
              : t('connection.profile.message.switched_default'),
          );
        }
      };

      try {
        await executeSwitch(false);
      } catch (error: any) {
        message.error(
          t('connection.profile.message.switch_failed', {
            detail: String(error?.message || error || t('common.unknown')),
          }),
        );
      }
    },
    [applySwitchedConnectionProfile, connections],
  );

  return {
    switchConnectionProfile,
  };
};
