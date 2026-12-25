import React, { useEffect, useMemo, useState } from 'react';
import { Tooltip } from 'antd';
import { useStore } from '../../store';
import type { ConnectionDisplaySortMode, ConnectionTag, SavedConnection } from '../../types';
import {
  buildBatchConnectionTreeLayout,
  toBatchConnectionViews,
} from '../BatchConnectionTreeSelect';
import {
  BrowserSafeTreeSelect,
  buildDataSyncConnectionTreeData,
  defaultExpandedGroupValues,
  firstMatchingConnectionValue,
  type DataSyncConnectionTreeDataNode,
} from '../data-sync/DataSyncConnectionTreeSelect';
import '../data-sync/DataSyncWorkbench.css';
import './WorkbenchConnectionTreeSelect.css';

const CONNECTION_VALUE_PREFIX = 'connection:';
const FULL_NAME_TOOLTIP_DELAY_SECONDS = 0.8;

export interface WorkbenchConnectionTreeSelectProps {
  connections: SavedConnection[];
  value: string;
  onChange: (connectionId: string) => void;
  fallbackConnection?: SavedConnection | null;
  connectionTags?: ConnectionTag[];
  sidebarRootOrder?: string[];
  rootSortMode?: ConnectionTag['sortMode'];
  rootConnectionSortMode?: ConnectionDisplaySortMode;
  disabled?: boolean;
  placeholder?: string;
  emptyText?: string;
  ariaLabel?: string;
  className?: string;
  popupClassName?: string;
  onOpenChange?: (open: boolean) => void;
  onCommit?: (connectionId: string) => void;
}

type WorkbenchConnectionTreeModel = {
  treeData: DataSyncConnectionTreeDataNode[];
  selectedValue: string | undefined;
  selectedConnectionName: string;
};

// 解析树数据与选中态：若当前 value 不在可选列表中，回退展示禁用态连接名而非暴露原始 connection:<id>。
const buildWorkbenchConnectionTreeModel = ({
  connections,
  storeConnections,
  fallbackConnection,
  value,
  connectionTags,
  sidebarRootOrder,
  rootSortMode,
  rootConnectionSortMode,
}: {
  connections: SavedConnection[];
  storeConnections: SavedConnection[];
  fallbackConnection?: SavedConnection | null;
  value: string;
  connectionTags: ConnectionTag[];
  sidebarRootOrder: string[];
  rootSortMode: ConnectionTag['sortMode'];
  rootConnectionSortMode: ConnectionDisplaySortMode;
}): WorkbenchConnectionTreeModel => {
  const selectableMatch = value ? connections.find((item) => item.id === value) : undefined;
  const fallbackMatch = !selectableMatch && value
    ? (fallbackConnection?.id === value ? fallbackConnection : storeConnections.find((item) => item.id === value))
    : undefined;
  const visibleConnections = fallbackMatch ? [fallbackMatch, ...connections] : connections;
  const disabledIds = fallbackMatch ? new Set([fallbackMatch.id]) : undefined;
  const treeData = buildDataSyncConnectionTreeData(
    buildBatchConnectionTreeLayout({
      connections: visibleConnections,
      connectionTags,
      sidebarRootOrder,
      rootSortMode,
      rootConnectionSortMode,
    }),
    toBatchConnectionViews(visibleConnections),
    disabledIds,
  );
  const resolvedConnection = selectableMatch || fallbackMatch;
  return {
    treeData,
    selectedValue: resolvedConnection ? `${CONNECTION_VALUE_PREFIX}${resolvedConnection.id}` : undefined,
    selectedConnectionName: resolvedConnection?.name || '',
  };
};

const useWorkbenchConnectionTreeState = (props: WorkbenchConnectionTreeSelectProps) => {
  const storeConnections = useStore((state) => state?.connections) ?? [];
  const storeConnectionTags = useStore((state) => state?.connectionTags);
  const storeSidebarRootOrder = useStore((state) => state?.sidebarRootOrder);
  const storeRootSortMode = useStore((state) => state?.rootSortMode);
  const storeRootConnectionSortMode = useStore((state) => state?.rootConnectionSortMode);

  const connectionTags = props.connectionTags ?? storeConnectionTags ?? [];
  const sidebarRootOrder = props.sidebarRootOrder ?? storeSidebarRootOrder ?? [];
  const rootSortMode = props.rootSortMode ?? storeRootSortMode ?? 'manual';
  const rootConnectionSortMode = props.rootConnectionSortMode ?? storeRootConnectionSortMode ?? 'createdAt';

  const model = useMemo(
    () => buildWorkbenchConnectionTreeModel({
      connections: props.connections,
      storeConnections,
      fallbackConnection: props.fallbackConnection,
      value: props.value,
      connectionTags,
      sidebarRootOrder,
      rootSortMode,
      rootConnectionSortMode,
    }),
    [
      connectionTags,
      props.connections,
      props.fallbackConnection,
      props.value,
      rootConnectionSortMode,
      rootSortMode,
      sidebarRootOrder,
      storeConnections,
    ],
  );
  const selectedGroups = useMemo(
    () => defaultExpandedGroupValues(model.treeData, model.selectedValue || ''),
    [model.selectedValue, model.treeData],
  );
  const selectedGroupsSignature = selectedGroups.join('\u0000');
  const [expandedGroups, setExpandedGroups] = useState<string[]>(selectedGroups);
  const [searchValue, setSearchValue] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);

  useEffect(() => {
    setExpandedGroups(selectedGroups);
  }, [selectedGroupsSignature]);

  const commit = (nodeValue: string): boolean => {
    if (!nodeValue.startsWith(CONNECTION_VALUE_PREFIX)) return false;
    const connectionId = nodeValue.slice(CONNECTION_VALUE_PREFIX.length);
    if (!props.connections.some((connection) => connection.id === connectionId)) return false;
    setSearchValue('');
    setExpandedGroups(defaultExpandedGroupValues(model.treeData, nodeValue));
    props.onChange(connectionId);
    props.onCommit?.(connectionId);
    return true;
  };

  return {
    ...model,
    expandedGroups,
    setExpandedGroups,
    searchValue,
    setSearchValue,
    dropdownOpen,
    setDropdownOpen,
    commit,
  };
};

// 统一工作台连接树形选择器：复用侧栏分组树、图标与排序规则，
// 关闭态隐藏多余引擎后缀并加宽显示，下拉面板不截断长连接名。
export const WorkbenchConnectionTreeSelect: React.FC<WorkbenchConnectionTreeSelectProps> = (props) => {
  const {
    disabled = false,
    placeholder,
    emptyText,
    ariaLabel,
    className = '',
    popupClassName = '',
    onOpenChange,
  } = props;
  const state = useWorkbenchConnectionTreeState(props);

  return (
    <Tooltip
      title={state.selectedConnectionName || undefined}
      open={!state.selectedConnectionName || state.dropdownOpen ? false : undefined}
      mouseEnterDelay={FULL_NAME_TOOLTIP_DELAY_SECONDS}
      placement="topLeft"
    >
      <span className="gn-workbench-connection-tree-select-host">
        <BrowserSafeTreeSelect
          className={`gn-data-sync-connection-tree-select gn-workbench-connection-tree-select ${className}`.trim()}
          classNames={{
            popup: {
              root: `gn-data-sync-connection-tree-popup gn-workbench-connection-tree-popup ${popupClassName}`.trim(),
            },
          }}
          aria-label={ariaLabel}
          value={state.selectedValue}
          placeholder={placeholder}
          disabled={disabled}
          treeData={state.treeData}
          treeExpandedKeys={state.searchValue ? undefined : state.expandedGroups}
          onTreeExpand={(expandedKeys) => {
            if (!state.searchValue) state.setExpandedGroups(expandedKeys.map(String));
          }}
          treeExpandAction="click"
          listHeight={320}
          popupMatchSelectWidth={false}
          showSearch
          treeNodeFilterProp="searchText"
          searchValue={state.searchValue}
          onSearch={state.setSearchValue}
          filterTreeNode={(input, node) => (
            Boolean(input.trim()) && node.searchText.includes(input.trim().toLocaleLowerCase())
          )}
          notFoundContent={emptyText}
          onOpenChange={(open) => {
            state.setDropdownOpen(open);
            onOpenChange?.(open);
          }}
          onInputKeyDown={(event) => {
            if (event.key !== 'Enter' || !state.searchValue) return;
            const match = firstMatchingConnectionValue(state.treeData, state.searchValue);
            if (!match) return;
            event.preventDefault();
            event.stopPropagation();
            state.commit(match);
          }}
          onChange={(next) => {
            if (next) state.commit(next);
          }}
        />
      </span>
    </Tooltip>
  );
};

export default WorkbenchConnectionTreeSelect;
