import { describe, expect, it, vi } from 'vitest';

import {
  applyDataGridFixedCellPreviewOffset,
  applyDataGridHeaderPinOffset,
  calculateFixedVirtualRange,
  clearDataGridHeaderPinOffset,
  commitDataGridFixedCellOffset,
  coversFixedVirtualRange,
  createDataGridIdleCommitScheduler,
  createDataGridVisualFrameGuard,
  readDataGridVirtualInnerOffset,
  resetDataGridHeaderToNativeScroll,
  shouldVirtualizeDataGridColumns,
  syncDataGridHeaderHorizontalOffset,
  type DataGridVisualFrameGuard,
} from './dataGridVirtualScroll';

const createStyleStub = () => {
  const values = new Map<string, { value: string; priority: string }>();
  return {
    getPropertyPriority: (name: string) => values.get(name)?.priority ?? '',
    getPropertyValue: (name: string) => values.get(name)?.value ?? '',
    removeProperty: vi.fn((name: string) => {
      const previous = values.get(name)?.value ?? '';
      values.delete(name);
      return previous;
    }),
    setProperty: vi.fn((name: string, value: string, priority = '') => {
      values.set(name, { value, priority });
    }),
  };
};

describe('fixed cell horizontal preview', () => {
  it('writes an inline transform onto pinned cells instead of an inherited variable', () => {
    const pinned = { style: createStyleStub() };
    const plain = { style: createStyleStub() };
    const inner = {
      style: createStyleStub(),
      querySelectorAll: vi.fn((selector: string) => (
        selector.includes('fix-left') ? [pinned] : []
      )),
    };

    expect(applyDataGridFixedCellPreviewOffset(inner as unknown as HTMLElement, 640)).toBe(1);
    expect(pinned.style.setProperty).toHaveBeenCalledWith('transform', 'translate3d(640px, 0, 0)', 'important');
    // 继承变量必须落在共同祖先上，会让整棵子树（99 列 × 41 行）每帧失效重算，
    // 那正是宽表横向拖动卡顿的来源。只写真正固定的单元格则与列数无关。
    expect(inner.style.setProperty).not.toHaveBeenCalled();
    expect(plain.style.setProperty).not.toHaveBeenCalled();

    expect(applyDataGridFixedCellPreviewOffset(inner as unknown as HTMLElement, 640)).toBe(0);
    expect(pinned.style.setProperty).toHaveBeenCalledTimes(1);
  });

  it('offsets right-pinned cells from the scroll end', () => {
    const rightCell = { style: createStyleStub() };
    const inner = {
      style: createStyleStub(),
      querySelectorAll: vi.fn((selector: string) => (
        selector.includes('fix-right') ? [rightCell] : []
      )),
    };

    expect(applyDataGridFixedCellPreviewOffset(inner as unknown as HTMLElement, 900, 17930)).toBe(1);
    expect(rightCell.style.setProperty).toHaveBeenCalledWith(
      'transform',
      'translate3d(-17030px, 0, 0)',
      'important',
    );
  });

  it('settles the container offset and releases the preview transforms', () => {
    const first = { style: createStyleStub() };
    const second = { style: createStyleStub() };
    const root = { querySelectorAll: vi.fn(() => [first, second]) };
    const inner = { style: createStyleStub() };
    first.style.setProperty('transform', 'translate3d(480px, 0, 0)', 'important');
    second.style.setProperty('transform', 'translate3d(480px, 0, 0)', 'important');

    expect(commitDataGridFixedCellOffset(
      root as unknown as ParentNode,
      inner as unknown as HTMLElement,
      480,
    )).toBe(2);
    expect(inner.style.setProperty).toHaveBeenCalledWith('--gn-datagrid-h-scroll', '480px');
    expect(first.style.removeProperty).toHaveBeenCalledWith('transform');
    expect(second.style.removeProperty).toHaveBeenCalledWith('transform');
  });



});

describe('header fixed cell pin offset', () => {
  it('writes the pin offset to fixed header cells instead of the header container', () => {
    const left = { style: createStyleStub() };
    const right = { style: createStyleStub() };
    const plain = { style: createStyleStub() };
    const header = {
      style: createStyleStub(),
      querySelectorAll: vi.fn(() => [left, right]),
    };

    expect(applyDataGridHeaderPinOffset(header as unknown as ParentNode, 640)).toBe(2);
    expect(left.style.setProperty).toHaveBeenCalledWith('--gn-datagrid-h-scroll', '640px');
    expect(right.style.setProperty).toHaveBeenCalledWith('--gn-datagrid-h-scroll', '640px');
    // 容器上的变量会被全部表头单元格继承，宽表下每帧的样式失效范围随字段数放大。
    expect(header.style.setProperty).not.toHaveBeenCalled();
    expect(plain.style.setProperty).not.toHaveBeenCalled();
  });

  it('skips cells that already carry the same offset', () => {
    const cell = { style: createStyleStub() };
    const header = { querySelectorAll: vi.fn(() => [cell]) };

    expect(applyDataGridHeaderPinOffset(header as unknown as ParentNode, 480)).toBe(1);
    expect(applyDataGridHeaderPinOffset(header as unknown as ParentNode, 480)).toBe(0);
    expect(applyDataGridHeaderPinOffset(header as unknown as ParentNode, 960)).toBe(1);
    expect(cell.style.setProperty).toHaveBeenCalledTimes(2);
  });

  it('clears the pin offset when leaving the composited path', () => {
    const cell = { style: createStyleStub() };
    const header = { querySelectorAll: vi.fn(() => [cell]) };
    cell.style.setProperty('--gn-datagrid-h-scroll', '480px');

    expect(clearDataGridHeaderPinOffset(header as unknown as ParentNode)).toBe(1);
    expect(cell.style.removeProperty).toHaveBeenCalledWith('--gn-datagrid-h-scroll');
    expect(clearDataGridHeaderPinOffset(header as unknown as ParentNode)).toBe(0);
  });

  it('tolerates a header without any fixed cell', () => {
    const header = { querySelectorAll: vi.fn(() => []) };

    expect(applyDataGridHeaderPinOffset(header as unknown as ParentNode, 240)).toBe(0);
    expect(clearDataGridHeaderPinOffset(header as unknown as ParentNode)).toBe(0);
  });

  it('recomputes native table translation when rc-table changes header scrollLeft', () => {
    const cell = { style: createStyleStub() };
    const table = { style: { translate: '' } };
    const header = {
      scrollLeft: 320,
      querySelector: vi.fn(() => table),
      querySelectorAll: vi.fn(() => [cell]),
    };

    syncDataGridHeaderHorizontalOffset(header as unknown as HTMLElement, 480, true);
    expect(table.style.translate).toBe('-160px 0');

    header.scrollLeft = 0;
    syncDataGridHeaderHorizontalOffset(header as unknown as HTMLElement, 480, true);
    expect(table.style.translate).toBe('-480px 0');

    syncDataGridHeaderHorizontalOffset(header as unknown as HTMLElement, 240, false);
    expect(table.style.translate).toBe('');
    expect(header.scrollLeft).toBe(240);
  });

  it('uses the pre-write header measurement without forcing layout during scroll', () => {
    const table = { style: { translate: '' } };
    const readScrollLeft = vi.fn(() => 0);
    const header = { querySelector: () => table, querySelectorAll: () => [] };
    Object.defineProperty(header, 'scrollLeft', { get: readScrollLeft });
    syncDataGridHeaderHorizontalOffset(header as unknown as HTMLElement, 480, true, 120);
    expect(table.style.translate).toBe('-360px 0');
    expect(readScrollLeft).not.toHaveBeenCalled();
  });

  it('resets stale header translate and pin offsets back to native scroll using body scrollLeft', () => {
    const cell = { style: createStyleStub() };
    cell.style.setProperty('--gn-datagrid-h-scroll', '640px');
    const table = { style: { translate: '-640px 0' } };
    const header = {
      scrollLeft: 900,
      querySelector: vi.fn(() => table),
      querySelectorAll: vi.fn(() => [cell]),
    };
    const body = { scrollLeft: 180 };
    const container = {
      querySelector: vi.fn((selector: string) => {
        if (selector === '.ant-table-header') return header;
        if (selector === '.ant-table-body') return body;
        return null;
      }),
    };

    const resolved = resetDataGridHeaderToNativeScroll(container as unknown as ParentNode);
    expect(resolved).toBe(180);
    expect(table.style.translate).toBe('');
    expect(cell.style.removeProperty).toHaveBeenCalledWith('--gn-datagrid-h-scroll');
    expect(header.scrollLeft).toBe(180);

    table.style.translate = '900px 0';
    const explicitResolved = resetDataGridHeaderToNativeScroll(container as unknown as ParentNode, 0);
    expect(explicitResolved).toBe(0);
    expect(table.style.translate).toBe('');
    expect(header.scrollLeft).toBe(0);
  });
});

describe('virtual body horizontal offset', () => {
  it('reads a stale compositor offset before falling back to marginLeft', () => {
    const style = {
      translate: '',
      marginLeft: '-240px',
    };
    const inner = { style } as unknown as HTMLElement;

    expect(readDataGridVirtualInnerOffset(inner)).toBe(240);
    style.translate = '-640px 0';
    expect(readDataGridVirtualInnerOffset(inner)).toBe(640);
  });
});

describe('column virtualization threshold', () => {
  it('renders narrow tables directly and virtualizes wider tables', () => {
    expect(shouldVirtualizeDataGridColumns(16)).toBe(false);
    expect(shouldVirtualizeDataGridColumns(17)).toBe(true);
    expect(shouldVirtualizeDataGridColumns(64)).toBe(true);
  });
});

describe('calculateFixedVirtualRange', () => {
  const calculateLinearReference = ({
    itemCount,
    itemHeight,
    viewportHeight,
    scrollTop,
  }: {
    itemCount: number;
    itemHeight: number;
    viewportHeight: number;
    scrollTop: number;
  }) => {
    let itemTop = 0;
    let start: number | undefined;
    let end: number | undefined;
    let offset: number | undefined;
    for (let index = 0; index < itemCount; index += 1) {
      const bottom = itemTop + itemHeight;
      if (bottom >= scrollTop && start === undefined) {
        start = index;
        offset = itemTop;
      }
      if (bottom > scrollTop + viewportHeight && end === undefined) {
        end = index;
      }
      itemTop = bottom;
    }
    if (start === undefined) {
      start = 0;
      offset = 0;
      end = Math.ceil(viewportHeight / itemHeight);
    }
    if (end === undefined) end = itemCount - 1;
    end = Math.min(end + 1, itemCount - 1);
    return { scrollHeight: itemTop, start, end, offset };
  };

  it('calculates the visible window without inspecting row data', () => {
    expect(calculateFixedVirtualRange({
      itemCount: 1_000_000,
      itemHeight: 28,
      viewportHeight: 280,
      scrollTop: 14_000_001,
    })).toEqual({
      scrollHeight: 28_000_000,
      start: 499_981,
      end: 500_030,
      offset: 13_999_468,
    });
  });

  it('keeps the preceding row at an exact item boundary like rc-virtual-list', () => {
    expect(calculateFixedVirtualRange({
      itemCount: 100,
      itemHeight: 28,
      viewportHeight: 280,
      scrollTop: 28,
    })).toEqual({
      scrollHeight: 2_800,
      start: 0,
      end: 31,
      offset: 0,
    });
  });

  it('clamps empty and end-of-list ranges safely', () => {
    expect(calculateFixedVirtualRange({
      itemCount: 0,
      itemHeight: 28,
      viewportHeight: 280,
      scrollTop: 0,
    })).toEqual({ scrollHeight: 0, start: 0, end: -1, offset: 0 });

    expect(calculateFixedVirtualRange({
      itemCount: 100,
      itemHeight: 28,
      viewportHeight: 280,
      scrollTop: Number.POSITIVE_INFINITY,
    })).toEqual({
      scrollHeight: 2_800,
      start: 70,
      end: 99,
      offset: 1_960,
    });
  });

  it('extends the dependency visible range by two viewports for native scroll coverage', () => {
    const itemCount = 40;
    const itemHeight = 7;
    const viewportHeight = 70;
    const maxScrollTop = itemCount * itemHeight - viewportHeight;
    for (let scrollTop = 0; scrollTop <= maxScrollTop; scrollTop += 1) {
      const linear = calculateLinearReference({
        itemCount,
        itemHeight,
        viewportHeight,
        scrollTop,
      });
      const overscanRows = Math.max(8, Math.ceil(viewportHeight / itemHeight) * 2);
      expect(calculateFixedVirtualRange({
        itemCount,
        itemHeight,
        viewportHeight,
        scrollTop,
      })).toEqual({
        ...linear,
        start: Math.max(0, linear.start - (overscanRows - 1)),
        end: Math.min(itemCount - 1, linear.end + (overscanRows - 1)),
        offset: Math.max(0, linear.start - (overscanRows - 1)) * itemHeight,
      });
    }
  });

  it('keeps the recorded fifteen-row native jump covered before React commits', () => {
    const itemHeight = 28;
    const viewportHeight = 840;
    const initialRange = calculateFixedVirtualRange({
      itemCount: 1_000,
      itemHeight,
      viewportHeight,
      scrollTop: 0,
    });
    const jumpedViewportBottom = (15 * itemHeight) + viewportHeight;

    expect((initialRange.end + 1) * itemHeight).toBeGreaterThanOrEqual(jumpedViewportBottom);
  });

  it('keeps a two-screen native jump covered before React commits', () => {
    const itemHeight = 28;
    const viewportHeight = 840;
    const initialRange = calculateFixedVirtualRange({
      itemCount: 1_000,
      itemHeight,
      viewportHeight,
      scrollTop: 0,
    });

    expect((initialRange.end + 1) * itemHeight).toBeGreaterThanOrEqual(viewportHeight * 3);
  });

  it('keeps the recorded reverse jump covered while React still has the old range', () => {
    const itemHeight = 28;
    const viewportHeight = 840;
    const previousVisibleRow = 112;
    const previousRange = calculateFixedVirtualRange({
      itemCount: 1_000,
      itemHeight,
      viewportHeight,
      scrollTop: previousVisibleRow * itemHeight,
    });
    const jumpedVisibleRow = previousVisibleRow - 24;

    expect(previousRange.start).toBeLessThanOrEqual(jumpedVisibleRow);
  });

  it('keeps a safety buffer before treating the current window as covering a native jump', () => {
    expect(coversFixedVirtualRange({ start: 10, end: 40 }, 28, 280, 392)).toBe(true);
    expect(coversFixedVirtualRange({ start: 10, end: 40 }, 28, 280, 280)).toBe(false);
    expect(coversFixedVirtualRange({ start: 10, end: 40 }, 28, 280, 840)).toBe(false);
  });
});

describe('createDataGridIdleCommitScheduler', () => {
  it('coalesces continuous previews into one idle commit', () => {
    let now = 0;
    let nextTimerId = 1;
    const timers = new Map<number, { callback: () => void; delay: number }>();
    const commits = vi.fn();
    const scheduler = createDataGridIdleCommitScheduler<number>({
      delayMs: 80,
      now: () => now,
      onCommit: commits,
      setTimer: (callback, delay) => {
        const id = nextTimerId++;
        timers.set(id, { callback, delay });
        return id;
      },
      clearTimer: (id) => (typeof id === 'number' ? timers.delete(id) : false),
    });

    for (let offset = 0; offset < 120; offset += 1) {
      now = offset;
      scheduler.schedule(offset * 10);
    }

    expect(commits).not.toHaveBeenCalled();
    expect(timers.size).toBe(1);

    const first = [...timers.entries()][0];
    timers.delete(first[0]);
    now = 120;
    first[1].callback();
    expect(commits).not.toHaveBeenCalled();
    expect(timers.size).toBe(1);

    const second = [...timers.entries()][0];
    timers.delete(second[0]);
    now = 199;
    second[1].callback();

    expect(commits).toHaveBeenCalledTimes(1);
    expect(commits).toHaveBeenCalledWith(1_190);
    expect(timers.size).toBe(0);
  });

  it('does not let a cancelled callback interfere with newly scheduled work', () => {
    const commits = vi.fn();
    const clearTimer = vi.fn();
    const callbacks: Array<() => void> = [];
    const scheduler = createDataGridIdleCommitScheduler<number>({
      delayMs: 0,
      onCommit: commits,
      setTimer: (callback) => {
        callbacks.push(callback);
        return callbacks.length;
      },
      clearTimer,
    });

    scheduler.schedule(320);
    scheduler.cancel();
    scheduler.schedule(640);
    callbacks[0]();

    expect(clearTimer).toHaveBeenCalledWith(1);
    expect(commits).not.toHaveBeenCalled();
    expect(scheduler.hasPending()).toBe(true);

    callbacks[1]();

    expect(commits).toHaveBeenCalledTimes(1);
    expect(commits).toHaveBeenCalledWith(640);
    expect(scheduler.hasPending()).toBe(false);
  });

  it('flushes pending work exactly once and invalidates the queued timer', () => {
    const commits = vi.fn();
    const callbacks: Array<() => void> = [];
    const scheduler = createDataGridIdleCommitScheduler<number>({
      delayMs: 80,
      onCommit: commits,
      setTimer: (callback) => {
        callbacks.push(callback);
        return callbacks.length;
      },
      clearTimer: vi.fn(),
    });

    scheduler.schedule(960);

    expect(scheduler.flush()).toBe(true);
    expect(scheduler.flush()).toBe(false);
    expect(commits).toHaveBeenCalledTimes(1);
    expect(commits).toHaveBeenCalledWith(960);

    callbacks[0]();
    expect(commits).toHaveBeenCalledTimes(1);
  });
});

describe('createDataGridVisualFrameGuard', () => {
  it('reasserts the latest preview instead of an older committed offset', () => {
    const frames: Array<() => void> = [];
    const appliedOffsets: number[] = [];
    const pendingDuringFrame: boolean[] = [];
    let interactionActive = true;
    const stopped = vi.fn();
    let guard: DataGridVisualFrameGuard<number>;
    guard = createDataGridVisualFrameGuard<number>({
      onFrame: (offset) => {
        pendingDuringFrame.push(guard.hasPending());
        appliedOffsets.push(offset);
      },
      shouldContinue: () => interactionActive,
      onStop: stopped,
      requestFrame: (callback) => {
        frames.push(() => callback(0));
        return frames.length;
      },
      cancelFrame: vi.fn(),
    });

    guard.update(320);
    expect(guard.start()).toBe(true);
    guard.update(960);
    frames.shift()?.();

    expect(appliedOffsets).toEqual([960]);
    expect(guard.hasPending()).toBe(true);

    guard.update(1_280);
    frames.shift()?.();
    expect(appliedOffsets).toEqual([960, 1_280]);

    interactionActive = false;
    frames.shift()?.();
    frames.shift()?.();

    expect(appliedOffsets).toEqual([960, 1_280, 1_280, 1_280]);
    expect(pendingDuringFrame).toEqual([true, true, true, true]);
    expect(stopped).toHaveBeenCalledTimes(1);
    expect(guard.hasPending()).toBe(false);
  });

  it('invalidates a cancelled frame before a new guard run starts', () => {
    const callbacks: Array<() => void> = [];
    const appliedOffsets: number[] = [];
    const cancelFrame = vi.fn();
    const guard = createDataGridVisualFrameGuard<number>({
      onFrame: (offset) => appliedOffsets.push(offset),
      trailingFrameCount: 0,
      requestFrame: (callback) => {
        callbacks.push(() => callback(0));
        return callbacks.length;
      },
      cancelFrame,
    });

    guard.update(240);
    guard.start();
    guard.cancel();
    guard.update(720);
    guard.start();
    callbacks[0]();
    callbacks[1]();

    expect(cancelFrame).toHaveBeenCalledWith(1);
    expect(appliedOffsets).toEqual([720]);
    expect(guard.hasPending()).toBe(false);
  });
});
