import React, { useMemo } from 'react';
import { Button, Checkbox, Empty, Input, Select, Tooltip } from 'antd';
import { AimOutlined, ApartmentOutlined, SearchOutlined, TableOutlined } from '@ant-design/icons';
import { t } from '../../i18n';
import { normalizeErQualifiedName } from '../dataGridErDiagramModel';
import {
  getDatabaseErNodeId,
  splitDatabaseErTableName,
  type DatabaseErRelation,
  type DatabaseErTableSnapshot,
} from './databaseErDiagramModel';

export interface DatabaseErDiagramTablePanelProps {
  tables: DatabaseErTableSnapshot[];
  selectedTableKeys: Set<string>;
  activeRelations: DatabaseErRelation[];
  searchKeyword: string;
  schemaFilter: string;
  onSearchChange: (value: string) => void;
  onSchemaFilterChange: (value: string) => void;
  onToggleTable: (tableKey: string) => void;
  onSelectAll: (tableKeys: string[]) => void;
  onClearSelection: () => void;
  onSelectRelatedOnly: () => void;
  onInvertSelection: (tableKeys: string[]) => void;
  onFocusTable: (nodeId: string, tableKey: string) => void;
}

const DatabaseErDiagramTablePanel: React.FC<DatabaseErDiagramTablePanelProps> = ({
  tables,
  selectedTableKeys,
  activeRelations,
  searchKeyword,
  schemaFilter,
  onSearchChange,
  onSchemaFilterChange,
  onToggleTable,
  onSelectAll,
  onClearSelection,
  onSelectRelatedOnly,
  onInvertSelection,
  onFocusTable,
}) => {
  const relationCountByTable = useMemo(() => {
    const map = new Map<string, number>();
    activeRelations.forEach((rel) => {
      const source = normalizeErQualifiedName(rel.sourceTableName);
      const target = normalizeErQualifiedName(rel.targetTableName);
      map.set(source, (map.get(source) || 0) + 1);
      if (target !== source) {
        map.set(target, (map.get(target) || 0) + 1);
      }
    });
    return map;
  }, [activeRelations]);

  const schemas = useMemo(() => {
    const set = new Set<string>();
    tables.forEach((table) => {
      const { schemaName } = splitDatabaseErTableName(table.tableName);
      if (schemaName) {
        set.add(schemaName);
      }
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [tables]);

  const filteredTables = useMemo(() => {
    const keyword = searchKeyword.trim().toLowerCase();
    return tables.filter((table) => {
      const { schemaName } = splitDatabaseErTableName(table.tableName);
      if (schemaFilter && schemaName.toLowerCase() !== schemaFilter.toLowerCase()) {
        return false;
      }
      if (!keyword) {
        return true;
      }
      return (
        table.tableName.toLowerCase().includes(keyword)
        || table.comment.toLowerCase().includes(keyword)
      );
    });
  }, [schemaFilter, searchKeyword, tables]);

  const filteredKeys = useMemo(
    () => filteredTables.map((table) => normalizeErQualifiedName(table.tableName)),
    [filteredTables],
  );

  return (
    <aside className="gn-db-er-sidebar" data-db-er-table-panel="true">
      <div className="gn-db-er-sidebar-header">
        <div className="gn-db-er-sidebar-title">
          <TableOutlined />
          <span>{t('er_diagram.panel.tables_title')}</span>
          <em>{selectedTableKeys.size}/{tables.length}</em>
        </div>
        <Input
          size="small"
          allowClear
          prefix={<SearchOutlined />}
          value={searchKeyword}
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder={t('er_diagram.panel.search_placeholder')}
          data-db-er-table-search="true"
        />
        {schemas.length > 1 && (
          <Select
            size="small"
            allowClear
            value={schemaFilter || undefined}
            onChange={(value) => onSchemaFilterChange(value || '')}
            placeholder={t('er_diagram.panel.all_schemas')}
            options={schemas.map((schema) => ({ label: schema, value: schema }))}
            className="gn-db-er-schema-select"
          />
        )}
        <div className="gn-db-er-sidebar-quick-actions">
          <Button
            size="small"
            type="text"
            data-db-er-action="select-all"
            onClick={() => onSelectAll(filteredKeys)}
          >
            {t('er_diagram.panel.select_all')}
          </Button>
          <Button
            size="small"
            type="text"
            data-db-er-action="select-related"
            onClick={onSelectRelatedOnly}
          >
            {t('er_diagram.panel.select_related')}
          </Button>
          <Button
            size="small"
            type="text"
            data-db-er-action="invert-selection"
            onClick={() => onInvertSelection(filteredKeys)}
          >
            {t('er_diagram.panel.invert')}
          </Button>
          <Button
            size="small"
            type="text"
            data-db-er-action="clear-selection"
            onClick={onClearSelection}
          >
            {t('er_diagram.panel.clear')}
          </Button>
        </div>
      </div>

      <div className="gn-db-er-sidebar-list">
        {filteredTables.length === 0 ? (
          <div className="gn-db-er-sidebar-empty">
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('er_diagram.panel.empty_match')} />
          </div>
        ) : (
          filteredTables.map((table) => {
            const tableKey = normalizeErQualifiedName(table.tableName);
            const checked = selectedTableKeys.has(tableKey);
            const relCount = relationCountByTable.get(tableKey) || 0;
            const nodeId = getDatabaseErNodeId(table.tableName);
            return (
              <div
                key={tableKey}
                className={`gn-db-er-table-row${checked ? ' is-checked' : ''}`}
                data-db-er-table-row={table.tableName}
              >
                <Checkbox
                  checked={checked}
                  onChange={() => onToggleTable(tableKey)}
                  aria-label={table.tableName}
                />
                <button
                  type="button"
                  className="gn-db-er-table-row-main"
                  title={table.comment ? `${table.tableName} - ${table.comment}` : table.tableName}
                  onClick={() => onFocusTable(nodeId, tableKey)}
                >
                  <span className="gn-db-er-table-row-name">{table.tableName}</span>
                  <span className="gn-db-er-table-row-meta">
                    <span>{table.columns.length}</span>
                    {relCount > 0 && (
                      <span className="is-rel">
                        <ApartmentOutlined />
                        {relCount}
                      </span>
                    )}
                  </span>
                </button>
                {checked && (
                  <Tooltip title={t('er_diagram.panel.locate_on_canvas')}>
                    <Button
                      size="small"
                      type="text"
                      className="gn-db-er-table-row-locate"
                      icon={<AimOutlined />}
                      onClick={() => onFocusTable(nodeId, tableKey)}
                    />
                  </Tooltip>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};

export default DatabaseErDiagramTablePanel;
