import React from 'react';
import { act, create } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DataGridColumnTitle from '../../DataGridColumnTitle';
import type {
  DatabaseColumnValueCountsProvider,
  DatabaseColumnValueCountsRequest,
  DatabaseColumnValueCountsResult,
} from './columnValueCountsTypes';

vi.mock('antd', () => ({
  Button: ({ children, type: buttonType, htmlType, ...props }: { children?: React.ReactNode; type?: string; htmlType?: 'button' | 'submit' | 'reset'; onClick?: (event?: unknown) => void }) => (
    <button type={htmlType || 'button'} data-button-type={buttonType} {...props}>
      {children}
    </button>
  ),
  Input: Object.assign(
    ({ onPressEnter, ...props }: { onPressEnter?: (event: unknown) => void; value?: string; placeholder?: string; onChange?: (event: { target: { value: string } }) => void }) => (
      <input
        {...props}
        data-has-press-enter={onPressEnter ? 'true' : undefined}
        onKeyDown={(event) => {
          if (event.key === 'Enter') onPressEnter?.(event);
        }}
      />
    ),
    {
      TextArea: ({ autoSize: _autoSize, ...props }: { autoSize?: unknown }) => <textarea {...props} />,
    },
  ),
  Popover: ({
    children,
    content,
    open,
    onOpenChange,
  }: {
    children: React.ReactNode;
    content?: React.ReactNode;
    open?: boolean;
    onOpenChange?: (nextOpen: boolean) => void;
  }) => (
    <span data-popover-open={open ? 'true' : 'false'}>
      <button type="button" data-testid="toggle-popover" onClick={() => onOpenChange?.(!open)}>
        toggle
      </button>
      {open ? content : null}
      {children}
    </span>
  ),
  Select: ({ options = [], value, onChange }: { options?: Array<{ value: string; label: string }>; value?: string; onChange?: (value: string) => void }) => (
    <select value={value} onChange={(event) => onChange?.(event.target.value)}>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),
  Checkbox: ({ children, checked, onChange, ...props }: { children?: React.ReactNode; checked?: boolean; onChange?: () => void }) => (
    <label {...props}>
      <input type="checkbox" checked={checked} onChange={onChange} />
      {children}
    </label>
  ),
  Table: ({
    columns = [],
    dataSource = [],
  }: {
    columns?: Array<{
      key?: React.Key;
      title?: React.ReactNode;
      dataIndex?: string;
      render?: (value: unknown, record: Record<string, unknown>, index: number) => React.ReactNode;
    }>;
    dataSource?: Array<Record<string, unknown>>;
  }) => (
    <table data-value-count-table="true">
      <tbody>
        {dataSource.map((record, index) => (
          <tr key={String(record.key || index)}>
            {columns.map((column) => (
              <td key={column.key}>
                {column.render
                  ? column.render(column.dataIndex ? record[column.dataIndex] : undefined, record, index)
                  : (column.dataIndex ? String(record[column.dataIndex] ?? '') : null)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  ),
  Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('@ant-design/icons', () => ({
  LinkOutlined: () => <span data-icon="link" />,
  PushpinOutlined: () => <span data-icon="pin" />,
  SearchOutlined: () => <span data-icon="search" />,
}));

vi.mock('../../../ui-kit/primitives/SlidingActivePill', () => ({
  GonaviSlidingActivePill: () => <span data-testid="sliding-pill" />,
}));

const translate = (key: string, params?: Record<string, unknown>) => {
  const map: Record<string, string> = {
    'data_grid.filter.value_counts.source_label': 'Source',
    'data_grid.filter.value_counts.source_current': 'Current',
    'data_grid.filter.value_counts.source_database': 'Database',
    'data_grid.filter.value_counts.total_distinct': `${String(params?.count ?? '')} distinct`,
    'data_grid.filter.value_counts.matched_of_total': `${String(params?.matched ?? '')}/${String(params?.total ?? '')} distinct`,
    'data_grid.filter.value_counts.matched_distinct': `${String(params?.count ?? '')} matched`,
    'data_grid.filter.value_counts.truncated_with_total': `Top ${String(params?.limit ?? '')}/${String(params?.total ?? '')}`,
    'data_grid.filter.value_counts.truncated_unknown_total': `Top ${String(params?.limit ?? '')}+`,
    'data_grid.filter.value_counts.cross_filtered_badge': 'Filtered',
    'data_grid.filter.value_counts.cross_filtered_tooltip': 'Other filters applied',
    'data_grid.filter.value_counts.loading': 'Loading DB values...',
    'data_grid.filter.value_counts.cancelled': 'Cancelled DB scan',
    'data_grid.filter.value_counts.load_failed': 'DB load failed',
    'data_grid.filter.value_counts.cancel': 'Cancel',
    'data_grid.filter.value_counts.retry': 'Retry',
    'data_grid.filter.value_counts.switch_to_current': 'Back to current',
    'data_grid.filter.value_counts.refresh_tooltip': 'Refresh',
    'data_grid.filter.value_counts.search_placeholder': 'Search current',
    'data_grid.filter.value_counts.db_search_placeholder': 'Search DB',
    'data_grid.filter.value_counts.db_search_truncated_placeholder': 'Search all DB',
    'data_grid.filter.value_counts.nullish': '(Null)',
    'data_grid.filter.value_counts.empty': '(Empty)',
    'data_grid.filter.value_counts.mode_include': 'Include',
    'data_grid.filter.value_counts.mode_exclude': 'Exclude',
    'data_grid.filter.value_counts.selected_count': `${String(params?.count ?? '')} selected`,
  };
  return map[key] || key;
};

const flushMicrotasks = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

const buildColumnFilter = (
  onApply = vi.fn(() => true),
  overrides: Record<string, unknown> = {},
) => ({
  active: false,
  operatorOptions: [
    { value: 'CONTAINS', label: 'Contains' },
    { value: 'IN', label: 'In' },
    { value: 'NOT_IN', label: 'Not in' },
  ],
  defaultOperator: 'CONTAINS',
  filterLabel: 'Filter',
  applyLabel: 'Apply',
  clearLabel: 'Clear',
  valuePlaceholder: 'Value',
  secondValuePlaceholder: 'End',
  listValuePlaceholder: 'List',
  noValuePlaceholder: 'None',
  isNoValueOp: () => false,
  isBetweenOp: () => false,
  isListOp: (op: string) => op === 'IN' || op === 'NOT_IN',
  onApply,
  onClear: () => true,
  ...overrides,
});

const openPopover = (renderer: ReturnType<typeof create>) => {
  act(() => {
    renderer.root.findByProps({ 'data-testid': 'toggle-popover' }).props.onClick();
  });
};

afterEach(() => {
  vi.useRealTimers();
});

describe('DataGridColumnValueCountsSection database mode', () => {
  it('lazily loads current values on open, switches to DB, supports NOT_IN and Refresh', async () => {
    const onApply = vi.fn(() => true);
    const loadCurrentValueCounts = vi.fn(() => [
      { key: 'value:20210324090221', display: '20210324090221', kind: 'value' as const, count: 3 },
    ]);
    const load = vi.fn(async (_opts: DatabaseColumnValueCountsRequest, _signal: AbortSignal): Promise<DatabaseColumnValueCountsResult> => ({
      items: [
        { key: 'value:20210324090221', display: '20210324090221', kind: 'value', count: 120 },
        { key: 'value:ANOMALY_999', display: 'ANOMALY_999', kind: 'value', count: 1 },
      ],
      truncated: false,
      limit: 200,
      totalDistinct: 2,
      keyword: '',
      crossFiltered: true,
    }));
    const provider: DatabaseColumnValueCountsProvider = { crossFiltered: true, crossFilterKey: 'k1', load };

    const renderer = create(
      <DataGridColumnTitle
        columnName="REC_REVISE_TIME"
        showColumnType={false}
        showColumnComment={false}
        metaFontSize={11}
        columnMetaHintColor="#999"
        columnMetaTooltipColor="#fff"
        darkMode={false}
        translate={translate}
        loadCurrentValueCounts={loadCurrentValueCounts}
        databaseValueCounts={provider}
        columnFilter={buildColumnFilter(onApply)}
      />,
    );

    expect(loadCurrentValueCounts).not.toHaveBeenCalled();
    openPopover(renderer);
    expect(loadCurrentValueCounts).toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();

    act(() => {
      renderer.root.findByProps({ 'data-grid-column-value-source-tab': 'database' }).props.onClick();
    });
    await flushMicrotasks();

    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith({ keyword: '', forceRefresh: false }, expect.any(AbortSignal));

    // Refresh button forces reload with forceRefresh=true.
    act(() => {
      renderer.root.findByProps({ 'data-grid-column-value-db-refresh': 'true' }).props.onClick();
    });
    await flushMicrotasks();
    expect(load).toHaveBeenCalledTimes(2);
    expect(load).toHaveBeenLastCalledWith({ keyword: '', forceRefresh: true }, expect.any(AbortSignal));

    // Switch to Exclude mode (NOT_IN) and apply DB-only anomaly value.
    act(() => {
      renderer.root.findByProps({ 'data-grid-column-value-selection-mode': 'exclude' }).props.onClick();
    });
    const anomalyCheckbox = renderer.root.findAllByType('label').find((node) => node.props.title === 'ANOMALY_999');
    act(() => {
      anomalyCheckbox!.findByType('input').props.onChange();
    });
    const applyButton = renderer.root.findAllByType('button').find((node) => node.children.includes('Apply'));
    act(() => {
      applyButton!.props.onClick({ preventDefault: vi.fn(), stopPropagation: vi.fn() });
    });

    expect(onApply).toHaveBeenCalledWith({
      op: 'NOT_IN',
      value: '',
      value2: '',
      valueSelection: { values: ['ANOMALY_999'] },
    });
  });

  it('triggers Enter/debounced DB search when truncated, restores Top-200 on clear, and drops stale responses', async () => {
    vi.useFakeTimers();
    let resolveSlow: ((res: DatabaseColumnValueCountsResult) => void) | undefined;
    const load = vi.fn((opts: DatabaseColumnValueCountsRequest) => {
      if (opts.keyword === 'slow') {
        return new Promise<DatabaseColumnValueCountsResult>((resolve) => {
          resolveSlow = resolve;
        });
      }
      if (opts.keyword === 'fast') {
        return Promise.resolve<DatabaseColumnValueCountsResult>({
          items: [{ key: 'value:FAST_HIT', display: 'FAST_HIT', kind: 'value', count: 7 }],
          truncated: false,
          limit: 200,
          totalDistinct: 1,
          keyword: 'fast',
          crossFiltered: false,
        });
      }
      return Promise.resolve<DatabaseColumnValueCountsResult>({
        items: [{ key: 'value:OK', display: 'OK', kind: 'value', count: 9000 }],
        truncated: true,
        limit: 200,
        totalDistinct: 12480,
        keyword: '',
        crossFiltered: false,
      });
    });

    const renderer = create(
      <DataGridColumnTitle
        columnName="code"
        showColumnType={false}
        showColumnComment={false}
        metaFontSize={11}
        columnMetaHintColor="#999"
        columnMetaTooltipColor="#fff"
        darkMode={false}
        translate={translate}
        currentValueCounts={[]}
        databaseValueCounts={{ crossFiltered: false, crossFilterKey: '', load }}
        columnFilter={buildColumnFilter()}
      />,
    );

    openPopover(renderer);
    act(() => {
      renderer.root.findByProps({ 'data-grid-column-value-source-tab': 'database' }).props.onClick();
    });
    await flushMicrotasks();

    const searchInput = () => renderer.root.findAllByType('input').find((node) => node.props.placeholder === 'Search all DB')!;
    act(() => {
      searchInput().props.onChange({ target: { value: 'slow' } });
    });
    // Pressing Enter triggers DB search immediately without waiting 350ms.
    act(() => {
      searchInput().props.onKeyDown({ key: 'Enter', stopPropagation: vi.fn() });
    });
    expect(load).toHaveBeenCalledTimes(2);

    // Next debounced search for 'fast' supersedes 'slow'.
    act(() => {
      searchInput().props.onChange({ target: { value: 'fast' } });
    });
    act(() => {
      vi.advanceTimersByTime(360);
    });
    await flushMicrotasks();
    expect(renderer.root.findAllByType('label').map((node) => node.props.title)).toContain('FAST_HIT');

    // Late resolution of 'slow' must be ignored.
    act(() => {
      resolveSlow?.({
        items: [{ key: 'value:STALE_SLOW', display: 'STALE_SLOW', kind: 'value', count: 1 }],
        truncated: false,
        limit: 200,
        totalDistinct: 1,
        keyword: 'slow',
        crossFiltered: false,
      });
    });
    await flushMicrotasks();
    expect(renderer.root.findAllByType('label').map((node) => node.props.title)).toContain('FAST_HIT');
    expect(renderer.root.findAllByType('label').map((node) => node.props.title)).not.toContain('STALE_SLOW');

    // Clearing restores cached Top-200 without another query.
    act(() => {
      searchInput().props.onChange({ target: { value: '' } });
    });
    expect(load).toHaveBeenCalledTimes(3);
    expect(renderer.root.findAllByType('label').map((node) => node.props.title)).toContain('OK');
  });

  it('aborts in-flight query on popover close, resets to current, recovers from error, and renders removable hidden-selection chips', async () => {
    let capturedSignal: AbortSignal | undefined;
    let rejectPending: ((err: Error) => void) | undefined;
    let shouldSucceed = false;
    const load = vi.fn((_opts: DatabaseColumnValueCountsRequest, signal: AbortSignal) => {
      capturedSignal = signal;
      if (shouldSucceed) {
        return Promise.resolve<DatabaseColumnValueCountsResult>({
          items: [{ key: 'value:RECOVERED', display: 'RECOVERED', kind: 'value', count: 5 }],
          truncated: false,
          limit: 200,
          totalDistinct: 1,
          keyword: '',
          crossFiltered: false,
        });
      }
      return new Promise<DatabaseColumnValueCountsResult>((_resolve, reject) => {
        rejectPending = reject;
      });
    });

    const renderer = create(
      <DataGridColumnTitle
        columnName="status"
        showColumnType={false}
        showColumnComment={false}
        metaFontSize={11}
        columnMetaHintColor="#999"
        columnMetaTooltipColor="#fff"
        darkMode={false}
        translate={translate}
        currentValueCounts={[{ key: 'value:VISIBLE', display: 'VISIBLE', kind: 'value', count: 2 }]}
        databaseValueCounts={{ crossFiltered: false, crossFilterKey: '', load }}
        columnFilter={buildColumnFilter(vi.fn(() => true), {
          initialOperator: 'NOT_IN',
          initialValueSelection: { values: ['HIDDEN_EXCLUDED'] },
        })}
      />,
    );

    openPopover(renderer);
    // Hidden excluded value not on current page is shown as a removable chip.
    const removeChipBtn = renderer.root.findByProps({ 'data-grid-column-value-remove-chip': 'value:HIDDEN_EXCLUDED' });
    expect(removeChipBtn).toBeTruthy();
    act(() => {
      removeChipBtn.props.onClick();
    });
    expect(renderer.root.findAllByProps({ 'data-grid-column-value-hidden-selected': 'true' })).toHaveLength(0);

    // Trigger DB load, then close popover -> must abort signal and reset back to current on reopen.
    act(() => {
      renderer.root.findByProps({ 'data-grid-column-value-source-tab': 'database' }).props.onClick();
    });
    expect(capturedSignal?.aborted).toBe(false);
    openPopover(renderer); // close
    expect(capturedSignal?.aborted).toBe(true);

    openPopover(renderer); // reopen
    expect(renderer.root.findByProps({ 'data-grid-column-value-source': 'current' })).toBeTruthy();

    // Error view displays actual error message and recovers on Retry.
    act(() => {
      renderer.root.findByProps({ 'data-grid-column-value-source-tab': 'database' }).props.onClick();
    });
    act(() => {
      rejectPending?.(new Error('ORA-00932: inconsistent datatypes'));
    });
    await flushMicrotasks();

    const errorView = renderer.root.findByProps({ 'data-grid-column-value-db-state': 'error' });
    const errorTextNode = errorView.findByProps({ className: 'gn-col-filter-vc-state-text' });
    expect(errorTextNode.props.title).toContain('ORA-00932: inconsistent datatypes');
    expect(errorTextNode.children).toContain('ORA-00932: inconsistent datatypes');

    shouldSucceed = true;
    const retryBtn = renderer.root.findAllByType('button').find((node) => node.children.includes('Retry'));
    act(() => {
      retryBtn!.props.onClick();
    });
    await flushMicrotasks();
    expect(renderer.root.findAllByType('label').map((node) => node.props.title)).toContain('RECOVERED');

    // Back-to-current switch works cleanly.
    act(() => {
      renderer.root.findByProps({ 'data-grid-column-value-source-tab': 'current' }).props.onClick();
    });
    expect(renderer.root.findByProps({ 'data-grid-column-value-source': 'current' })).toBeTruthy();
  });
});
