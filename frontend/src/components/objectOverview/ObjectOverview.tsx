import React, { useCallback, useMemo } from 'react';
import { Empty, Input, Spin, Tooltip } from 'antd';
import { EyeOutlined, FunctionOutlined, ReloadOutlined, SearchOutlined, FieldTimeOutlined } from '@ant-design/icons';

import { noAutoCapInputProps } from '../../utils/inputAutoCap';
import { t } from '../../i18n';
import { useVirtualListWindow } from '../../hooks/useVirtualListWindow';
import type { TabData } from '../../types';
import { ObjectOverviewContextMenuPortal } from './ObjectOverviewContextMenu';
import type { ObjectListKind, ObjectOverviewRow } from './objectOverviewModel';
import { useObjectOverviewState } from './hooks/useObjectOverviewState';
import { useObjectOverviewInteraction } from './hooks/useObjectOverviewInteraction';
import './ObjectOverview.css';

export interface ObjectOverviewProps {
  tab: TabData;
}

const ObjectOverviewRowItem: React.FC<{
  row: ObjectOverviewRow;
  kind: ObjectListKind;
  kindIcon: React.ReactNode;
  selected: boolean;
  onOpen: (row: ObjectOverviewRow) => void;
  onContextMenu: (event: React.MouseEvent, row: ObjectOverviewRow) => void;
  onCopyName: (row: ObjectOverviewRow) => void;
}> = ({ row, kind, kindIcon, selected, onOpen, onContextMenu, onCopyName }) => (
  <div
    role="listitem"
    data-table-overview-select={row.name}
    className={`gn-object-overview-row${selected ? ' is-selected' : ''}`}
    onDoubleClick={() => onOpen(row)}
    onContextMenu={(event) => onContextMenu(event, row)}
    onKeyDown={(event) => {
      if (event.key === 'Enter') onOpen(row);
    }}
    tabIndex={0}
    title={t('object_overview.row.open_hint', { name: row.name })}
  >
    <span className="gn-object-overview-row-icon">{kindIcon}</span>
    <span className="gn-object-overview-row-name">{row.name}</span>
    {kind === 'routines' && row.subType && (
      <span className={`gn-object-overview-row-type${row.subType === 'PROCEDURE' ? ' is-procedure' : ''}`}>
        {t(row.subType === 'PROCEDURE' ? 'sidebar.object.procedure' : 'sidebar.object.function')}
      </span>
    )}
    <span
      role="button"
      aria-label={t('object_overview.row.copy_name')}
      title={t('object_overview.row.copy_name')}
      className="gn-object-overview-row-copy"
      onClick={(event) => {
        event.stopPropagation();
        onCopyName(row);
      }}
    >
      {t('object_overview.row.copy_name')}
    </span>
  </div>
);

// 视图 / 函数 / 事件对象列表页：与 TableOverview 保持一致的多选、拖选、快捷复制/粘贴与右键菜单交互。
const ObjectOverview: React.FC<ObjectOverviewProps> = ({ tab }) => {
  const {
    kind, filteredRows, loading, unsupported, searchText, setSearchText,
    connection, schemaName, loadData, openObject, handleCopyName,
  } = useObjectOverviewState({ tab });
  const orderedNames = useMemo(() => filteredRows.map((row) => row.name), [filteredRows]);
  const interaction = useObjectOverviewInteraction({
    tab,
    kind,
    connection,
    schemaName,
    loading,
    orderedNames,
    loadData,
  });
  const virtualWindow = useVirtualListWindow({
    itemCount: filteredRows.length,
    itemHeight: 34,
    overscan: 12,
    resetKey: `${tab.id}::${searchText}`,
  });
  const bindContentRef = useCallback((node: HTMLDivElement | null) => {
    interaction.contentRef.current = node;
    virtualWindow.containerRef(node);
  }, [interaction.contentRef, virtualWindow.containerRef]);
  const visibleRows = virtualWindow.isVirtualized
    ? filteredRows.slice(virtualWindow.startIndex, virtualWindow.endIndex)
    : filteredRows;

  if (loading) {
    return (
      <div className="gn-object-overview" data-object-kind={kind}>
        <div className="gn-object-overview-loading">
          <Spin size="large" />
        </div>
      </div>
    );
  }

  const headerTitle = [tab.dbName, schemaName].filter(Boolean).join(' · ');
  const kindIcon = kind === 'views' ? <EyeOutlined /> : kind === 'events' ? <FieldTimeOutlined /> : <FunctionOutlined />;
  const emptyKey = kind === 'views'
    ? 'object_overview.empty.no_views'
    : kind === 'events' ? 'object_overview.empty.no_events' : 'object_overview.empty.no_routines';

  return (
    <div className="gn-object-overview" data-object-kind={kind}>
      <div className="gn-object-overview-header">
        <span className="gn-object-overview-icon">{kindIcon}</span>
        <span className="gn-object-overview-title">{headerTitle}</span>
        <span className="gn-object-overview-summary">
          {t('object_overview.summary.count', { count: filteredRows.length })}
        </span>
        <div className="gn-object-overview-spacer" />
        <Input
          {...noAutoCapInputProps}
          placeholder={t('object_overview.placeholder.search')}
          prefix={<SearchOutlined />}
          value={searchText}
          onChange={e => setSearchText(e.target.value)}
          allowClear
          size="small"
        />
        <Tooltip title={t('object_overview.tooltip.refresh')}>
          <ReloadOutlined className="gn-object-overview-refresh" onClick={loadData} />
        </Tooltip>
      </div>
      <div ref={bindContentRef} className="gn-object-overview-content" onScroll={virtualWindow.onScroll}>
        {unsupported ? (
          <Empty description={t('object_overview.empty.unsupported')} />
        ) : filteredRows.length === 0 ? (
          <Empty description={searchText ? t('object_overview.empty.no_matches') : t(emptyKey)} />
        ) : (
          <div
            className="gn-object-overview-list"
            role="list"
            style={virtualWindow.isVirtualized
              ? { paddingTop: virtualWindow.paddingTop, paddingBottom: virtualWindow.paddingBottom }
              : undefined}
          >
            {visibleRows.map((row) => (
              <ObjectOverviewRowItem
                key={`${row.name}-${row.subType || ''}`}
                row={row}
                kind={kind}
                kindIcon={kindIcon}
                selected={interaction.selection.isSelected(row.name)}
                onOpen={openObject}
                onContextMenu={interaction.handleRowContextMenu}
                onCopyName={(item) => { void handleCopyName(item); }}
              />
            ))}
          </div>
        )}
      </div>
      <ObjectOverviewContextMenuPortal
        contextMenu={interaction.contextMenu}
        portalRef={interaction.contextMenuPortalRef}
        kind={kind}
        dbName={tab.dbName || ''}
        schemaName={schemaName}
        selectedNames={interaction.selection.selectedNames}
        shortcutPlatform={interaction.activeShortcutPlatform}
        viewActions={interaction.viewActions}
        onMultiViewAction={interaction.handleMultiViewAction}
        onOpenObject={openObject}
        onClose={interaction.closeContextMenu}
      />
      {!connection && (
        <div className="gn-object-overview-missing-connection">
          {t('object_overview.message.missing_connection')}
        </div>
      )}
    </div>
  );
};

export default ObjectOverview;
