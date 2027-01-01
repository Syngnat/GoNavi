// @vitest-environment jsdom
import React, { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GONAVI_ROW_KEY, type Item } from '../../DataGridCore';
import { useDataGridGridGestures } from './useDataGridGridGestures';

const ROWS: Item[] = [1, 2, 3, 4, 5].map((id) => ({
  [GONAVI_ROW_KEY]: id,
  id,
  name: `row-${id}`,
}));

function Harness({
  selectionColumnBlank,
  selectedKeysRef,
  onSetRowSelectionKeys,
}: {
  selectionColumnBlank: boolean;
  selectedKeysRef: { current: Array<string | number> };
  onSetRowSelectionKeys: (keys: Array<string | number>) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const displayDataRef = useRef<Item[]>(ROWS);
  const cellEditModeRef = useRef(false);
  const currentSelectionRef = useRef(new Set<string>());
  const selectionStartRef = useRef<{ rowKey: string; colName: string } | null>(null);
  const pendingCellSelectionStartRef = useRef<unknown>(null);

  useDataGridGridGestures({
    containerRef,
    isActive: true,
    isTableSurfaceActive: true,
    displayDataRef,
    displayColumnNames: ['id', 'name'],
    rowKeyStr: (k) => String(k),
    makeCellKey: (r, c) => `${r}|${c}`,
    canModifyData: false,
    cellEditModeRef,
    setCellEditMode: vi.fn(),
    setSelectedCells: vi.fn(),
    currentSelectionRef,
    selectionStartRef,
    pendingCellSelectionStartRef,
    updateCellSelection: vi.fn(),
    markCellSelectionDeleteEligible: vi.fn(),
    markCellSelectionUserSelection: vi.fn(),
    selectionColumnBlank,
    rowSelectionKeysRef: selectedKeysRef,
    setRowSelectionKeys: (keys) => {
      selectedKeysRef.current = keys;
      onSetRowSelectionKeys(keys);
    },
  });

  return (
    <div ref={containerRef} data-testid="grid-root">
      <div className="ant-table-thead">
        <div className="ant-table-selection-column" data-testid="header-select-all">all</div>
        <div className="data-grid-row-number-cell" data-testid="header-row-num">#</div>
      </div>
      {ROWS.map((row) => {
        const key = String(row[GONAVI_ROW_KEY]);
        return (
          <div key={key} className="ant-table-row" data-row-key={key}>
            <div className="ant-table-selection-column" data-testid={`sel-${key}`} />
            <div className="data-grid-row-number-cell" data-testid={`num-${key}`}>{key}</div>
            <div className="ant-table-cell" data-testid={`cell-${key}`}>{row.name}</div>
          </div>
        );
      })}
    </div>
  );
}

describe('useDataGridGridGestures Shift row range selection', () => {
  let host: HTMLDivElement | null = null;
  let root: Root | null = null;

  afterEach(() => {
    if (root) {
      act(() => {
        root!.unmount();
      });
      root = null;
    }
    host?.remove();
    host = null;
  });

  it('supports Shift+click range selection on blank selection column and preserves selection on header click', () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    const selectedKeysRef = { current: [] as Array<string | number> };
    const onSet = vi.fn();

    act(() => {
      root!.render(
        <Harness
          selectionColumnBlank
          selectedKeysRef={selectedKeysRef}
          onSetRowSelectionKeys={onSet}
        />,
      );
    });

    const sel1 = host.querySelector('[data-testid="sel-1"]')!;
    const sel4 = host.querySelector('[data-testid="sel-4"]')!;
    const headerSelectAll = host.querySelector('[data-testid="header-select-all"]')!;

    act(() => {
      sel1.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      sel1.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
      sel1.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
    });
    expect(selectedKeysRef.current).toEqual([1]);

    act(() => {
      sel4.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, shiftKey: true }));
      sel4.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, shiftKey: true }));
      sel4.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0, shiftKey: true }));
    });
    expect(selectedKeysRef.current).toEqual([1, 2, 3, 4]);

    // Clicking the table header selection column must not clear existing row selection.
    act(() => {
      headerSelectAll.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
    });
    expect(selectedKeysRef.current).toEqual([1, 2, 3, 4]);
  });

  it('supports Shift+click range selection on row-number cells and prevents text selection on mousedown', () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    const selectedKeysRef = { current: [1] as Array<string | number> };
    const onSet = vi.fn();

    act(() => {
      root!.render(
        <Harness
          selectionColumnBlank={false}
          selectedKeysRef={selectedKeysRef}
          onSetRowSelectionKeys={onSet}
        />,
      );
    });

    const num1 = host.querySelector('[data-testid="num-1"]')!;
    const num3 = host.querySelector('[data-testid="num-3"]')!;

    act(() => {
      num1.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
    });

    const shiftDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, shiftKey: true });
    act(() => {
      num3.dispatchEvent(shiftDown);
      num3.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, shiftKey: true }));
    });
    expect(shiftDown.defaultPrevented).toBe(true);
    expect(selectedKeysRef.current).toEqual([1, 2, 3]);
  });

  it('preserves checked row selection when clicking a data cell in checkbox mode, while clearing it in blank selection mode', () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    const checkboxSelectedKeysRef = { current: [5] as Array<string | number> };
    const onCheckboxSet = vi.fn();

    act(() => {
      root!.render(
        <Harness
          selectionColumnBlank={false}
          selectedKeysRef={checkboxSelectedKeysRef}
          onSetRowSelectionKeys={onCheckboxSet}
        />,
      );
    });

    const cell5 = host.querySelector('[data-testid="cell-5"]')!;
    act(() => {
      cell5.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
    });
    expect(checkboxSelectedKeysRef.current).toEqual([5]);
    expect(onCheckboxSet).not.toHaveBeenCalled();

    const blankSelectedKeysRef = { current: [5] as Array<string | number> };
    const onBlankSet = vi.fn();
    act(() => {
      root!.render(
        <Harness
          selectionColumnBlank
          selectedKeysRef={blankSelectedKeysRef}
          onSetRowSelectionKeys={onBlankSet}
        />,
      );
    });

    const blankCell5 = host.querySelector('[data-testid="cell-5"]')!;
    act(() => {
      blankCell5.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
    });
    expect(blankSelectedKeysRef.current).toEqual([]);
    expect(onBlankSet).toHaveBeenCalledWith([]);
  });
});
