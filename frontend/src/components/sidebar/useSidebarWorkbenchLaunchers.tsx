import { useCallback, useMemo } from 'react';

import { t } from '../../i18n';
import { useStore } from '../../store';
import type { SavedConnection, TabData } from '../../types';
import { getDataSourceCapabilities } from '../../utils/dataSourceCapabilities';
import { buildDMLSnapshotWorkbenchTab } from '../../utils/dmlSnapshotTab';
import { buildSqlAnalysisWorkbenchTab } from '../../utils/sqlAnalysisTab';
import { buildSqlAuditWorkbenchTab } from '../../utils/sqlAuditTab';
import { buildSessionWorkbenchTab } from '../../utils/sessionWorkbenchTab';
import { buildUserManagementWorkbenchTab } from '../../utils/userManagementTab';
import { isRedisConnection } from '../sessionWorkbench/sessionWorkbenchModel';
import type { TitleBarQuickAction } from '../TitleBarQuickActions';
import { TitlebarSessionIcon, TitlebarUserManagementIcon } from '../titlebar/gonaviTitlebarWorkbenchIcons';

type UseSidebarWorkbenchLaunchersInput = {
  activeTab: TabData | null;
  activeTabHasConnection: boolean;
  activeConnection: SavedConnection | null;
  addTab: (tab: TabData) => void;
};

export type SidebarWorkbenchLaunchers = {
  openSlowQueryWorkbench: () => void;
  openSqlAuditWorkbench: () => void;
  openDMLSnapshotWorkbench: () => void;
  sessionWorkbenchAction: TitleBarQuickAction;
  userManagementAction: TitleBarQuickAction;
};

/**
 * 标题栏「SQL 工具」「用户管理」等工作台入口的打开逻辑。
 * 从 Sidebar.tsx 拆出，Sidebar 只保留标题栏按钮数组的接线。
 */
export const useSidebarWorkbenchLaunchers = ({
  activeTab,
  activeTabHasConnection,
  activeConnection,
  addTab,
}: UseSidebarWorkbenchLaunchersInput): SidebarWorkbenchLaunchers => {
  const openSlowQueryWorkbench = useCallback(() => {
    const storeState = useStore.getState();
    const resolvedTab = activeTab?.connectionId
      ? activeTab
      : storeState.tabs.find((tab) => tab.id === storeState.activeTabId) || null;
    if (!activeTabHasConnection || !resolvedTab?.connectionId) return;
    addTab(buildSqlAnalysisWorkbenchTab({
      connectionId: resolvedTab.connectionId,
      dbName: resolvedTab.dbName,
      view: 'slow-query',
    }));
  }, [activeTab, activeTabHasConnection, addTab]);

  const openSqlAuditWorkbench = useCallback(() => {
    addTab(buildSqlAuditWorkbenchTab());
  }, [addTab]);

  const openDMLSnapshotWorkbench = useCallback(() => {
    addTab(buildDMLSnapshotWorkbenchTab());
  }, [addTab]);

  const openSessionWorkbench = useCallback(() => {
    // 默认以「全部数据库」打开会话工作台，避免继承无关查询页签的 dbName 把无默认库或跨库会话筛空。
    addTab(buildSessionWorkbenchTab({
      connectionId: activeConnection && !isRedisConnection(activeConnection)
        ? activeConnection.id
        : '',
    }));
  }, [activeConnection, addTab]);

  const sessionWorkbenchAction = useMemo<TitleBarQuickAction>(() => ({
    key: 'session-workbench',
    label: t('session_workbench.title'),
    icon: <TitlebarSessionIcon size="100%" />,
    active: activeTab?.type === 'session-workbench',
    onClick: openSessionWorkbench,
  }), [activeTab?.type, openSessionWorkbench]);

  // 当前连接支持时直接打开其用户管理；否则打开选择器标签，由工作台内选择连接。
  const openUserManagementWorkbench = useCallback(() => {
    const supported = activeConnection && getDataSourceCapabilities(activeConnection.config).supportsUserManagement;
    addTab(buildUserManagementWorkbenchTab(supported ? activeConnection.id : ''));
  }, [activeConnection, addTab]);

  const userManagementAction = useMemo<TitleBarQuickAction>(() => ({
    key: 'user-management',
    label: t('sidebar.action.user_management'),
    icon: <TitlebarUserManagementIcon size="100%" />,
    active: activeTab?.type === 'user-management',
    onClick: openUserManagementWorkbench,
  }), [activeTab?.type, openUserManagementWorkbench]);

  return {
    openSlowQueryWorkbench,
    openSqlAuditWorkbench,
    openDMLSnapshotWorkbench,
    sessionWorkbenchAction,
    userManagementAction,
  };
};
