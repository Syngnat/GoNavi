import React, { useMemo, useState } from 'react';
import { Button, Empty, Input, Popconfirm, Popover, Segmented, Tooltip, message } from 'antd';
import {
  CopyOutlined,
  DeleteOutlined,
  DownOutlined,
  FolderOpenOutlined,
  PlusOutlined,
  RightOutlined,
  SearchOutlined,
  WarningOutlined,
} from '@ant-design/icons';

import { useI18n } from '../../i18n/provider';
import { useStore } from '../../store';
import type { TabData } from '../../types';
import {
  resolveConnectionAccentColor,
  resolveConnectionIconType,
} from '../../utils/connectionVisual';
import { noAutoCapInputProps } from '../../utils/inputAutoCap';
import { getDbIcon } from '../DatabaseIcons';
import { GnDatabaseIcon, GnFolderOpenIcon, GnSqlDocIcon } from '../icons/gnIcons';
import { TitlebarSavedQueryIcon } from '../titlebar/gonaviTitlebarObjectIcons';
import {
  buildSavedQueryOverviewRows,
  filterSavedQueryOverviewRows,
  groupSavedQueryOverviewRows,
  type SavedQueriesGroupMode,
  type SavedQueriesScopeMode,
  type SavedQueryOverviewRow,
  type SavedQueryOverviewSection,
} from './savedQueriesOverviewModel';
import SavedQuerySqlHoverPreview from './SavedQuerySqlHoverPreview';
import './SavedQueriesOverview.css';

export interface SavedQueriesOverviewProps {
  tab: TabData;
}

const renderSectionIcon = (section: SavedQueryOverviewSection) => {
  if (section.kind === 'connection' && section.connection) {
    const iconType = resolveConnectionIconType(section.connection);
    const iconColor = resolveConnectionAccentColor(section.connection);
    return getDbIcon(iconType, iconColor, 16);
  }
  if (section.kind === 'unmatched') {
    return <WarningOutlined className="gn-saved-queries-overview-warn-icon" />;
  }
  return <GnFolderOpenIcon />;
};

// Navicat 布局顶栏「已存查询」对应的独立总览标签页：按连接/库或手动分组展示，支持检索、打开、复制 SQL 与删除。
const SavedQueriesOverview: React.FC<SavedQueriesOverviewProps> = ({ tab }) => {
  const { t } = useI18n();
  const savedQueries = useStore((state) => state.savedQueries);
  const savedQueryGroups = useStore((state) => state.savedQueryGroups);
  const connections = useStore((state) => state.connections);
  const activeContext = useStore((state) => state.activeContext);
  const addTab = useStore((state) => state.addTab);
  const setActiveContext = useStore((state) => state.setActiveContext);
  const deleteQuery = useStore((state) => state.deleteQuery);

  const [searchText, setSearchText] = useState('');
  const [scope, setScope] = useState<SavedQueriesScopeMode>('all');
  const [groupMode, setGroupMode] = useState<SavedQueriesGroupMode>('connection');
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [selectedId, setSelectedId] = useState('');

  const effectiveConnectionId = String(activeContext?.connectionId || tab.connectionId || '').trim();
  const effectiveDbName = String(activeContext?.dbName || tab.dbName || '').trim();
  const hasScopeTarget = effectiveConnectionId !== '';

  const allRows = useMemo(
    () => buildSavedQueryOverviewRows({
      savedQueries,
      connections,
      savedQueryGroups,
      untitledLabel: t('sidebar.tree.untitled_query'),
      unknownConnectionLabel: t('sidebar.tree.unknown_connection'),
    }),
    [connections, savedQueries, savedQueryGroups, t],
  );

  const hasManualGroups = useMemo(
    () => allRows.some((row) => row.groupPath !== ''),
    [allRows],
  );

  const effectiveScope: SavedQueriesScopeMode = hasScopeTarget ? scope : 'all';
  const effectiveGroupMode: SavedQueriesGroupMode = hasManualGroups ? groupMode : 'connection';

  const filteredRows = useMemo(
    () => filterSavedQueryOverviewRows({
      rows: allRows,
      scope: effectiveScope,
      activeConnectionId: effectiveConnectionId,
      activeDbName: effectiveDbName,
      searchText,
    }),
    [allRows, effectiveConnectionId, effectiveDbName, effectiveScope, searchText],
  );

  const sections = useMemo(
    () => groupSavedQueryOverviewRows({
      rows: filteredRows,
      connections,
      mode: effectiveGroupMode,
      activeConnectionId: effectiveConnectionId,
      defaultDatabaseLabel: t('sidebar.tree.default_database'),
      ungroupedLabel: t('sidebar.tree.ungrouped_saved_queries'),
    }),
    [connections, effectiveConnectionId, effectiveGroupMode, filteredRows, t],
  );

  const isSearching = searchText.trim() !== '';

  const toggleSectionCollapsed = (sectionKey: string) => {
    setCollapsedSections((prev) => ({ ...prev, [sectionKey]: !prev[sectionKey] }));
  };

  const openSavedQuery = (row: SavedQueryOverviewRow) => {
    const query = row.query;
    setSelectedId(query.id);
    if (query.connectionId) {
      setActiveContext({ connectionId: query.connectionId, dbName: query.dbName || '' });
    }
    addTab({
      id: query.id,
      title: row.displayName,
      type: 'query',
      connectionId: query.connectionId,
      dbName: query.dbName,
      query: query.sql,
      savedQueryId: query.id,
    });
  };

  const handleCreateNewQuery = () => {
    const fallbackConnId = effectiveConnectionId || connections[0]?.id || '';
    addTab({
      id: `query-${Date.now()}`,
      title: t('query.new'),
      type: 'query',
      connectionId: fallbackConnId,
      dbName: effectiveDbName,
      query: '',
    });
  };

  const handleCopySql = async (row: SavedQueryOverviewRow) => {
    try {
      await navigator.clipboard.writeText(row.query.sql || '');
      message.success(t('object_overview.saved_queries.copied_sql'));
    } catch {
      message.error(t('object_overview.saved_queries.copy_failed'));
    }
  };

  const handleDeleteQuery = async (row: SavedQueryOverviewRow) => {
    try {
      await deleteQuery(row.query.id);
      if (selectedId === row.query.id) setSelectedId('');
      message.success(t('object_overview.saved_queries.deleted'));
    } catch (error: unknown) {
      const detail = error instanceof Error ? error.message : String(error || '');
      message.error(detail || t('object_overview.saved_queries.delete_failed'));
    }
  };

  const scopeOptions = useMemo(() => {
    const options: Array<{ label: string; value: SavedQueriesScopeMode }> = [
      { label: t('object_overview.saved_queries.scope_all'), value: 'all' },
    ];
    if (effectiveConnectionId && effectiveDbName) {
      options.push({ label: t('object_overview.saved_queries.scope_current_db'), value: 'current-db' });
    } else if (effectiveConnectionId) {
      options.push({ label: t('object_overview.saved_queries.scope_current_connection'), value: 'current-connection' });
    }
    return options;
  }, [effectiveConnectionId, effectiveDbName, t]);

  const groupModeOptions = useMemo<Array<{ label: string; value: SavedQueriesGroupMode }>>(() => [
    { label: t('object_overview.saved_queries.group_by_connection'), value: 'connection' },
    { label: t('object_overview.saved_queries.group_by_folder'), value: 'folder' },
  ], [t]);

  const renderQueryRow = (row: SavedQueryOverviewRow) => {
    const showTargetBadge = effectiveGroupMode === 'folder';
    const targetLabel = showTargetBadge ? [row.connectionName, row.dbName].filter(Boolean).join(' / ') : '';
    const showFolderBadge = effectiveGroupMode === 'connection' && row.groupPath !== '';
    const hasSql = String(row.query.sql || '').trim() !== '';
    const fullTargetLabel = [row.connectionName, row.dbName].filter(Boolean).join(' / ');
    const sqlPreviewContent = hasSql ? (
      <SavedQuerySqlHoverPreview
        queryId={row.query.id}
        title={row.displayName}
        targetLabel={fullTargetLabel}
        sql={row.query.sql}
        connection={row.connection}
        onCopy={() => void handleCopySql(row)}
      />
    ) : null;

    const mainContent = (
      <div className="gn-saved-queries-overview-row-main">
        <span className="gn-saved-queries-overview-row-name">{row.displayName}</span>
        {(showFolderBadge || targetLabel) && (
          <span className="gn-saved-queries-overview-row-meta">
            {showFolderBadge && (
              <span className="gn-saved-queries-overview-badge">{row.groupPath}</span>
            )}
            {targetLabel && (
              <span className={`gn-saved-queries-overview-badge${row.unmatched ? ' is-unmatched' : ''}`}>
                {targetLabel}
              </span>
            )}
          </span>
        )}
      </div>
    );

    return (
      <div
        key={row.query.id}
        role="listitem"
        tabIndex={0}
        data-saved-query-id={row.query.id}
        className={`gn-saved-queries-overview-row${selectedId === row.query.id ? ' is-selected' : ''}`}
        onClick={() => setSelectedId(row.query.id)}
        onDoubleClick={() => openSavedQuery(row)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') openSavedQuery(row);
        }}
      >
        <span className="gn-saved-queries-overview-row-icon">
          <GnSqlDocIcon />
        </span>
        {sqlPreviewContent ? (
          <Popover
            trigger="hover"
            placement="bottomLeft"
            mouseEnterDelay={0.3}
            mouseLeaveDelay={0.12}
            destroyOnHidden
            overlayClassName="gn-saved-queries-sql-popover-overlay"
            content={sqlPreviewContent}
          >
            {mainContent}
          </Popover>
        ) : mainContent}
        <div
          className="gn-saved-queries-overview-row-actions"
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <Tooltip title={t('object_overview.saved_queries.action_open')}>
            <Button
              type="text"
              size="small"
              aria-label={t('object_overview.saved_queries.action_open')}
              icon={<FolderOpenOutlined />}
              onClick={() => openSavedQuery(row)}
            />
          </Tooltip>
          <Tooltip title={t('object_overview.saved_queries.action_copy_sql')}>
            <Button
              type="text"
              size="small"
              aria-label={t('object_overview.saved_queries.action_copy_sql')}
              icon={<CopyOutlined />}
              onClick={() => void handleCopySql(row)}
            />
          </Tooltip>
          <Popconfirm
            title={t('object_overview.saved_queries.delete_confirm', { name: row.displayName })}
            okText={t('common.delete')}
            cancelText={t('common.cancel')}
            okButtonProps={{ danger: true }}
            onConfirm={() => void handleDeleteQuery(row)}
          >
            <Tooltip title={t('common.delete')}>
              <Button
                type="text"
                size="small"
                danger
                aria-label={t('common.delete')}
                icon={<DeleteOutlined />}
              />
            </Tooltip>
          </Popconfirm>
        </div>
      </div>
    );
  };

  return (
    <div className="gn-saved-queries-overview" data-object-kind="saved-queries">
      <div className="gn-saved-queries-overview-header">
        <span className="gn-saved-queries-overview-icon">
          <TitlebarSavedQueryIcon size={15} />
        </span>
        <span className="gn-saved-queries-overview-title">
          {t('object_overview.title.saved_queries')}
        </span>
        <span className="gn-saved-queries-overview-summary">
          {t('object_overview.summary.count', { count: filteredRows.length })}
        </span>
        {scopeOptions.length > 1 && (
          <Segmented
            size="small"
            value={effectiveScope}
            options={scopeOptions}
            onChange={(value) => setScope(value as SavedQueriesScopeMode)}
          />
        )}
        {hasManualGroups && (
          <Segmented
            size="small"
            value={effectiveGroupMode}
            options={groupModeOptions}
            onChange={(value) => setGroupMode(value as SavedQueriesGroupMode)}
          />
        )}
        <div className="gn-saved-queries-overview-spacer" />
        <Input
          {...noAutoCapInputProps}
          className="gn-saved-queries-overview-search"
          placeholder={t('object_overview.saved_queries.search_placeholder')}
          prefix={<SearchOutlined />}
          value={searchText}
          onChange={(event) => setSearchText(event.target.value)}
          allowClear
          size="small"
        />
        <Button
          size="small"
          type="primary"
          icon={<PlusOutlined />}
          onClick={handleCreateNewQuery}
        >
          {t('query.new')}
        </Button>
      </div>

      <div className="gn-saved-queries-overview-content">
        {sections.length === 0 ? (
          <div className="gn-saved-queries-overview-empty">
            <Empty
              description={allRows.length === 0
                ? t('object_overview.saved_queries.empty')
                : t('object_overview.saved_queries.empty_filtered')}
            >
              {allRows.length === 0 && (
                <Button size="small" type="primary" icon={<PlusOutlined />} onClick={handleCreateNewQuery}>
                  {t('query.new')}
                </Button>
              )}
            </Empty>
          </div>
        ) : (
          <div className="gn-saved-queries-overview-groups">
            {sections.map((section) => {
              const collapsed = !isSearching && Boolean(collapsedSections[section.key]);
              return (
                <section
                  key={section.key}
                  className="gn-saved-queries-overview-group"
                  data-saved-query-group={section.key}
                >
                  <button
                    type="button"
                    className="gn-saved-queries-overview-group-header"
                    aria-expanded={!collapsed}
                    onClick={() => toggleSectionCollapsed(section.key)}
                  >
                    <span className="gn-saved-queries-overview-group-chevron" aria-hidden="true">
                      {collapsed ? <RightOutlined /> : <DownOutlined />}
                    </span>
                    <span className="gn-saved-queries-overview-group-icon" aria-hidden="true">
                      {renderSectionIcon(section)}
                    </span>
                    <span className="gn-saved-queries-overview-group-title">{section.title}</span>
                    {section.subtitle && (
                      <>
                        <span className="gn-saved-queries-overview-group-sep" aria-hidden="true">/</span>
                        <span className="gn-saved-queries-overview-group-subtitle">
                          <GnDatabaseIcon />
                          <span>{section.subtitle}</span>
                        </span>
                      </>
                    )}
                    <span className="gn-saved-queries-overview-group-count">{section.totalCount}</span>
                  </button>
                  {!collapsed && (
                    <div className="gn-saved-queries-overview-group-body">
                      {section.subGroups.map((subGroup) => (
                        <div key={subGroup.key} className="gn-saved-queries-overview-subgroup">
                          {subGroup.label && (
                            <div
                              className="gn-saved-queries-overview-subgroup-header"
                              data-saved-query-subgroup={subGroup.label}
                            >
                              <GnDatabaseIcon />
                              <span className="gn-saved-queries-overview-subgroup-label">{subGroup.label}</span>
                              <span className="gn-saved-queries-overview-subgroup-count">{subGroup.rows.length}</span>
                            </div>
                          )}
                          <div className="gn-saved-queries-overview-list" role="list">
                            {subGroup.rows.map(renderQueryRow)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

export default SavedQueriesOverview;
