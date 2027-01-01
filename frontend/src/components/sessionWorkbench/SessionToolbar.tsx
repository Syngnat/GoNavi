import { ReloadOutlined, SearchOutlined, SettingOutlined, StopOutlined } from '@ant-design/icons';
import { Button, Input, InputNumber, Popover, Select, Tooltip } from 'antd';
import { useState } from 'react';
import type { SavedConnection } from '../../types';
import { useI18n } from '../../i18n/provider';
import SessionActiveFiltersBar from './SessionActiveFiltersBar';
import SessionConnectionSelect from './SessionConnectionSelect';
import type { SessionColumnFilterCondition, SessionColumnKey } from './sessionColumnFilter';
import type { SessionQuickSlice } from './useSessionWorkbench';

export interface SessionSliceCounts {
  all: number;
  abnormal: number;
  running: number;
  hasSql: number;
}

export interface SessionToolbarProps {
  connections: SavedConnection[];
  selectedConnectionId: string;
  /**
   * Databases the connection can read sessions from. Selecting one is a
   * server-side rescope on engines that scope the session list (PostgreSQL
   * lineage), and a narrowing filter elsewhere.
   */
  databaseOptions: string[];
  /** Empty means "the connection's own default database". */
  databaseName: string;
  filter: string;
  runningOnly: boolean;
  quickSlice?: SessionQuickSlice;
  sliceCounts?: SessionSliceCounts;
  slowThresholdSeconds?: number;
  hideEmptyStatement?: boolean;
  hasActiveFilters?: boolean;
  columnFilters?: readonly SessionColumnFilterCondition[];
  /** The text filter and quick slices apply to the session list only. */
  showSessionFilters?: boolean;
  /** When scope controls live in the compact top command bar, hide duplicate pickers here. */
  compactScopeInHeader?: boolean;
  loading: boolean;
  /** The catalog request for the current connection is still running. */
  databaseLoading: boolean;
  batchTerminateCount: number;
  batchTerminateLabel?: string;
  batchTerminateDisabled: boolean;
  batchTerminateHint?: string;
  onConnectionChange: (connectionId: string) => void;
  onDatabaseChange: (databaseName: string) => void;
  onFilterChange: (filter: string) => void;
  onRunningOnlyChange: (runningOnly: boolean) => void;
  onQuickSliceChange?: (slice: SessionQuickSlice) => void;
  onSlowThresholdSecondsChange?: (seconds: number) => void;
  onHideEmptyStatementChange?: (hideEmptyStatement: boolean) => void;
  onRemoveColumnFilter?: (column: SessionColumnKey) => void;
  onClearAllFilters?: () => void;
  onBatchTerminate: () => void;
  onRefresh: () => void;
}

const SLOW_THRESHOLD_PRESETS = [1, 3, 5, 10, 30, 60] as const;

export default function SessionToolbar({
  connections,
  selectedConnectionId,
  databaseOptions,
  databaseName,
  databaseLoading,
  filter,
  runningOnly,
  quickSlice,
  sliceCounts,
  slowThresholdSeconds = 5,
  hideEmptyStatement = false,
  hasActiveFilters = false,
  columnFilters = [],
  showSessionFilters = true,
  compactScopeInHeader = false,
  loading,
  batchTerminateCount,
  batchTerminateLabel,
  batchTerminateDisabled,
  batchTerminateHint,
  onConnectionChange,
  onDatabaseChange,
  onFilterChange,
  onRunningOnlyChange,
  onQuickSliceChange,
  onSlowThresholdSecondsChange,
  onHideEmptyStatementChange,
  onRemoveColumnFilter,
  onClearAllFilters,
  onBatchTerminate,
  onRefresh,
}: SessionToolbarProps) {
  const { t } = useI18n();
  const [thresholdPopoverOpen, setThresholdPopoverOpen] = useState(false);

  const activeSlice: SessionQuickSlice = quickSlice
    ?? (runningOnly ? 'running' : hideEmptyStatement ? 'hasSql' : 'all');

  const selectSlice = (next: SessionQuickSlice) => {
    if (onQuickSliceChange) {
      onQuickSliceChange(next);
      return;
    }
    if (next === 'running') {
      onRunningOnlyChange(true);
      onHideEmptyStatementChange?.(false);
    } else if (next === 'hasSql') {
      onRunningOnlyChange(false);
      onHideEmptyStatementChange?.(true);
    } else {
      onRunningOnlyChange(false);
      onHideEmptyStatementChange?.(false);
    }
  };

  if (compactScopeInHeader && !showSessionFilters) {
    return null;
  }

  const thresholdPopoverContent = (
    <div
      className="gn-session-threshold-popover"
      onClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <div className="gn-session-threshold-title">
        {t('session_workbench.slice.slow_threshold_title')}
      </div>
      <div className="gn-session-threshold-presets">
        {SLOW_THRESHOLD_PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            className={`gn-session-threshold-preset${slowThresholdSeconds === preset ? ' is-active' : ''}`}
            onClick={() => {
              onSlowThresholdSecondsChange?.(preset);
              setThresholdPopoverOpen(false);
            }}
          >
            {`${preset}s`}
          </button>
        ))}
      </div>
      <div className="gn-session-threshold-custom">
        <InputNumber
          size="small"
          min={0.5}
          max={86400}
          step={1}
          value={slowThresholdSeconds}
          addonAfter="s"
          onChange={(value) => {
            if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
              onSlowThresholdSecondsChange?.(value);
            }
          }}
        />
      </div>
    </div>
  );

  const slices: ReadonlyArray<{
    key: SessionQuickSlice;
    label: string;
    count?: number;
    tone?: 'abnormal' | 'running';
  }> = [
    { key: 'all', label: t('session_workbench.slice.all'), count: sliceCounts?.all },
    { key: 'abnormal', label: t('session_workbench.slice.abnormal'), count: sliceCounts?.abnormal, tone: 'abnormal' },
    { key: 'running', label: t('session_workbench.slice.running'), count: sliceCounts?.running, tone: 'running' },
    { key: 'hasSql', label: t('session_workbench.slice.has_sql'), count: sliceCounts?.hasSql },
  ];

  return (
    <div className="gn-session-workbench-toolbar">
      {!compactScopeInHeader ? (
        <div className="gn-session-workbench-toolbar-row is-scope-row">
          <SessionConnectionSelect
            connections={connections}
            value={selectedConnectionId}
            onChange={onConnectionChange}
          />
          <Select
            allowClear
            showSearch
            className="gn-session-workbench-database-select"
            classNames={{ popup: { root: 'gn-workbench-database-select-popup' } }}
            popupMatchSelectWidth={false}
            aria-label={t('session_workbench.database.label')}
            value={databaseName || undefined}
            placeholder={databaseLoading
              ? t('session_workbench.loading')
              : t('session_workbench.database.placeholder')}
            loading={databaseLoading}
            options={databaseOptions.map((name) => ({ value: name, label: name }))}
            onChange={(next) => onDatabaseChange(next ?? '')}
          />
          <Button
            className="gn-session-workbench-refresh-btn"
            type="default"
            icon={<ReloadOutlined />}
            loading={loading}
            onClick={onRefresh}
            aria-label={t('session_workbench.refresh')}
          >
            {t('session_workbench.refresh')}
          </Button>
        </div>
      ) : null}
      {showSessionFilters ? (
        <div className="gn-session-workbench-filter-bar">
          <div className="gn-session-workbench-filter">
            <Input
              allowClear
              size="middle"
              prefix={<SearchOutlined className="gn-session-filter-search-icon" />}
              className="gn-session-workbench-filter-input"
              value={filter}
              aria-label={t('session_workbench.filter.label')}
              placeholder={t('session_workbench.filter.placeholder')}
              onChange={(event) => onFilterChange(event.target.value)}
            />
            <div
              className="gn-session-slice-group"
              role="group"
              aria-label={t('session_workbench.filter.label')}
            >
              {slices.map((item) => {
                const isActive = activeSlice === item.key;
                const isAbnormalSlice = item.key === 'abnormal';
                return (
                  <div
                    key={item.key}
                    className={`gn-session-slice-item${isActive ? ' is-active' : ''}${isAbnormalSlice && (item.count ?? 0) > 0 ? ' has-abnormal' : ''}`}
                  >
                    <button
                      type="button"
                      className="gn-session-slice-btn"
                      aria-pressed={isActive}
                      data-session-slice={item.key}
                      onClick={() => selectSlice(item.key)}
                    >
                      <span>{item.label}</span>
                      {item.count !== undefined ? (
                        <span
                          className={`gn-session-slice-count${item.tone ? ` is-${item.tone}` : ''}`}
                        >
                          {item.count}
                        </span>
                      ) : null}
                    </button>
                    {isAbnormalSlice && onSlowThresholdSecondsChange ? (
                      <Popover
                        trigger="click"
                        placement="bottomLeft"
                        open={thresholdPopoverOpen}
                        onOpenChange={setThresholdPopoverOpen}
                        content={thresholdPopoverContent}
                      >
                        <Tooltip title={t('session_workbench.slice.slow_threshold_tooltip')}>
                          <button
                            type="button"
                            className="gn-session-threshold-trigger"
                            data-session-slow-threshold-trigger="true"
                            aria-label={t('session_workbench.slice.slow_threshold_title')}
                            onClick={(event) => event.stopPropagation()}
                          >
                            <span>{`≥${slowThresholdSeconds}s`}</span>
                            <SettingOutlined className="gn-session-threshold-icon" />
                          </button>
                        </Tooltip>
                      </Popover>
                    ) : null}
                  </div>
                );
              })}
            </div>
            {hasActiveFilters && onClearAllFilters && columnFilters.length === 0 ? (
              <Button
                type="link"
                size="small"
                className="gn-session-workbench-clear-filters-btn"
                onClick={onClearAllFilters}
              >
                {t('session_workbench.filter.clear_all')}
              </Button>
            ) : null}
            <Tooltip title={batchTerminateHint}>
              <span className="gn-session-workbench-batch-slot">
                <Button
                  className="gn-session-workbench-batch-trigger"
                  danger
                  type="default"
                  icon={<StopOutlined />}
                  disabled={batchTerminateDisabled}
                  aria-label={t('session_workbench.batch.action')}
                  onClick={onBatchTerminate}
                >
                  {batchTerminateLabel || t('session_workbench.batch.button', { count: batchTerminateCount })}
                </Button>
              </span>
            </Tooltip>
          </div>
          {columnFilters.length > 0 && onRemoveColumnFilter && onClearAllFilters ? (
            <SessionActiveFiltersBar
              columnFilters={columnFilters}
              onRemoveColumnFilter={onRemoveColumnFilter}
              onClearAll={onClearAllFilters}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
