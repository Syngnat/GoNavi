import React from 'react';
import { Button, Checkbox, Input, Table, Tooltip } from 'antd';
import type { TableColumnsType } from 'antd';
import { SearchOutlined } from '@ant-design/icons';
import type {
  DataGridColumnValueCount,
  DataGridColumnValueCountSortOrder,
} from '../../../utils/dataGridClientFilter';
import type { FilterValueSelection } from '../../../utils/sql';
import { GonaviSlidingActivePill } from '../../../ui-kit/primitives/SlidingActivePill';
import type { DataGridColumnTitleTranslate } from '../../DataGridColumnTitle';
import type {
  ColumnValueCountsSource,
  DatabaseColumnValueCountsProvider,
} from './columnValueCountsTypes';
import { useColumnValueCountsSectionState } from './useColumnValueCountsSectionState';
import './dataGridColumnValueCounts.css';

export interface DataGridColumnValueCountsSectionProps {
  popoverOpen: boolean;
  darkMode: boolean;
  translate: DataGridColumnTitleTranslate;
  currentValueCounts: DataGridColumnValueCount[] | undefined;
  databaseValueCounts?: DatabaseColumnValueCountsProvider | null;
  draftValueSelection: FilterValueSelection;
  onChangeDraftValueSelection: React.Dispatch<React.SetStateAction<FilterValueSelection>>;
  supportsExcludeValueSelection: boolean;
  isExcludeValueSelection: boolean;
  onSelectIncludeMode: () => void;
  onSelectExcludeMode: () => void;
}

const RefreshGlyph: React.FC = () => (
  <svg width="11" height="11" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path
      d="M13.5 8a5.5 5.5 0 1 1-1.35-3.61M13.5 2.5v2.6h-2.6"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const OverflowAwareValueText: React.FC<{ text: string }> = ({ text }) => {
  const [overflowed, setOverflowed] = React.useState(false);
  const handleMouseEnter = (event: React.MouseEvent<HTMLSpanElement>) => {
    const el = event.currentTarget;
    setOverflowed(el.scrollWidth > el.clientWidth + 1);
  };
  const content = (
    <span className="gn-col-filter-vc-cell-text" onMouseEnter={handleMouseEnter}>
      {text}
    </span>
  );
  if (!overflowed) return content;
  return (
    <Tooltip title={<span className="gn-col-filter-vc-tooltip-body">{text}</span>}>
      {content}
    </Tooltip>
  );
};

const ValueCountsHeader: React.FC<{
  showDatabaseSwitch: boolean;
  sourceMode: ColumnValueCountsSource;
  popoverOpen: boolean;
  translate: DataGridColumnTitleTranslate;
  supportsExcludeValueSelection: boolean;
  isExcludeValueSelection: boolean;
  onSelectSourceMode: (mode: ColumnValueCountsSource) => void;
  onSelectIncludeMode: () => void;
  onSelectExcludeMode: () => void;
}> = ({
  showDatabaseSwitch,
  sourceMode,
  popoverOpen,
  translate,
  supportsExcludeValueSelection,
  isExcludeValueSelection,
  onSelectSourceMode,
  onSelectIncludeMode,
  onSelectExcludeMode,
}) => {
  const sourceSwitchRef = React.useRef<HTMLDivElement | null>(null);
  const selectionModeRef = React.useRef<HTMLDivElement | null>(null);
  return (
    <div className="gn-col-filter-vc-header">
      {showDatabaseSwitch ? (
        <div
          ref={sourceSwitchRef}
          className="gn-col-filter-source-switch"
          role="tablist"
          aria-label={translate('data_grid.filter.value_counts.source_label')}
        >
          <GonaviSlidingActivePill
            containerRef={sourceSwitchRef}
            activeSelector=".gn-col-filter-source-btn.is-active"
            deps={[sourceMode, popoverOpen]}
            className="gn-col-filter-source-pill"
          />
          <button
            type="button"
            role="tab"
            aria-selected={sourceMode === 'current'}
            data-grid-column-value-source-tab="current"
            className={`gn-col-filter-source-btn${sourceMode === 'current' ? ' is-active' : ''}`}
            onClick={() => onSelectSourceMode('current')}
          >
            {translate('data_grid.filter.value_counts.source_current')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sourceMode === 'database'}
            data-grid-column-value-source-tab="database"
            className={`gn-col-filter-source-btn${sourceMode === 'database' ? ' is-active' : ''}`}
            onClick={() => onSelectSourceMode('database')}
          >
            {translate('data_grid.filter.value_counts.source_database')}
          </button>
        </div>
      ) : (
        <div className="gn-col-filter-vc-title">
          {translate('data_grid.filter.value_counts.title')}
        </div>
      )}
      {supportsExcludeValueSelection && (
        <div
          ref={selectionModeRef}
          role="group"
          aria-label={translate('data_grid.filter.value_counts.title')}
          className={`gn-col-filter-selection-mode${isExcludeValueSelection ? ' is-exclude' : ''}`}
        >
          <GonaviSlidingActivePill
            containerRef={selectionModeRef}
            activeSelector=".gn-col-filter-selection-mode-btn[aria-pressed='true']"
            deps={[isExcludeValueSelection, popoverOpen]}
            className="gn-col-filter-selection-mode-pill"
          />
          <button
            type="button"
            data-grid-column-value-selection-mode="include"
            aria-pressed={!isExcludeValueSelection}
            className={`gn-col-filter-selection-mode-btn${!isExcludeValueSelection ? ' is-include-active' : ''}`}
            onClick={onSelectIncludeMode}
          >
            {translate('data_grid.filter.value_counts.mode_include')}
          </button>
          <button
            type="button"
            data-grid-column-value-selection-mode="exclude"
            aria-pressed={isExcludeValueSelection}
            className={`gn-col-filter-selection-mode-btn${isExcludeValueSelection ? ' is-exclude-active' : ''}`}
            onClick={onSelectExcludeMode}
          >
            {translate('data_grid.filter.value_counts.mode_exclude')}
          </button>
        </div>
      )}
    </div>
  );
};

const ValueCountsMetaBar: React.FC<{
  isDatabaseMode: boolean;
  dbLoading: boolean;
  hasDbResult: boolean;
  crossFiltered: boolean;
  summaryText: string;
  translate: DataGridColumnTitleTranslate;
  onCancel: () => void;
  onRefresh: () => void;
}> = ({
  isDatabaseMode,
  dbLoading,
  hasDbResult,
  crossFiltered,
  summaryText,
  translate,
  onCancel,
  onRefresh,
}) => {
  if (!summaryText && !isDatabaseMode) return null;
  return (
    <div className="gn-col-filter-vc-meta" data-grid-column-value-summary="true">
      <div className="gn-col-filter-vc-summary-group">
        {isDatabaseMode && dbLoading && hasDbResult && (
          <span className="gn-col-filter-spinner is-inline" aria-hidden="true" />
        )}
        <span className="gn-col-filter-vc-summary" title={summaryText}>
          {summaryText}
        </span>
        {isDatabaseMode && crossFiltered && (
          <span
            className="gn-col-filter-vc-cross-badge"
            title={translate('data_grid.filter.value_counts.cross_filtered_tooltip')}
          >
            {translate('data_grid.filter.value_counts.cross_filtered_badge')}
          </span>
        )}
      </div>
      {isDatabaseMode && (
        <div className="gn-col-filter-vc-actions">
          {dbLoading ? (
            <button
              type="button"
              data-grid-column-value-db-cancel="true"
              className="gn-col-filter-vc-icon-btn gn-col-filter-vc-cancel-btn"
              onClick={onCancel}
            >
              {translate('data_grid.filter.value_counts.cancel')}
            </button>
          ) : (
            <button
              type="button"
              data-grid-column-value-db-refresh="true"
              className="gn-col-filter-vc-icon-btn"
              title={translate('data_grid.filter.value_counts.refresh_tooltip')}
              aria-label={translate('data_grid.filter.value_counts.refresh_tooltip')}
              onClick={onRefresh}
            >
              <RefreshGlyph />
            </button>
          )}
        </div>
      )}
    </div>
  );
};

const HiddenSelectedValueChips: React.FC<{
  visibleItems: DataGridColumnValueCount[];
  draftValueSelection: FilterValueSelection;
  onChangeDraftValueSelection: React.Dispatch<React.SetStateAction<FilterValueSelection>>;
  translate: DataGridColumnTitleTranslate;
}> = ({ visibleItems, draftValueSelection, onChangeDraftValueSelection, translate }) => {
  const visibleValueSet = new Set(
    visibleItems.filter((item) => item.kind === 'value').map((item) => item.display),
  );
  const hasVisibleNull = visibleItems.some((item) => item.kind === 'nullish');
  const hasVisibleEmpty = visibleItems.some((item) => item.kind === 'empty');

  const hiddenEntries: Array<{ key: string; label: string; remove: () => void }> = [];
  if (draftValueSelection.includeNull && !hasVisibleNull) {
    hiddenEntries.push({
      key: 'nullish',
      label: translate('data_grid.filter.value_counts.nullish'),
      remove: () => onChangeDraftValueSelection((cur) => ({ values: cur.values, ...(cur.includeEmpty ? { includeEmpty: true } : {}) })),
    });
  }
  if (draftValueSelection.includeEmpty && !hasVisibleEmpty) {
    hiddenEntries.push({
      key: 'empty',
      label: translate('data_grid.filter.value_counts.empty'),
      remove: () => onChangeDraftValueSelection((cur) => ({ values: cur.values, ...(cur.includeNull ? { includeNull: true } : {}) })),
    });
  }
  draftValueSelection.values.forEach((val) => {
    if (!visibleValueSet.has(val)) {
      hiddenEntries.push({
        key: `value:${val}`,
        label: val,
        remove: () => onChangeDraftValueSelection((cur) => ({
          ...cur,
          values: cur.values.filter((item) => item !== val),
        })),
      });
    }
  });

  if (hiddenEntries.length === 0) return null;
  return (
    <div className="gn-col-filter-vc-hidden-selected" data-grid-column-value-hidden-selected="true">
      {hiddenEntries.map((entry) => (
        <span key={entry.key} className="gn-col-filter-vc-selected-chip" title={entry.label}>
          <span className="gn-col-filter-vc-selected-chip-label">{entry.label}</span>
          <button
            type="button"
            className="gn-col-filter-vc-selected-chip-remove"
            data-grid-column-value-remove-chip={entry.key}
            aria-label={entry.label}
            onClick={entry.remove}
          >
            ×
          </button>
        </span>
      ))}
    </div>
  );
};

const ValueCountsStatusView: React.FC<{
  kind: 'loading' | 'error' | 'cancelled';
  text: string;
  translate: DataGridColumnTitleTranslate;
  onCancel: () => void;
  onRetry: () => void;
  onSwitchCurrent: () => void;
}> = ({ kind, text, translate, onCancel, onRetry, onSwitchCurrent }) => (
  <div
    className={`gn-col-filter-vc-state${kind === 'error' ? ' is-error' : ''}`}
    data-grid-column-value-db-state={kind}
  >
    {kind === 'loading' && <span className="gn-col-filter-spinner" aria-hidden="true" />}
    <div className="gn-col-filter-vc-state-text" title={text}>
      {text}
    </div>
    <div className="gn-col-filter-vc-state-actions">
      {kind === 'loading' ? (
        <Button size="small" onClick={onCancel}>
          {translate('data_grid.filter.value_counts.cancel')}
        </Button>
      ) : (
        <>
          <Button size="small" onClick={onRetry}>
            {translate('data_grid.filter.value_counts.retry')}
          </Button>
          <Button size="small" onClick={onSwitchCurrent}>
            {translate('data_grid.filter.value_counts.switch_to_current')}
          </Button>
        </>
      )}
    </div>
  </div>
);

const buildValueCountTableColumns = ({
  translate,
  filteredValueCounts,
  valueCountSortOrder,
  draftValueSelection,
  getValueCountDisplay,
  onChangeDraftValueSelection,
}: {
  translate: DataGridColumnTitleTranslate;
  filteredValueCounts: DataGridColumnValueCount[];
  valueCountSortOrder: DataGridColumnValueCountSortOrder;
  draftValueSelection: FilterValueSelection;
  getValueCountDisplay: (item: DataGridColumnValueCount) => string;
  onChangeDraftValueSelection: React.Dispatch<React.SetStateAction<FilterValueSelection>>;
}): TableColumnsType<DataGridColumnValueCount> => {
  const isSelected = (item: DataGridColumnValueCount) => {
    if (item.kind === 'nullish') return !!draftValueSelection.includeNull;
    if (item.kind === 'empty') return !!draftValueSelection.includeEmpty;
    return draftValueSelection.values.includes(item.display);
  };
  const areAllSelected = filteredValueCounts.length > 0 && filteredValueCounts.every(isSelected);
  const hasAnySelected = filteredValueCounts.some(isSelected);

  const toggleItem = (item: DataGridColumnValueCount) => {
    onChangeDraftValueSelection((current) => {
      if (item.kind === 'nullish') return { ...current, includeNull: !current.includeNull };
      if (item.kind === 'empty') return { ...current, includeEmpty: !current.includeEmpty };
      const values = current.values.includes(item.display)
        ? current.values.filter((value) => value !== item.display)
        : [...current.values, item.display];
      return { ...current, values };
    });
  };

  const toggleAll = () => {
    onChangeDraftValueSelection((current) => {
      const nextValues = new Set(current.values);
      let includeNull = !!current.includeNull;
      let includeEmpty = !!current.includeEmpty;
      filteredValueCounts.forEach((item) => {
        if (item.kind === 'nullish') includeNull = !areAllSelected;
        else if (item.kind === 'empty') includeEmpty = !areAllSelected;
        else if (areAllSelected) nextValues.delete(item.display);
        else nextValues.add(item.display);
      });
      return {
        values: Array.from(nextValues),
        ...(includeNull ? { includeNull: true } : {}),
        ...(includeEmpty ? { includeEmpty: true } : {}),
      };
    });
  };

  return [
    {
      key: 'select',
      width: 32,
      align: 'center',
      title: (
        <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '100%' }}>
          <Checkbox
            data-grid-column-value-select-all="true"
            aria-label={translate('data_grid.filter.value_counts.select_all')}
            title={translate('data_grid.filter.value_counts.select_all')}
            checked={areAllSelected}
            indeterminate={hasAnySelected && !areAllSelected}
            disabled={filteredValueCounts.length === 0}
            onChange={toggleAll}
          />
        </span>
      ),
      render: (_value, item) => (
        <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '100%' }}>
          <Checkbox
            data-grid-column-value-count-kind={item.kind}
            title={getValueCountDisplay(item)}
            checked={isSelected(item)}
            onChange={() => toggleItem(item)}
          />
        </span>
      ),
    },
    {
      key: 'value',
      dataIndex: 'display',
      title: translate('data_grid.filter.value_counts.value'),
      ellipsis: { showTitle: false },
      render: (_value, item) => <OverflowAwareValueText text={getValueCountDisplay(item)} />,
    },
    {
      key: 'count',
      dataIndex: 'count',
      width: 68,
      align: 'right',
      title: translate('data_grid.filter.value_counts.count'),
      sorter: true,
      sortOrder: valueCountSortOrder,
    },
  ];
};

const ValueCountsTableView: React.FC<{
  isDatabaseMode: boolean;
  dbLoading: boolean;
  dbError: string;
  hasDbResult: boolean;
  showDatabaseSwitch: boolean;
  emptyTableText: string;
  columns: TableColumnsType<DataGridColumnValueCount>;
  dataSource: DataGridColumnValueCount[];
  onChangeSortOrder: (order: DataGridColumnValueCountSortOrder) => void;
}> = ({
  isDatabaseMode,
  dbLoading,
  dbError,
  hasDbResult,
  showDatabaseSwitch,
  emptyTableText,
  columns,
  dataSource,
  onChangeSortOrder,
}) => (
  <div
    className={`data-grid-column-value-counts-table gn-col-filter-vc-table-wrap${isDatabaseMode && dbLoading ? ' is-refreshing' : ''}`}
    data-grid-column-value-counts="true"
  >
    {isDatabaseMode && dbError && hasDbResult && (
      <div className="gn-col-filter-vc-state-text gn-col-filter-vc-inline-error" title={dbError}>
        {dbError}
      </div>
    )}
    <Table<DataGridColumnValueCount>
      bordered
      columns={columns}
      dataSource={dataSource}
      locale={{ emptyText: emptyTableText }}
      pagination={false}
      rowHoverable={false}
      rowKey="key"
      scroll={{ x: showDatabaseSwitch ? 276 : 240, y: 180 }}
      showSorterTooltip={{ target: 'sorter-icon' }}
      size="small"
      sortDirections={['descend', 'ascend', 'descend']}
      tableLayout="fixed"
      virtual
      onChange={(_pagination, _filters, sorter) => {
        const nextSortOrder = Array.isArray(sorter) ? sorter[0]?.order : sorter.order;
        onChangeSortOrder(nextSortOrder === 'ascend' ? 'ascend' : 'descend');
      }}
    />
  </div>
);

const DataGridColumnValueCountsSection: React.FC<DataGridColumnValueCountsSectionProps> = ({
  popoverOpen,
  darkMode,
  translate,
  currentValueCounts,
  databaseValueCounts,
  draftValueSelection,
  onChangeDraftValueSelection,
  supportsExcludeValueSelection,
  isExcludeValueSelection,
  onSelectIncludeMode,
  onSelectExcludeMode,
}) => {
  const state = useColumnValueCountsSectionState({
    popoverOpen,
    translate,
    currentValueCounts,
    databaseValueCounts,
  });

  const isDatabaseMode = state.sourceMode === 'database';
  const showDatabaseSwitch = Boolean(databaseValueCounts);
  const searchPlaceholder = !isDatabaseMode
    ? translate('data_grid.filter.value_counts.search_placeholder')
    : (state.dbBaseResult?.truncated
      ? translate('data_grid.filter.value_counts.db_search_truncated_placeholder')
      : translate('data_grid.filter.value_counts.db_search_placeholder'));
  const emptyTableText = isDatabaseMode
    ? translate('data_grid.filter.value_counts.db_no_matches')
    : translate('data_grid.filter.value_counts.no_matches');

  const columns = buildValueCountTableColumns({
    translate,
    filteredValueCounts: state.filteredValueCounts,
    valueCountSortOrder: state.valueCountSortOrder,
    draftValueSelection,
    getValueCountDisplay: state.getValueCountDisplay,
    onChangeDraftValueSelection,
  });

  const coldStateKind: 'loading' | 'error' | 'cancelled' | null = !isDatabaseMode || state.dbResult
    ? null
    : state.dbLoading
      ? 'loading'
      : state.dbError
        ? 'error'
        : state.dbCancelled
          ? 'cancelled'
          : null;

  return (
    <div
      className={`gn-col-filter-value-counts${darkMode ? ' is-dark' : ''}`}
      data-grid-column-value-source={state.sourceMode}
    >
      <ValueCountsHeader
        showDatabaseSwitch={showDatabaseSwitch}
        sourceMode={state.sourceMode}
        popoverOpen={popoverOpen}
        translate={translate}
        supportsExcludeValueSelection={supportsExcludeValueSelection}
        isExcludeValueSelection={isExcludeValueSelection}
        onSelectSourceMode={state.handleSelectSourceMode}
        onSelectIncludeMode={onSelectIncludeMode}
        onSelectExcludeMode={onSelectExcludeMode}
      />
      <ValueCountsMetaBar
        isDatabaseMode={isDatabaseMode}
        dbLoading={state.dbLoading}
        hasDbResult={Boolean(state.dbResult)}
        crossFiltered={Boolean(databaseValueCounts?.crossFiltered)}
        summaryText={state.summaryText}
        translate={translate}
        onCancel={state.handleCancelDatabaseQuery}
        onRefresh={state.handleRefreshDatabaseQuery}
      />
      <Input
        size="small"
        allowClear
        prefix={<SearchOutlined />}
        value={state.valueCountSearch}
        placeholder={searchPlaceholder}
        onPressEnter={state.handleSearchPressEnter}
        onChange={(event) => state.handleSearchChange(event.target.value)}
      />
      <HiddenSelectedValueChips
        visibleItems={state.sortedFilteredValueCounts}
        draftValueSelection={draftValueSelection}
        onChangeDraftValueSelection={onChangeDraftValueSelection}
        translate={translate}
      />
      {coldStateKind ? (
        <ValueCountsStatusView
          kind={coldStateKind}
          text={coldStateKind === 'error'
            ? state.dbError
            : coldStateKind === 'loading'
              ? translate('data_grid.filter.value_counts.loading')
              : translate('data_grid.filter.value_counts.cancelled')}
          translate={translate}
          onCancel={state.handleCancelDatabaseQuery}
          onRetry={state.handleRefreshDatabaseQuery}
          onSwitchCurrent={() => state.handleSelectSourceMode('current')}
        />
      ) : (
        <ValueCountsTableView
          isDatabaseMode={isDatabaseMode}
          dbLoading={state.dbLoading}
          dbError={state.dbError}
          hasDbResult={Boolean(state.dbResult)}
          showDatabaseSwitch={showDatabaseSwitch}
          emptyTableText={emptyTableText}
          columns={columns}
          dataSource={state.sortedFilteredValueCounts}
          onChangeSortOrder={state.setValueCountSortOrder}
        />
      )}
    </div>
  );
};

export default DataGridColumnValueCountsSection;
