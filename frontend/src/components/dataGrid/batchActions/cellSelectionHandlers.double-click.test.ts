import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCellSelectionInteraction } from './cellSelectionInteraction';
import { GONAVI_ROW_KEY } from '../../DataGridCore';
import type { DataGridBatchActionsContext } from '../../useDataGridBatchActions';

describe('createCellSelectionInteraction.selectSingleCell', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('clears DOM selection on single click and preserves it when requested for double-click', () => {
    const removeAllRanges = vi.fn();
    vi.stubGlobal('document', {
      getSelection: () => ({ removeAllRanges }),
    });

    const container = {
      contains: () => true,
      querySelector: () => null,
      querySelectorAll: () => [],
    } as unknown as HTMLDivElement;

    const ctx = {
      canModifyData: false,
      columnIndexMap: new Map([['payload', 0]]),
      isWritableResultColumn: () => false,
      effectiveEditLocator: { readOnly: true },
      selectionStartRef: { current: null },
      displayDataRef: {
        current: [{ [GONAVI_ROW_KEY]: 'row-1', payload: 'hello world' }],
      },
      rowKeyStr: String,
      GONAVI_ROW_KEY,
      displayColumnNames: ['payload'],
      currentSelectionRef: { current: new Set<string>() },
      updateCellSelection: vi.fn(),
      cellSelectionRafRef: { current: null },
      cancelAnimationFrame: vi.fn(),
      requestAnimationFrame: vi.fn(),
      cellSelectionAutoScrollRafRef: { current: null },
      cellSelectionAutoScrollControllerRef: { current: null },
      isDraggingRef: { current: false },
      cellSelectionPointerRef: { current: null },
      markCellSelectionUserSelection: vi.fn(),
      cellEditModeRef: { current: false },
      setCellEditMode: vi.fn(),
      suppressCellSelectionClickRef: { current: false },
      pendingCellSelectionStartRef: { current: null },
      rowIndexMapRef: { current: new Map<string, number>() },
      cellSelectionAnchorSourceRef: { current: 'none' },
      makeCellKey: (rowKey: string, colName: string) => `${rowKey}::${colName}`,
      setSelectedCells: vi.fn(),
      markCellSelectionDeleteEligible: vi.fn(),
    } as unknown as DataGridBatchActionsContext;

    const interaction = createCellSelectionInteraction({ container, ctx });

    interaction.selectSingleCell({ rowKey: 'row-1', colName: 'payload' });
    expect(removeAllRanges).toHaveBeenCalledTimes(1);

    interaction.selectSingleCell(
      { rowKey: 'row-1', colName: 'payload' },
      { preserveDomSelection: true },
    );
    expect(removeAllRanges).toHaveBeenCalledTimes(1);
  });
});
