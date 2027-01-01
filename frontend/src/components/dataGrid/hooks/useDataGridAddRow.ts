import { useCallback } from 'react';
import { GONAVI_ROW_KEY } from '../../DataGridCore';
import type { UseDataGridRowActionsInput } from './useDataGridRowActions';

type AddRowInput = Pick<UseDataGridRowActionsInput,
    'canModifyData' | 'visibleColumnNames' | 'pendingScrollToBottomRef' | 'setAddedRows'
    | 'setSelectedRowKeys' | 'resetCellSelection'
>;

let addRowSequence = 0;

export const useDataGridAddRow = ({
    canModifyData, visibleColumnNames, pendingScrollToBottomRef, setAddedRows,
    setSelectedRowKeys, resetCellSelection,
}: AddRowInput) => useCallback(() => {
    if (!canModifyData) return;
    addRowSequence += 1;
    const rowKey = `new-${Date.now()}-${addRowSequence}`;
    const newRow: Record<string, unknown> = { [GONAVI_ROW_KEY]: rowKey };
    visibleColumnNames.forEach(column => { newRow[column] = ''; });
    pendingScrollToBottomRef.current = true;
    resetCellSelection();
    setSelectedRowKeys([]);
    setAddedRows(prev => [...prev, newRow]);
}, [canModifyData, pendingScrollToBottomRef, resetCellSelection, setAddedRows, setSelectedRowKeys, visibleColumnNames]);
