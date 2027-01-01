import React, { useEffect, useRef } from 'react';
import {
  buildAllDataCellKeys,
  isGridSelectAllEventTarget,
  isSelectAllKeyCombo,
} from '../batchActions/gridGesturesInteraction';
import {
  computeRowSelectionAfterClick,
  extractOrderedRowSelectionCatalog,
} from '../batchActions/rowSelectionRange';
import { GONAVI_ROW_KEY, type Item } from '../../DataGridCore';

// 网格手势挂载层（Navicat 式交互对齐）：
// Ctrl/Cmd+A 只全选数据单元格 —— 复用单元格选区管线
// （currentSelectionRef / updateCellSelection / cellEditMode），
// 滚动时的可视化重放由既有的容器 scroll capture 处理器负责。
// 判定与计算都在 gridGesturesInteraction（纯逻辑，可单测），本文件只挂监听。

export interface UseDataGridGridGesturesInput {
  containerRef: React.RefObject<HTMLDivElement | null>;
  isActive: boolean;
  isTableSurfaceActive: boolean;
  displayDataRef: { current: Item[] };
  displayColumnNames: readonly string[];
  rowKeyStr: (key: React.Key) => string;
  makeCellKey: (rowKey: string, colName: string) => string;
  canModifyData: boolean;
  cellEditModeRef: { current: boolean };
  setCellEditMode: (value: boolean) => void;
  setSelectedCells: (cells: Set<string>) => void;
  currentSelectionRef: { current: Set<string> };
  selectionStartRef: { current: { rowKey: string; colName: string } | null };
  pendingCellSelectionStartRef: { current: unknown };
  updateCellSelection: (cells: Set<string>) => void;
  markCellSelectionDeleteEligible: (eligible: boolean) => void;
  markCellSelectionUserSelection: (user: boolean) => void;
  /** 空白选择列模式（Navicat 风格默认）：点击行首切换整行选中。 */
  selectionColumnBlank: boolean;
  /** 行选中状态（selectedRowKeys）引用与写入，空白选择列点击选行用。 */
  rowSelectionKeysRef: { current: Iterable<unknown> };
  setRowSelectionKeys: (keys: Array<string | number>) => void;
}

export const useDataGridGridGestures = ({
  containerRef, isActive, isTableSurfaceActive, selectionColumnBlank, displayDataRef, displayColumnNames,
  rowKeyStr, makeCellKey, canModifyData, cellEditModeRef, setCellEditMode,
  setSelectedCells, currentSelectionRef, selectionStartRef, pendingCellSelectionStartRef,
  updateCellSelection, markCellSelectionDeleteEligible, markCellSelectionUserSelection,
  rowSelectionKeysRef, setRowSelectionKeys,
}: UseDataGridGridGesturesInput) => {
  // 让常驻监听器读到最新列名，避免列集合变化时反复摘挂监听。
  const displayColumnNamesRef = useRef(displayColumnNames);
  useEffect(() => {
    displayColumnNamesRef.current = displayColumnNames;
  }, [displayColumnNames]);
  const selectionColumnBlankRef = useRef(selectionColumnBlank);
  useEffect(() => {
    selectionColumnBlankRef.current = selectionColumnBlank;
  }, [selectionColumnBlank]);
  // 跨 useEffect 持久化行选择锚点，避免无关重挂载把连续 Shift 选区的起点重置。
  const lastRowSelectionAnchorRef = useRef<string | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!isActive || !isTableSurfaceActive || !container) return;

    const applySelectAll = () => {
      const rows = displayDataRef.current ?? [];
      const columnNames = displayColumnNamesRef.current;
      if (rows.length === 0 || columnNames.length === 0) return;
      const { cellKeys, anchor } = buildAllDataCellKeys({
        rows, rowKeyField: GONAVI_ROW_KEY, rowKeyStr, columnNames, makeCellKey,
      });
      if (!anchor) return;
      currentSelectionRef.current = cellKeys;
      selectionStartRef.current = anchor;
      pendingCellSelectionStartRef.current = null;
      // 与 shift+click 批选同路径：可编辑网格进入批量模式，删除/填充工具可用。
      if (canModifyData && !cellEditModeRef.current) {
        cellEditModeRef.current = true;
        setCellEditMode(true);
      }
      setSelectedCells(new Set(cellKeys));
      markCellSelectionDeleteEligible(canModifyData);
      markCellSelectionUserSelection(true);
      updateCellSelection(cellKeys);
    };

    const handleWindowKeyDown = (event: KeyboardEvent) => {
      if (!isSelectAllKeyCombo(event)) return;
      if (!isGridSelectAllEventTarget(event.target, container)) return;
      event.preventDefault();
      event.stopPropagation();
      applySelectAll();
    };

    // 空白选择列（Navicat 风格默认）：按下锚定整行选中态，不松手拖动即按
    // 区间渐进涂选/取消（paint 语义），松开提交。纯 DOM 事件 + 受控状态，
    // 无复选框（renderCell 已置空），不存在与 antd 勾选态的竞争。
    let dragAnchorRowKey: string | null = null;
    // 拖选收尾的 click 可能落在容器外（此时标记未被消费），
    // 用「容器内下一次普通按下」兜底复位，避免误吞后续点击。
    const rowDragJustEndedRef = { current: false };
    let dragPaintState = false;
    let dragOrderedRowKeys: readonly string[] = [];
    // DOM 的 data-row-key 恒为字符串，而 antd rowKey 用原始值（查询结果为数字）严格比较；
    // 写回选中集合必须还原原始键类型，否则行匹配不上（选中态不渲染）。
    let dragRawKeyByStr = new Map<string, string | number>();
    let dragLastRowKey: string | null = null;
    let dragRafId: number | null = null;

    const applyPaint = (currentRowKey: string) => {
      if (!dragAnchorRowKey) return;
      const anchorIndex = dragOrderedRowKeys.indexOf(dragAnchorRowKey);
      const currentIndex = dragOrderedRowKeys.indexOf(currentRowKey);
      if (anchorIndex === -1 || currentIndex === -1) return;
      const [startIndex, endIndex] = anchorIndex <= currentIndex
        ? [anchorIndex, currentIndex]
        : [currentIndex, anchorIndex];
      const selected = new Set<string>();
      for (const key of rowSelectionKeysRef.current) selected.add(String(key));
      for (let i = startIndex; i <= endIndex; i += 1) {
        const key = dragOrderedRowKeys[i];
        if (dragPaintState) selected.add(key);
        else selected.delete(key);
      }
      // 输出保持行的显示顺序，勾选态与视觉行序一致。
      const nextKeys = dragOrderedRowKeys.filter((key) => selected.has(key));
      setRowSelectionKeys(nextKeys.map((key) => dragRawKeyByStr.get(key) ?? key));
    };

    const endRowDrag = () => {
      if (dragRafId !== null) {
        cancelAnimationFrame(dragRafId);
        dragRafId = null;
      }
      dragAnchorRowKey = null;
      dragLastRowKey = null;
      document.body.classList.remove('gn-datagrid-row-select-dragging');
    };

    const resolveSelectionRowKey = (target: EventTarget | null): string | null => {
      if (!(target instanceof HTMLElement)) return null;
      // 虚拟网格（BodyGrid）下行与单元格都是 div：选择列带
      // .ant-table-selection-column，行键挂在 .ant-table-row 上。
      const cell = target.closest('.ant-table-selection-column');
      if (!(cell instanceof HTMLElement) || !container.contains(cell)) return null;
      const rowEl = cell.closest('.ant-table-row');
      if (!(rowEl instanceof HTMLElement)) return null; // 表头等非行元素不参与
      return rowEl.getAttribute('data-row-key');
    };

    const resolveRowNumberRowKey = (target: EventTarget | null): string | null => {
      if (!(target instanceof HTMLElement)) return null;
      const cell = target.closest('.data-grid-row-number-cell');
      if (!(cell instanceof HTMLElement) || !container.contains(cell)) return null;
      const rowEl = cell.closest('.ant-table-row');
      if (!(rowEl instanceof HTMLElement)) return null;
      return rowEl.getAttribute('data-row-key');
    };

    const handleContainerMouseDownCapture = (event: MouseEvent) => {
      if (!rowDragJustEndedRef.current) return;
      if (resolveSelectionRowKey(event.target)) return;
      rowDragJustEndedRef.current = false;
    };

    const handleSelectionColumnMouseDown = (event: MouseEvent) => {
      if (event.button !== 0) return;
      // 行号列 Shift+按下时立即阻断浏览器文本拖选，避免点击瞬间整表文字闪蓝。
      if (event.shiftKey && resolveRowNumberRowKey(event.target)) {
        event.preventDefault();
        return;
      }
      const rowKey = resolveSelectionRowKey(event.target);
      if (!rowKey) return;
      const catalog = extractOrderedRowSelectionCatalog(displayDataRef.current ?? [], rowKeyStr);
      if (!catalog.orderedRowKeys.includes(rowKey)) return;

      // 复选框模式下的 Shift+按下：阻止浏览器拖选文字，交给 click 阶段执行范围连选。
      if (!selectionColumnBlankRef.current) {
        if (event.shiftKey) {
          event.preventDefault();
        }
        return;
      }

      // capture 阶段接管：阻断单元格选区与文本拖选。
      event.stopPropagation();
      event.preventDefault();

      // 空白选择列支持「先点第 1 行 -> 按住 Shift 点击目标行」连续范围选中。
      if (event.shiftKey) {
        const computed = computeRowSelectionAfterClick({
          catalog,
          currentSelectedKeys: rowSelectionKeysRef.current,
          lastAnchorKey: lastRowSelectionAnchorRef.current,
          fallbackCellRowKey: selectionStartRef.current?.rowKey,
          targetRowKey: rowKey,
          shiftKey: true,
          toggleKey: event.ctrlKey || event.metaKey,
          plainMode: 'toggle',
        });
        if (computed) {
          lastRowSelectionAnchorRef.current = computed.nextAnchorKey;
          setRowSelectionKeys(computed.nextKeys);
        }
        rowDragJustEndedRef.current = true;
        return;
      }

      lastRowSelectionAnchorRef.current = rowKey;
      dragAnchorRowKey = rowKey;
      dragOrderedRowKeys = catalog.orderedRowKeys;
      dragRawKeyByStr = catalog.rawKeyByStr;
      dragLastRowKey = rowKey;
      dragPaintState = !Array.from(rowSelectionKeysRef.current)
        .some((key) => String(key) === rowKey);
      // 松手后的收尾 click 由此标记吞掉（见 handleContainerClickCapture）。
      rowDragJustEndedRef.current = true;
      document.body.classList.add('gn-datagrid-row-select-dragging');
      applyPaint(rowKey);
    };

    const handleDocumentMouseMove = (event: MouseEvent) => {
      if (!dragAnchorRowKey) return;
      const target = document.elementFromPoint(event.clientX, event.clientY);
      const rowEl = target instanceof HTMLElement ? target.closest('.ant-table-row[data-row-key]') : null;
      const rowKey = rowEl instanceof HTMLElement ? rowEl.getAttribute('data-row-key') : null;
      if (!rowKey || rowKey === dragLastRowKey) return;
      if (!dragOrderedRowKeys.includes(rowKey)) return;
      dragLastRowKey = rowKey;
      if (dragRafId !== null) cancelAnimationFrame(dragRafId);
      dragRafId = requestAnimationFrame(() => {
        dragRafId = null;
        applyPaint(rowKey);
      });
    };

    const handleDocumentMouseUp = () => {
      if (dragAnchorRowKey) endRowDrag();
    };

    // 点击捕获：
    // a) 吞掉空白列拖选/Shift连选收尾的 click（避免覆盖刚涂选的行）；
    // b) 行号列与复选框列支持 Shift 连续范围选行与锚点记录；
    // c) 点击行首选择列与行号列之外的任何区域时清空行选中（Navicat 习惯）。
    const handleContainerClickCapture = (event: MouseEvent) => {
      if (rowDragJustEndedRef.current) {
        rowDragJustEndedRef.current = false;
        event.preventDefault();
        event.stopPropagation();
        return;
      }

      const rowNumberKey = resolveRowNumberRowKey(event.target);
      if (rowNumberKey) {
        const hasRangeOrToggle = event.shiftKey || event.ctrlKey || event.metaKey;
        if (hasRangeOrToggle) {
          const catalog = extractOrderedRowSelectionCatalog(displayDataRef.current ?? [], rowKeyStr);
          const computed = computeRowSelectionAfterClick({
            catalog,
            currentSelectedKeys: rowSelectionKeysRef.current,
            lastAnchorKey: lastRowSelectionAnchorRef.current,
            fallbackCellRowKey: selectionStartRef.current?.rowKey,
            targetRowKey: rowNumberKey,
            shiftKey: event.shiftKey,
            toggleKey: event.ctrlKey || event.metaKey,
            plainMode: 'single',
          });
          if (computed) {
            event.preventDefault();
            event.stopPropagation();
            document.getSelection?.()?.removeAllRanges();
            lastRowSelectionAnchorRef.current = computed.nextAnchorKey;
            setRowSelectionKeys(computed.nextKeys);
            return;
          }
        }
        // 普通行号点击：记录锚点后交由行号列既有单选逻辑执行。
        lastRowSelectionAnchorRef.current = rowNumberKey;
        return;
      }

      const selectionColRowKey = resolveSelectionRowKey(event.target);
      if (selectionColRowKey) {
        if (!selectionColumnBlankRef.current && event.shiftKey) {
          const catalog = extractOrderedRowSelectionCatalog(displayDataRef.current ?? [], rowKeyStr);
          const computed = computeRowSelectionAfterClick({
            catalog,
            currentSelectedKeys: rowSelectionKeysRef.current,
            lastAnchorKey: lastRowSelectionAnchorRef.current,
            fallbackCellRowKey: selectionStartRef.current?.rowKey,
            targetRowKey: selectionColRowKey,
            shiftKey: true,
            toggleKey: event.ctrlKey || event.metaKey,
            plainMode: 'toggle',
          });
          if (computed) {
            event.preventDefault();
            event.stopPropagation();
            document.getSelection?.()?.removeAllRanges();
            lastRowSelectionAnchorRef.current = computed.nextAnchorKey;
            setRowSelectionKeys(computed.nextKeys);
            return;
          }
        }
        lastRowSelectionAnchorRef.current = selectionColRowKey;
        return;
      }

      // 仅在 Navicat 空白选择列模式下，点击行首之外的区域清空整行选中；
      // 复选框模式下勾选框代表显式行勾选，点击数据单元格聚焦或编辑不得取消已勾选行。
      if (!selectionColumnBlankRef.current) return;

      let hasSelection = false;
      for (const key of rowSelectionKeysRef.current) {
        if (String(key).length > 0) { hasSelection = true; break; }
      }
      if (!hasSelection) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (!target || !container.contains(target)) return;
      // 表头的行号列与全选复选框列不带 .ant-table-row，必须放行，避免点击表头全选时误清选区。
      if (target.closest('.data-grid-row-number-cell')) return;
      if (target.closest('.ant-table-selection-column')) return;
      lastRowSelectionAnchorRef.current = null;
      setRowSelectionKeys([]);
    };

    container.addEventListener('mousedown', handleContainerMouseDownCapture, true);
    container.addEventListener('mousedown', handleSelectionColumnMouseDown, true);
    container.addEventListener('click', handleContainerClickCapture, true);
    document.addEventListener('mousemove', handleDocumentMouseMove);
    document.addEventListener('mouseup', handleDocumentMouseUp);
    window.addEventListener('keydown', handleWindowKeyDown, true);
    return () => {
      container.removeEventListener('mousedown', handleContainerMouseDownCapture, true);
      container.removeEventListener('mousedown', handleSelectionColumnMouseDown, true);
      container.removeEventListener('click', handleContainerClickCapture, true);
      document.removeEventListener('mousemove', handleDocumentMouseMove);
      document.removeEventListener('mouseup', handleDocumentMouseUp);
      endRowDrag();
      window.removeEventListener('keydown', handleWindowKeyDown, true);
    };
  }, [
    canModifyData, cellEditModeRef, containerRef, currentSelectionRef, displayColumnNames,
    displayDataRef, isActive, isTableSurfaceActive, makeCellKey, markCellSelectionDeleteEligible,
    markCellSelectionUserSelection, pendingCellSelectionStartRef, rowKeyStr, rowSelectionKeysRef,
    selectionColumnBlank, selectionStartRef, setCellEditMode, setSelectedCells, setRowSelectionKeys,
    updateCellSelection, displayDataRef, GONAVI_ROW_KEY,
  ]);
};

export default useDataGridGridGestures;
