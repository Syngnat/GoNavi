import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('antd', async () => {
  const ReactModule = await import('react');
  type Props = Record<string, any> & { children?: React.ReactNode };

  const omit = (props: Props, keys: string[]) => Object.fromEntries(
    Object.entries(props).filter(([key]) => !keys.includes(key)),
  );
  const Button = ({ children, icon, iconPosition, ...props }: Props) => ReactModule.createElement(
    'button',
    omit(props, ['size']),
    iconPosition === 'end' ? children : icon,
    iconPosition === 'end' ? icon : children,
  );
  const Input = (props: Props) => ReactModule.createElement(
    'input',
    omit(props, ['size', 'status', 'onPressEnter']),
  );
  const InputNumber = (props: Props) => ReactModule.createElement(
    'input',
    omit(props, ['size', 'min', 'max', 'precision', 'controls', 'onPressEnter']),
  );
  const Pagination = (props: Props) => ReactModule.createElement(
    'div',
    omit(props, ['current', 'pageSize', 'total', 'showSizeChanger', 'showTitle', 'size', 'itemRender', 'onChange']),
  );
  const Select = ({ popupRender, open, labelRender: _labelRender, ...props }: Props) => ReactModule.createElement(
    'div',
    omit(props, ['size', 'placement', 'popupMatchSelectWidth', 'options', 'onChange', 'onOpenChange']),
    ReactModule.createElement(
      'select',
      {
        ...omit(props, ['size', 'placement', 'popupMatchSelectWidth', 'options', 'onChange', 'onOpenChange']),
        onChange: (event: React.ChangeEvent<HTMLSelectElement>) => props.onChange?.(event.target.value),
      },
      (props.options || []).map((option: { value: string; label: React.ReactNode }) => (
        ReactModule.createElement('option', { key: option.value, value: option.value }, option.label)
      )),
    ),
    open ? popupRender?.(ReactModule.createElement('div', { 'data-grid-page-size-menu': 'true' })) : null,
  );
  const Modal = ({ children, open }: Props) => (open
    ? ReactModule.createElement('div', null, children)
    : null
  );
  const Tooltip = ({ children }: Props) => ReactModule.createElement(ReactModule.Fragment, null, children);

  return { Button, Input, InputNumber, Modal, Pagination, Select, Tooltip };
});

vi.mock('@ant-design/icons', async () => {
  const ReactModule = await import('react');
  const Icon = () => ReactModule.createElement('span');
  return {
    CloseOutlined: Icon,
    CheckOutlined: Icon,
    LeftOutlined: Icon,
    RightOutlined: Icon,
    VerticalAlignBottomOutlined: Icon,
    VerticalLeftOutlined: Icon,
    VerticalRightOutlined: Icon,
  };
});

import { Select } from 'antd';

import DataGridPaginationBar, {
  createDataGridLastPageAction,
  isValidDataGridCustomPageSize,
  resolveDataGridPaginationBoundaryTarget,
} from './DataGridPaginationBar';

describe('DataGridPaginationBar custom page size values', () => {
  const createProps = (onPageSizeChange: (value: string) => void) => ({
    pagination: { current: 1, pageSize: 100, total: 500, totalKnown: true },
    paginationV2SummaryText: 'Current 100 rows / 500 rows total',
    paginationTotalPages: 5,
    paginationPageText: 'Page 1 / 5',
    paginationPageSizeOptions: ['100', '200'],
    showKnownPageCount: true,
    allowCustomPageSize: true,
    onPageChange: vi.fn(),
    onPageSizeChange,
    onV2PageStep: vi.fn(),
  });

  it.each(['', '0', '-1', '12.5', '1e3', 'not-a-number', '9007199254740992'])(
    'rejects custom page size input %j',
    (value) => {
      expect(isValidDataGridCustomPageSize(value)).toBe(false);
    },
  );

  it('accepts only positive safe decimal integers for custom page size input', () => {
    expect(isValidDataGridCustomPageSize('1500')).toBe(true);
    expect(isValidDataGridCustomPageSize('0001500')).toBe(true);
  });

  it('renders custom rows as an inline dropdown input without appending a page-size option', async () => {
    const onPageSizeChange = vi.fn();
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<DataGridPaginationBar {...createProps(onPageSizeChange)} />);
    });

    const select = renderer.root.findAllByType(Select)[0];
    expect(select.props.placement).toBe('topRight');
    expect(select.props.options.map((option: { value: string }) => option.value)).toEqual(['100', '200']);
    expect(select.props.popupRender).toEqual(expect.any(Function));
    await act(async () => {
      select.props.onOpenChange(true);
    });
    expect(renderer.root.findAllByType(Select)[0].props.open).toBe(true);
    expect(renderer.root.findAllByProps({ 'data-grid-custom-page-size-popover': 'true' })).toHaveLength(0);
    const customDropdown = renderer.root.findByProps({ 'data-grid-custom-page-size-dropdown': 'true' });
    expect(customDropdown.props.style).toEqual({
      width: 128,
      maxWidth: 'calc(100vw - 24px)',
    });

    const input = renderer.root.findByProps({ 'data-grid-custom-page-size-input': 'true' });
    expect(input.props.value).toBe('100');
    expect(input.props.style).toEqual({
      width: 80,
      minWidth: 80,
      maxWidth: 80,
      flex: '0 0 80px',
    });
    expect(renderer.root.findByProps({ 'data-grid-custom-page-size-confirm': 'true' }).props.style).toEqual({
      width: 24,
      minWidth: 24,
      maxWidth: 24,
      height: 24,
      minHeight: 24,
      flex: '0 0 24px',
    });
    await act(async () => {
      input.props.onChange({ target: { value: '0001500' } });
    });
    await act(async () => {
      renderer.root.findAllByType(Select)[0].props.onOpenChange(false);
    });
    expect(onPageSizeChange).not.toHaveBeenCalled();
    expect(renderer.root.findAllByProps({ 'data-grid-custom-page-size-dropdown': 'true' })).toHaveLength(0);

    await act(async () => {
      renderer.root.findAllByType(Select)[0].props.onOpenChange(true);
    });
    const reopenedInput = renderer.root.findByProps({ 'data-grid-custom-page-size-input': 'true' });
    await act(async () => {
      reopenedInput.props.onChange({ target: { value: '0001500' } });
    });
    await act(async () => {
      renderer.root.findByProps({ 'data-grid-custom-page-size-confirm': 'true' }).props.onClick();
    });
    expect(onPageSizeChange).toHaveBeenCalledTimes(1);
    expect(onPageSizeChange).toHaveBeenCalledWith('1500');

    await act(async () => {
      renderer.update(
        <DataGridPaginationBar
          {...createProps(onPageSizeChange)}
          pagination={{ current: 1, pageSize: 1500, total: 500, totalKnown: true }}
        />,
      );
    });
    const updatedSelect = renderer.root.findAllByType(Select)[0];
    expect(updatedSelect.props.value).toBe('1500');
    expect(updatedSelect.props.options.map((option: { value: string }) => option.value)).toEqual(['100', '200']);
    expect(updatedSelect.props.labelRender({ value: '1500' })).toContain('1500');
    expect(updatedSelect.props.labelRender({ value: '1500' })).not.toBe('1500');
    await act(async () => {
      updatedSelect.props.onOpenChange(true);
    });
    expect(renderer.root.findByProps({ 'data-grid-custom-page-size-input': 'true' }).props.value).toBe('1500');
    renderer.unmount();
  });

  // 回归：曾经只在「ref 为空」时预填，导致整个会话只预填一次。用户用固定选项改过
  // 页大小后再展开，输入框仍显示上一次残留的数字，此时直接点勾会把过期数字写回，
  // 静默覆盖掉刚选的固定项。
  it('re-syncs the custom input to the effective page size on every reopen', async () => {
    const onPageSizeChange = vi.fn();
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<DataGridPaginationBar {...createProps(onPageSizeChange)} />);
    });
    const select = () => renderer.root.findAllByType(Select)[0];
    const customInput = () => renderer.root.findByProps({ 'data-grid-custom-page-size-input': 'true' });

    await act(async () => {
      select().props.onOpenChange(true);
    });
    expect(customInput().props.value).toBe('100');

    // 输入一个与当前生效值不同的数字，但不提交，直接关掉下拉。
    await act(async () => {
      customInput().props.onChange({ target: { value: '1500' } });
    });
    await act(async () => {
      select().props.onOpenChange(false);
    });

    // 模拟用户改选固定项：生效页大小变为 200。
    await act(async () => {
      renderer.update(
        <DataGridPaginationBar
          {...createProps(onPageSizeChange)}
          pagination={{ current: 1, pageSize: 200, total: 500, totalKnown: true }}
        />,
      );
    });

    await act(async () => {
      renderer.root.findAllByType(Select)[0].props.onOpenChange(true);
    });
    expect(customInput().props.value).toBe('200');
    renderer.unmount();
  });

  // 回归：勾号按钮曾只做 stopPropagation，挡不住 mousedown 的默认焦点转移，
  // 内嵌输入框随即失焦，rc-select 收到 blur 后关闭弹层并播放退场动画，
  // 按钮在 mouseup 之前被滑走，click 落到 body 上，onClick 永不触发 ——
  // 表现为「填了数字点勾没反应」。必须 preventDefault 拦下焦点转移。
  it('prevents the confirm button mousedown from stealing focus', async () => {
    const onPageSizeChange = vi.fn();
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<DataGridPaginationBar {...createProps(onPageSizeChange)} />);
    });
    await act(async () => {
      renderer.root.findAllByType(Select)[0].props.onOpenChange(true);
    });
    const confirmButton = renderer.root.findByProps({ 'data-grid-custom-page-size-confirm': 'true' });

    const event = {
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    };
    await act(async () => {
      confirmButton.props.onMouseDown(event);
    });

    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    // stopPropagation 既非必要（window 捕获监听在它之前就执行），也非充分，
    // 不应再依赖它来维持弹层开启。
    expect(event.stopPropagation).not.toHaveBeenCalled();
    renderer.unmount();
  });

  it.each(['', '0', '-1', '12.5', '1e3', 'not-a-number', '9007199254740992'])(
    'keeps the custom input open for invalid value %j', async (value) => {
      const onPageSizeChange = vi.fn();
      let renderer!: ReactTestRenderer;
      await act(async () => {
        renderer = create(<DataGridPaginationBar {...createProps(onPageSizeChange)} />);
      });
      await act(async () => {
        renderer.root.findAllByType(Select)[0].props.onOpenChange(true);
      });
      const input = renderer.root.findByProps({ 'data-grid-custom-page-size-input': 'true' });
      await act(async () => {
        input.props.onChange({ target: { value } });
        renderer.root.findByProps({ 'data-grid-custom-page-size-confirm': 'true' }).props.onClick();
      });
      expect(onPageSizeChange).not.toHaveBeenCalled();
      expect(renderer.root.findByProps({ 'data-grid-custom-page-size-error': 'true' })).toBeDefined();
      expect(renderer.root.findAllByType(Select)[0].props.open).toBe(true);
      renderer.unmount();
    },
  );
});

describe('DataGridPaginationBar boundary navigation', () => {
  it('resolves the first and last page when the total page count is known', () => {
    const options = {
      current: 3,
      totalPages: 10,
      totalKnown: true,
      canNavigate: true,
    };

    expect(resolveDataGridPaginationBoundaryTarget({ boundary: 'first', ...options })).toBe(1);
    expect(resolveDataGridPaginationBoundaryTarget({ boundary: 'last', ...options })).toBe(10);
  });

  it('keeps first-page navigation but has no last-page target when the total is unknown', () => {
    const options = {
      current: 3,
      totalPages: 4,
      totalKnown: false,
      canNavigate: true,
    };

    expect(resolveDataGridPaginationBoundaryTarget({ boundary: 'first', ...options })).toBe(1);
    expect(resolveDataGridPaginationBoundaryTarget({ boundary: 'last', ...options })).toBeNull();
  });

  it('has no boundary target when already at that boundary or navigation is unavailable', () => {
    expect(resolveDataGridPaginationBoundaryTarget({
      boundary: 'first',
      current: 1,
      totalPages: 10,
      totalKnown: true,
      canNavigate: true,
    })).toBeNull();
    expect(resolveDataGridPaginationBoundaryTarget({
      boundary: 'last',
      current: 10,
      totalPages: 10,
      totalKnown: true,
      canNavigate: true,
    })).toBeNull();
    expect(resolveDataGridPaginationBoundaryTarget({
      boundary: 'first',
      current: 3,
      totalPages: 10,
      totalKnown: true,
      canNavigate: false,
    })).toBeNull();
  });

  it('renders visible first-page and last-page labels instead of icon-only controls', () => {
    const translate = (key: string): string => ({
      'data_grid.pagination.first_page': 'First page',
      'data_grid.pagination.last_page': 'Last page',
    }[key] || key);
    const markup = renderToStaticMarkup(
      <DataGridPaginationBar

        pagination={{ current: 2, pageSize: 100, total: 500, totalKnown: true }}
        paginationV2SummaryText="200 rows"


        paginationTotalPages={5}
        paginationPageText="Page 2 / 5"
        paginationPageSizeOptions={['100']}
        showKnownPageCount
        onPageChange={vi.fn()}
        onPageSizeChange={vi.fn()}
        onV2PageStep={vi.fn()}
        translate={translate}
      />,
    );

    expect(markup).toMatch(/data-grid-pagination-first="true"[^>]*>[\s\S]*First page[\s\S]*?<\/button>/);
    expect(markup).toMatch(/data-grid-pagination-last="true"[^>]*>[\s\S]*Last page[\s\S]*?<\/button>/);
  });

  it('shows the distinct selected-row count in the V2 statusbar', () => {
    const translate = (key: string, params?: Record<string, unknown>): string => (
      key === 'data_grid.pagination.selected_count'
        ? `Selected ${String(params?.count)} rows`
        : key
    );
    const markup = renderToStaticMarkup(
      <DataGridPaginationBar

        pagination={{ current: 1, pageSize: 100, total: 500, totalKnown: true }}
        selectedRowCount={6}
        paginationV2SummaryText="Current 100 rows / 500 rows total"


        paginationTotalPages={5}
        paginationPageText="Page 1 / 5"
        paginationPageSizeOptions={['100']}
        showKnownPageCount
        onPageChange={vi.fn()}
        onPageSizeChange={vi.fn()}
        onV2PageStep={vi.fn()}
        translate={translate}
      />,
    );

    expect(markup).toContain('data-grid-selected-count="true"');
    expect(markup).toContain('Selected 6 rows');
  });

  it('does not render a selected-row count when nothing is selected', () => {
    const markup = renderToStaticMarkup(
      <DataGridPaginationBar

        pagination={{ current: 1, pageSize: 100, total: 24, totalKnown: true }}
        selectedRowCount={0}
        paginationV2SummaryText="24 rows"


        paginationTotalPages={1}
        paginationPageText="Page 1 / 1"
        paginationPageSizeOptions={['100']}
        showKnownPageCount
        onPageChange={vi.fn()}
        onPageSizeChange={vi.fn()}
        onV2PageStep={vi.fn()}
      />,
    );

    expect(markup).not.toContain('data-grid-selected-count="true"');
  });

  it('keeps the selected-row count for non-paginated result sets', () => {
    const translate = (key: string, params?: Record<string, unknown>): string => (
      key === 'data_grid.pagination.selected_count'
        ? `Selected ${String(params?.count)} rows`
        : key
    );

    const markup = renderToStaticMarkup(
      <DataGridPaginationBar
        selectedRowCount={3}
        paginationV2SummaryText=""
        paginationTotalPages={1}
        paginationPageText=""
        paginationPageSizeOptions={[]}
        showKnownPageCount={false}
        onPageSizeChange={vi.fn()}
        onV2PageStep={vi.fn()}
        translate={translate}
      />,
    );

    expect(markup).toContain('data-grid-selected-count="true"');
    expect(markup).toContain('Selected 3 rows');
  });

  it('does not render a total-count action without a real callback', () => {
    const markup = renderToStaticMarkup(
      <DataGridPaginationBar

        pagination={{ current: 1, pageSize: 100, total: 200, totalKnown: false }}
        paginationV2SummaryText="100 rows"


        paginationTotalPages={2}
        paginationPageText="Page 1"
        paginationPageSizeOptions={['100']}
        showKnownPageCount={false}
        manualTotalCountAvailable
        onPageChange={vi.fn()}
        onPageSizeChange={vi.fn()}
        onV2PageStep={vi.fn()}
      />,
    );

    expect(markup).not.toContain('data-grid-pagination-total-count="true"');
  });

  it('shows the TAG limitation before execution and disables total-count boundary actions', () => {
    const unavailableReason = 'Broker offsets cannot provide an exact TAG total.';
    const markup = renderToStaticMarkup(
      <DataGridPaginationBar

        pagination={{
          current: 1,
          pageSize: 100,
          total: 100,
          totalKnown: false,
          totalCountUnavailableLabel: 'TAG total unavailable',
          totalCountUnavailableReason: unavailableReason,
        }}
        paginationV2SummaryText="Current page loaded 100 rows"


        paginationTotalPages={1}
        paginationPageText="Page 1"
        paginationPageSizeOptions={['100']}
        showKnownPageCount={false}
        manualTotalCountAvailable
        onPageChange={vi.fn()}
        onLastPage={vi.fn()}
        onPageSizeChange={vi.fn()}
        onV2PageStep={vi.fn()}
        onToggleTotalCount={vi.fn()}
      />,
    );
    const totalCountButton = markup.match(/<button[^>]*data-grid-pagination-total-count="true"[^>]*>/)?.[0];
    const lastPageButton = markup.match(/<button[^>]*data-grid-pagination-last="true"[^>]*>/)?.[0];

    expect(totalCountButton).toContain('disabled');
    expect(markup).toContain('TAG total unavailable');
    expect(lastPageButton).toContain('disabled');
  });

  it('keeps the last-page action available for a fresh tail lookup at the cached boundary', () => {
    const onPageChange = vi.fn();
    const onLastPage = vi.fn();
    const action = createDataGridLastPageAction({
      current: 10,
      pageSize: 10,
      totalPages: 10,
      totalKnown: true,
      onPageChange,
      onLastPage,
    });
    const markup = renderToStaticMarkup(
      <DataGridPaginationBar

        pagination={{ current: 10, pageSize: 10, total: 100, totalKnown: true }}
        paginationV2SummaryText="100 rows"


        paginationTotalPages={10}
        paginationPageText="Page 10 / 10"
        paginationPageSizeOptions={['10']}
        showKnownPageCount
        onPageChange={onPageChange}
        onLastPage={onLastPage}
        onPageSizeChange={vi.fn()}
        onV2PageStep={vi.fn()}
      />,
    );
    const lastPageButton = markup.match(/<button[^>]*data-grid-pagination-last="true"[^>]*>/)?.[0];

    expect(lastPageButton).toBeDefined();
    expect(lastPageButton).not.toContain('disabled');
    expect(action).toEqual(expect.any(Function));
    action?.();

    expect(onLastPage).toHaveBeenCalledWith(10);
    expect(onPageChange).not.toHaveBeenCalled();
  });

  it('falls back to cached last-page navigation when no fresh callback is available', () => {
    const onPageChange = vi.fn();
    const action = createDataGridLastPageAction({
      current: 3,
      pageSize: 10,
      totalPages: 10,
      totalKnown: true,
      onPageChange,
    });

    expect(action).toEqual(expect.any(Function));
    action?.();
    expect(onPageChange).toHaveBeenCalledWith(10, 10);
  });

  it('enables custom page-size input for standard paginated DataGrid tables as well as SQL results', async () => {
    const fs = await import('node:fs');
    const url = await import('node:url');
    const dataGridSource = fs.readFileSync(
      url.fileURLToPath(new globalThis.URL('./DataGrid.tsx', import.meta.url)),
      'utf8',
    );
    expect(dataGridSource).toContain('allowCustomPageSize: Boolean(pagination && onPageChange)');
    expect(dataGridSource).not.toContain('allowCustomPageSize: Boolean(pagination && queryMaxRows !== undefined)');
  });

});
