// 连接树表/视图节点多选的纯辅助：可视顺序收集与「右键是否作用于多选对象」判定。
// DOM 顺序即树的可见顺序（虚拟滚动容器内同样成立），拖选 / Shift 范围
// 都以它为准，避免重算 treeData × expandedKeys 的展开序。

export type MultiSelectableNode = {
  key?: unknown;
  type?: string;
  dataRef?: Record<string, any>;
};

export type SidebarSelectableObjectKind = 'table' | 'view';

export type SidebarSelectableRowMatch = {
  key: string;
  kind: SidebarSelectableObjectKind;
};

const TABLE_NODE_DOM_SELECTOR = '[data-sidebar-node-type="table"][data-sidebar-node-key]';
const VIEW_NODE_DOM_SELECTOR = '[data-sidebar-node-type="view"][data-sidebar-node-key], [data-sidebar-node-type="materialized-view"][data-sidebar-node-key]';
const OBJECT_NODE_DOM_SELECTOR = `${TABLE_NODE_DOM_SELECTOR}, ${VIEW_NODE_DOM_SELECTOR}`;

export const isSidebarViewNodeType = (type: unknown): boolean => (
  type === 'view' || type === 'materialized-view'
);

const readRowKey = (element: Element | null | undefined): string => (
  String((element as HTMLElement | null)?.dataset?.sidebarNodeKey || '').trim()
);

const readRowKind = (element: Element | null | undefined): SidebarSelectableObjectKind | null => {
  const type = String((element as HTMLElement | null)?.dataset?.sidebarNodeType || '').trim();
  if (type === 'table') return 'table';
  if (isSidebarViewNodeType(type)) return 'view';
  return null;
};

const readRowMatch = (element: Element | null | undefined): SidebarSelectableRowMatch | null => {
  const key = readRowKey(element);
  const kind = readRowKind(element);
  return key && kind ? { key, kind } : null;
};

// 从行内任意子元素解出所属表/视图行的 key 与对象类别：
// 节点的 data 标记落在标题 span 上，按下图标 / 缩进 / 行内空白时目标不是它，
// 因此再向上一级取树行，从行内回查标记。非表/视图行返回 null。
export const resolveSelectableObjectRowFromElement = (
  element: Element | null | undefined,
): SidebarSelectableRowMatch | null => {
  if (!element || typeof (element as Element).closest !== 'function') return null;
  const marker = element.closest(OBJECT_NODE_DOM_SELECTOR);
  if (marker) return readRowMatch(marker);
  const row = element.closest('.ant-tree-treenode');
  if (!row) return null;
  return readRowMatch(row.querySelector(OBJECT_NODE_DOM_SELECTOR));
};

// 从行内任意子元素解出所属表行的 key；非表行返回空串。
export const resolveTableRowKeyFromElement = (element: Element | null | undefined): string => {
  const match = resolveSelectableObjectRowFromElement(element);
  return match?.kind === 'table' ? match.key : '';
};

// 按可视顺序返回容器内全部指定类别对象行 key（去重、过滤空值）。
export const collectVisibleObjectKeys = (
  container: HTMLElement | null,
  kind: SidebarSelectableObjectKind,
): string[] => {
  if (!container) return [];
  const selector = kind === 'view' ? VIEW_NODE_DOM_SELECTOR : TABLE_NODE_DOM_SELECTOR;
  const keys: string[] = [];
  container.querySelectorAll<HTMLElement>(selector).forEach((row) => {
    const key = String(row.dataset.sidebarNodeKey || '').trim();
    if (key && !keys.includes(key)) keys.push(key);
  });
  return keys;
};

// 按可视顺序返回容器内全部表行 key（去重、过滤空值）。
export const collectVisibleTableKeys = (container: HTMLElement | null): string[] => (
  collectVisibleObjectKeys(container, 'table')
);

// 返回 fromKey..toKey（含两端）在可视顺序中的同类别对象 key 闭区间。
// 任一端不在可视行中时返回空数组：调用方据此放弃本次范围操作，回落默认单选。
export const collectVisibleObjectRangeKeys = (
  container: HTMLElement | null,
  fromKey: string,
  toKey: string,
  kind: SidebarSelectableObjectKind,
): string[] => {
  if (!container || !fromKey || !toKey) return [];
  const visibleKeys = collectVisibleObjectKeys(container, kind);
  const fromIndex = visibleKeys.indexOf(fromKey);
  const toIndex = visibleKeys.indexOf(toKey);
  if (fromIndex < 0 || toIndex < 0) return [];
  const [start, end] = fromIndex <= toIndex ? [fromIndex, toIndex] : [toIndex, fromIndex];
  return visibleKeys.slice(start, end + 1);
};

// 返回 fromKey..toKey（含两端）在可视顺序中的表 key 闭区间。
export const collectVisibleTableRangeKeys = (
  container: HTMLElement | null,
  fromKey: string,
  toKey: string,
): string[] => collectVisibleObjectRangeKeys(container, fromKey, toKey, 'table');

// 右键落在 node 上时，若当前选中集是「多张表且包含该表」则返回这些节点，
// 否则返回 null（走单表菜单）。非 table 节点一律视为单选。
export const resolveMultiTableSelection = (
  node: MultiSelectableNode | null | undefined,
  selectedNodes: ReadonlyArray<MultiSelectableNode | null | undefined> | null | undefined,
): MultiSelectableNode[] | null => {
  if (!node || node.type !== 'table') return null;
  const nodes = (selectedNodes || []).filter(Boolean) as MultiSelectableNode[];
  if (nodes.length <= 1) return null;
  const nodeKey = String(node.key || '');
  if (!nodes.every((candidate) => candidate.type === 'table')) return null;
  return nodes.some((candidate) => String(candidate.key || '') === nodeKey) ? nodes : null;
};

// 右键落在视图节点上时，若当前选中集是「多个视图且包含该视图」则返回这些节点，
// 否则返回 null（走单视图菜单）。
export const resolveMultiViewSelection = (
  node: MultiSelectableNode | null | undefined,
  selectedNodes: ReadonlyArray<MultiSelectableNode | null | undefined> | null | undefined,
): MultiSelectableNode[] | null => {
  if (!node || !isSidebarViewNodeType(node.type)) return null;
  const nodes = (selectedNodes || []).filter(Boolean) as MultiSelectableNode[];
  if (nodes.length <= 1) return null;
  const nodeKey = String(node.key || '');
  if (!nodes.every((candidate) => isSidebarViewNodeType(candidate.type))) return null;
  return nodes.some((candidate) => String(candidate.key || '') === nodeKey) ? nodes : null;
};

/**
 * 把树的选中集归一成「普通单击 = 单选」：
 * 树开启 multiple 后会按 arrAdd / arrDel 累计选中，普通单击必须回到单个节点，
 * 否则点第二张表会把上一张也留在高亮里。
 * 返回 null 表示调用方保留原选中集（带修饰键的单击 / Ctrl / Cmd 多选）。
 */
export const resolvePlainClickSelectedKeys = (
  keys: ReadonlyArray<unknown>,
  clickedKey: unknown,
  hasModifier: boolean,
): unknown[] | null => {
  if (hasModifier) return null;
  if (clickedKey === undefined || clickedKey === null) return null;
  const current = Array.isArray(keys) ? keys : [];
  const stillSelected = current.some((key) => String(key) === String(clickedKey));
  // 点击未选中行 → 只选它；点击已选中行 → 取消（保持原有的二次点击取消语义）。
  return stillSelected ? [clickedKey] : [];
};

/**
 * Keeps selectedNodesRef aligned with the normalized plain-click selection.
 * rc-tree's info.selectedNodes still carries the pre-normalization multi-select
 * array, so filtering it by the normalized keys prevents stale nodes from
 * leaking into paste targets, batch actions and titlebar context.
 */
export const resolvePlainClickSelectedNodes = <T extends MultiSelectableNode>(
  nodes: ReadonlyArray<T | null | undefined> | null | undefined,
  normalizedKeys: ReadonlyArray<unknown> | null,
): T[] => {
  const rawNodes = (nodes || []).filter(Boolean) as T[];
  if (!normalizedKeys) return rawNodes;
  const selectedKeys = new Set(normalizedKeys.map((key) => String(key)));
  return rawNodes.filter((node) => selectedKeys.has(String(node?.key)));
};
