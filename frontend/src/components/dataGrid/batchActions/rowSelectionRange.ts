import type React from 'react';
import { GONAVI_ROW_KEY, type Item } from '../../DataGridCore';

export interface OrderedRowSelectionCatalog {
  orderedRowKeys: string[];
  rawKeyByStr: Map<string, string | number>;
}

export const extractOrderedRowSelectionCatalog = (
  rows: readonly Item[],
  rowKeyStr: (key: React.Key) => string,
): OrderedRowSelectionCatalog => {
  const orderedRowKeys: string[] = [];
  const rawKeyByStr = new Map<string, string | number>();
  for (const row of rows) {
    const rawKey = row?.[GONAVI_ROW_KEY];
    if (rawKey === undefined || rawKey === null) continue;
    const keyStr = rowKeyStr(rawKey);
    orderedRowKeys.push(keyStr);
    rawKeyByStr.set(keyStr, rawKey);
  }
  return { orderedRowKeys, rawKeyByStr };
};

export const resolveRowSelectionAnchorKey = (
  lastAnchorKey: string | null | undefined,
  currentSelectedKeys: Iterable<unknown>,
  orderedRowKeys: readonly string[],
  fallbackCellRowKey?: string | null,
): string | null => {
  if (lastAnchorKey && orderedRowKeys.includes(lastAnchorKey)) {
    return lastAnchorKey;
  }
  const selectedList = Array.from(currentSelectedKeys, (key) => String(key));
  for (let i = selectedList.length - 1; i >= 0; i -= 1) {
    if (orderedRowKeys.includes(selectedList[i])) {
      return selectedList[i];
    }
  }
  if (fallbackCellRowKey && orderedRowKeys.includes(fallbackCellRowKey)) {
    return fallbackCellRowKey;
  }
  return null;
};

export interface ComputeRowSelectionRangeInput {
  catalog: OrderedRowSelectionCatalog;
  currentSelectedKeys: Iterable<unknown>;
  lastAnchorKey: string | null | undefined;
  fallbackCellRowKey?: string | null;
  targetRowKey: string;
  shiftKey: boolean;
  toggleKey: boolean;
  /** Default click mode when neither Shift nor Ctrl/Cmd is pressed. */
  plainMode: 'single' | 'toggle';
}

export interface ComputedRowSelectionResult {
  nextKeys: Array<string | number>;
  nextAnchorKey: string | null;
}

export const computeRowSelectionAfterClick = ({
  catalog,
  currentSelectedKeys,
  lastAnchorKey,
  fallbackCellRowKey,
  targetRowKey,
  shiftKey,
  toggleKey,
  plainMode,
}: ComputeRowSelectionRangeInput): ComputedRowSelectionResult | null => {
  const { orderedRowKeys, rawKeyByStr } = catalog;
  const targetIndex = orderedRowKeys.indexOf(targetRowKey);
  if (targetIndex === -1) return null;

  const selectedSet = new Set<string>();
  for (const key of currentSelectedKeys) {
    selectedSet.add(String(key));
  }

  if (shiftKey) {
    const anchorKey = resolveRowSelectionAnchorKey(
      lastAnchorKey,
      currentSelectedKeys,
      orderedRowKeys,
      fallbackCellRowKey,
    );
    const anchorIndex = anchorKey ? orderedRowKeys.indexOf(anchorKey) : -1;
    if (anchorIndex !== -1) {
      const [startIndex, endIndex] = anchorIndex <= targetIndex
        ? [anchorIndex, targetIndex]
        : [targetIndex, anchorIndex];
      const nextSet = toggleKey ? new Set(selectedSet) : new Set<string>();
      for (let i = startIndex; i <= endIndex; i += 1) {
        nextSet.add(orderedRowKeys[i]);
      }
      return {
        nextKeys: orderedRowKeys
          .filter((key) => nextSet.has(key))
          .map((key) => rawKeyByStr.get(key) ?? key),
        // Preserve the anchor so subsequent Shift+clicks adjust the range from the same origin.
        nextAnchorKey: anchorKey,
      };
    }
  }

  if (toggleKey || plainMode === 'toggle') {
    if (selectedSet.has(targetRowKey)) {
      selectedSet.delete(targetRowKey);
    } else {
      selectedSet.add(targetRowKey);
    }
    return {
      nextKeys: orderedRowKeys
        .filter((key) => selectedSet.has(key))
        .map((key) => rawKeyByStr.get(key) ?? key),
      nextAnchorKey: targetRowKey,
    };
  }

  // Plain single-row click (row-number column): clicking the only selected row clears it.
  if (selectedSet.size === 1 && selectedSet.has(targetRowKey)) {
    return {
      nextKeys: [],
      nextAnchorKey: null,
    };
  }
  return {
    nextKeys: [rawKeyByStr.get(targetRowKey) ?? targetRowKey],
    nextAnchorKey: targetRowKey,
  };
};
