import { describe, expect, it } from 'vitest';
import { GONAVI_ROW_KEY, type Item } from '../../DataGridCore';
import {
  computeRowSelectionAfterClick,
  extractOrderedRowSelectionCatalog,
} from './rowSelectionRange';

const makeRows = (keys: Array<string | number>): Item[] => (
  keys.map((key, index) => ({
    [GONAVI_ROW_KEY]: key,
    id: index + 1,
    name: `row-${index + 1}`,
  }))
);

describe('rowSelectionRange', () => {
  const numericRows = makeRows([101, 102, 103, 104, 105]);
  const catalog = extractOrderedRowSelectionCatalog(numericRows, (key) => String(key));

  it('selects contiguous range from first row to target row on Shift+click and preserves raw key types', () => {
    const firstClick = computeRowSelectionAfterClick({
      catalog,
      currentSelectedKeys: [],
      lastAnchorKey: null,
      targetRowKey: '101',
      shiftKey: false,
      toggleKey: false,
      plainMode: 'single',
    });
    expect(firstClick).toEqual({
      nextKeys: [101],
      nextAnchorKey: '101',
    });

    const shiftClick = computeRowSelectionAfterClick({
      catalog,
      currentSelectedKeys: firstClick!.nextKeys,
      lastAnchorKey: firstClick!.nextAnchorKey,
      targetRowKey: '104',
      shiftKey: true,
      toggleKey: false,
      plainMode: 'single',
    });
    expect(shiftClick).toEqual({
      nextKeys: [101, 102, 103, 104],
      nextAnchorKey: '101',
    });

    // Adjusting target row with another Shift+click keeps the original anchor.
    const adjusted = computeRowSelectionAfterClick({
      catalog,
      currentSelectedKeys: shiftClick!.nextKeys,
      lastAnchorKey: shiftClick!.nextAnchorKey,
      targetRowKey: '103',
      shiftKey: true,
      toggleKey: false,
      plainMode: 'single',
    });
    expect(adjusted).toEqual({
      nextKeys: [101, 102, 103],
      nextAnchorKey: '101',
    });
  });

  it('supports upward Shift+click selection from a lower row to an upper row', () => {
    const result = computeRowSelectionAfterClick({
      catalog,
      currentSelectedKeys: [105],
      lastAnchorKey: '105',
      targetRowKey: '102',
      shiftKey: true,
      toggleKey: false,
      plainMode: 'toggle',
    });
    expect(result).toEqual({
      nextKeys: [102, 103, 104, 105],
      nextAnchorKey: '105',
    });
  });

  it('merges into existing selection when Shift+Ctrl/Cmd is held', () => {
    const result = computeRowSelectionAfterClick({
      catalog,
      currentSelectedKeys: [101],
      lastAnchorKey: '103',
      targetRowKey: '105',
      shiftKey: true,
      toggleKey: true,
      plainMode: 'single',
    });
    expect(result).toEqual({
      nextKeys: [101, 103, 104, 105],
      nextAnchorKey: '103',
    });
  });

  it('falls back to the focused cell row as anchor when no row was previously clicked', () => {
    const result = computeRowSelectionAfterClick({
      catalog,
      currentSelectedKeys: [],
      lastAnchorKey: null,
      fallbackCellRowKey: '101',
      targetRowKey: '103',
      shiftKey: true,
      toggleKey: false,
      plainMode: 'single',
    });
    expect(result).toEqual({
      nextKeys: [101, 102, 103],
      nextAnchorKey: '101',
    });
  });

  it('toggles individual rows with Ctrl/Cmd+click without clearing existing selection', () => {
    const added = computeRowSelectionAfterClick({
      catalog,
      currentSelectedKeys: [101],
      lastAnchorKey: '101',
      targetRowKey: '104',
      shiftKey: false,
      toggleKey: true,
      plainMode: 'single',
    });
    expect(added).toEqual({
      nextKeys: [101, 104],
      nextAnchorKey: '104',
    });

    const removed = computeRowSelectionAfterClick({
      catalog,
      currentSelectedKeys: added!.nextKeys,
      lastAnchorKey: added!.nextAnchorKey,
      targetRowKey: '101',
      shiftKey: false,
      toggleKey: true,
      plainMode: 'single',
    });
    expect(removed).toEqual({
      nextKeys: [104],
      nextAnchorKey: '101',
    });
  });
});
