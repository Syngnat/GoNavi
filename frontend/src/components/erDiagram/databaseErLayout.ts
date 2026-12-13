import dagre from 'dagre';
import type { DatabaseErEdge, DatabaseErNode } from './databaseErDiagramModel';

export type DatabaseErLayoutDirection = 'LR' | 'TB';

export const DATABASE_ER_NODE_WIDTH = 300;
export const DATABASE_ER_NODE_BASE_HEIGHT = 94;
export const DATABASE_ER_NODE_ROW_HEIGHT = 27;
export const DATABASE_ER_NODE_FOOTER_HEIGHT = 34;
export const DATABASE_ER_NODE_EXPANDED_MAX_VISIBLE_ROWS = 16;

export interface PositionedDatabaseErNode {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DatabaseErLayoutResult {
  positions: Map<string, PositionedDatabaseErNode>;
  bounds: { width: number; height: number };
}

export const getDatabaseErVisibleColumns = (node: DatabaseErNode, expanded: boolean) => (
  expanded ? node.columns : node.columns.slice(0, node.previewColumnCount)
);

export const getDatabaseErVisibleRowCount = (node: DatabaseErNode, expanded: boolean): number => Math.min(
  getDatabaseErVisibleColumns(node, expanded).length,
  expanded ? DATABASE_ER_NODE_EXPANDED_MAX_VISIBLE_ROWS : node.previewColumnCount,
);

export const getDatabaseErColumnViewportHeight = (node: DatabaseErNode, expanded: boolean): number => (
  getDatabaseErVisibleRowCount(node, expanded) * DATABASE_ER_NODE_ROW_HEIGHT
);

export const estimateDatabaseErNodeHeight = (node: DatabaseErNode, expanded: boolean): number => (
  DATABASE_ER_NODE_BASE_HEIGHT
  + (node.comment ? 20 : 0)
  + getDatabaseErColumnViewportHeight(node, expanded)
  + (node.hiddenColumnCount > 0 ? DATABASE_ER_NODE_FOOTER_HEIGHT : 0)
);

const partitionConnectedComponents = (
  nodes: DatabaseErNode[],
  edges: DatabaseErEdge[],
): { connectedComponents: DatabaseErNode[][]; isolatedNodes: DatabaseErNode[] } => {
  const nodeById = new Map<string, DatabaseErNode>();
  const adjacency = new Map<string, Set<string>>();

  nodes.forEach((node) => {
    nodeById.set(node.id, node);
    adjacency.set(node.id, new Set<string>());
  });

  edges.forEach((edge) => {
    if (!nodeById.has(edge.source) || !nodeById.has(edge.target)) {
      return;
    }
    adjacency.get(edge.source)?.add(edge.target);
    adjacency.get(edge.target)?.add(edge.source);
  });

  const visited = new Set<string>();
  const connectedComponents: DatabaseErNode[][] = [];
  const isolatedNodes: DatabaseErNode[] = [];

  nodes.forEach((node) => {
    if (visited.has(node.id)) {
      return;
    }
    const neighbors = adjacency.get(node.id);
    const hasSelfEdge = edges.some((edge) => edge.source === node.id && edge.target === node.id);
    if ((!neighbors || neighbors.size === 0) && !hasSelfEdge) {
      visited.add(node.id);
      isolatedNodes.push(node);
      return;
    }

    const queue = [node.id];
    const component: DatabaseErNode[] = [];
    visited.add(node.id);
    while (queue.length > 0) {
      const currentId = queue.shift()!;
      const currentNode = nodeById.get(currentId);
      if (currentNode) {
        component.push(currentNode);
      }
      adjacency.get(currentId)?.forEach((nextId) => {
        if (!visited.has(nextId)) {
          visited.add(nextId);
          queue.push(nextId);
        }
      });
    }
    component.sort((left, right) => left.tableName.localeCompare(right.tableName));
    connectedComponents.push(component);
  });

  connectedComponents.sort((left, right) => {
    if (right.length !== left.length) {
      return right.length - left.length;
    }
    return (left[0]?.tableName || '').localeCompare(right[0]?.tableName || '');
  });
  isolatedNodes.sort((left, right) => left.tableName.localeCompare(right.tableName));

  return { connectedComponents, isolatedNodes };
};

const layoutSingleComponent = (
  componentNodes: DatabaseErNode[],
  componentEdges: DatabaseErEdge[],
  direction: DatabaseErLayoutDirection,
  expandedNodeIds: ReadonlySet<string>,
): { nodes: PositionedDatabaseErNode[]; width: number; height: number } => {
  const hasSelfEdge = componentEdges.some((edge) => edge.source === edge.target);
  const directedPairs = new Set(
    componentEdges
      .filter((edge) => edge.source !== edge.target)
      .map((edge) => `${edge.source}|${edge.target}`),
  );
  const hasMutualPair = componentEdges.some(
    (edge) => edge.source !== edge.target && directedPairs.has(`${edge.target}|${edge.source}`),
  );
  const needsLoopHeadroom = hasSelfEdge || hasMutualPair;

  const dagreGraph = new dagre.graphlib.Graph();
  dagreGraph.setGraph({
    rankdir: direction,
    nodesep: direction === 'LR'
      ? (needsLoopHeadroom ? 78 : 52)
      : (needsLoopHeadroom ? 132 : 56),
    ranksep: direction === 'LR' ? 136 : 88,
    marginx: 0,
    marginy: 0,
  });
  dagreGraph.setDefaultEdgeLabel(() => ({}));

  const heightById = new Map<string, number>();
  componentNodes.forEach((node) => {
    const height = estimateDatabaseErNodeHeight(node, expandedNodeIds.has(node.id));
    heightById.set(node.id, height);
    dagreGraph.setNode(node.id, {
      width: DATABASE_ER_NODE_WIDTH,
      height,
    });
  });

  componentEdges.forEach((edge) => {
    if (edge.source !== edge.target) {
      dagreGraph.setEdge(edge.source, edge.target);
    }
  });

  dagre.layout(dagreGraph);

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = 0;
  let maxY = 0;

  const rawPositioned = componentNodes.map((node) => {
    const height = heightById.get(node.id) || DATABASE_ER_NODE_BASE_HEIGHT;
    const pos = dagreGraph.node(node.id);
    const x = (pos?.x ?? DATABASE_ER_NODE_WIDTH / 2) - (DATABASE_ER_NODE_WIDTH / 2);
    const y = (pos?.y ?? height / 2) - (height / 2);
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + DATABASE_ER_NODE_WIDTH);
    maxY = Math.max(maxY, y + height);
    return { id: node.id, x, y, width: DATABASE_ER_NODE_WIDTH, height };
  });

  const extraTop = direction === 'LR' && needsLoopHeadroom ? 44 : 0;
  const extraRight = direction === 'TB' && needsLoopHeadroom ? 104 : 0;
  const offsetX = Number.isFinite(minX) ? -minX : 0;
  const offsetY = (Number.isFinite(minY) ? -minY : 0) + extraTop;
  const normalized = rawPositioned.map((item) => ({
    ...item,
    x: Math.round(item.x + offsetX),
    y: Math.round(item.y + offsetY),
  }));

  return {
    nodes: normalized,
    width: Math.max(DATABASE_ER_NODE_WIDTH, Math.round(maxX + offsetX + extraRight)),
    height: Math.max(DATABASE_ER_NODE_BASE_HEIGHT, Math.round(maxY + offsetY)),
  };
};

// 按连通分量分别用 dagre 排版并流式折行，孤立表以紧凑网格排在下方，
// 避免几十张无外键表拉出超长单行导致画布难以阅读。
export const computeDatabaseErLayout = (
  nodes: DatabaseErNode[],
  edges: DatabaseErEdge[],
  direction: DatabaseErLayoutDirection,
  expandedNodeIds: ReadonlySet<string>,
): DatabaseErLayoutResult => {
  const positions = new Map<string, PositionedDatabaseErNode>();
  if (nodes.length === 0) {
    return { positions, bounds: { width: 0, height: 0 } };
  }

  const { connectedComponents, isolatedNodes } = partitionConnectedComponents(nodes, edges);
  const COMPONENT_GAP_X = 96;
  const COMPONENT_GAP_Y = 84;
  const GRID_GAP_X = 48;
  const GRID_GAP_Y = 44;
  const CANVAS_PADDING = 32;

  const componentLayouts = connectedComponents.map((component) => {
    const idSet = new Set(component.map((node) => node.id));
    const componentEdges = edges.filter((edge) => idSet.has(edge.source) && idSet.has(edge.target));
    return layoutSingleComponent(component, componentEdges, direction, expandedNodeIds);
  });

  // 按分量总面积估算每行目标宽度，使整体画布接近 16:10 宽屏比例。
  const totalArea = componentLayouts.reduce((sum, item) => sum + (item.width * item.height), 0);
  const maxSingleWidth = componentLayouts.reduce((max, item) => Math.max(max, item.width), DATABASE_ER_NODE_WIDTH);
  const targetRowWidth = Math.max(maxSingleWidth, Math.min(3200, Math.round(Math.sqrt(totalArea * 1.6))));

  let cursorX = CANVAS_PADDING;
  let cursorY = CANVAS_PADDING;
  let currentRowHeight = 0;
  let maxCanvasWidth = CANVAS_PADDING;
  let maxCanvasHeight = CANVAS_PADDING;

  componentLayouts.forEach((comp) => {
    if (cursorX > CANVAS_PADDING && cursorX + comp.width > targetRowWidth + CANVAS_PADDING) {
      cursorX = CANVAS_PADDING;
      cursorY += currentRowHeight + COMPONENT_GAP_Y;
      currentRowHeight = 0;
    }
    comp.nodes.forEach((node) => {
      const placed = {
        ...node,
        x: Math.round(cursorX + node.x),
        y: Math.round(cursorY + node.y),
      };
      positions.set(placed.id, placed);
      maxCanvasWidth = Math.max(maxCanvasWidth, placed.x + placed.width + CANVAS_PADDING);
      maxCanvasHeight = Math.max(maxCanvasHeight, placed.y + placed.height + CANVAS_PADDING);
    });
    maxCanvasWidth = Math.max(maxCanvasWidth, Math.round(cursorX + comp.width + CANVAS_PADDING));
    maxCanvasHeight = Math.max(maxCanvasHeight, Math.round(cursorY + comp.height + CANVAS_PADDING));
    cursorX += comp.width + COMPONENT_GAP_X;
    currentRowHeight = Math.max(currentRowHeight, comp.height);
  });

  if (isolatedNodes.length > 0) {
    const startY = componentLayouts.length > 0
      ? cursorY + currentRowHeight + COMPONENT_GAP_Y
      : CANVAS_PADDING;
    const columnsCount = Math.max(
      1,
      Math.min(6, Math.ceil(Math.sqrt(isolatedNodes.length * 1.4))),
    );
    let gridY = startY;
    for (let rowStart = 0; rowStart < isolatedNodes.length; rowStart += columnsCount) {
      const rowNodes = isolatedNodes.slice(rowStart, rowStart + columnsCount);
      let rowHeight = 0;
      rowNodes.forEach((node, colIndex) => {
        const height = estimateDatabaseErNodeHeight(node, expandedNodeIds.has(node.id));
        const x = CANVAS_PADDING + (colIndex * (DATABASE_ER_NODE_WIDTH + GRID_GAP_X));
        const y = gridY;
        positions.set(node.id, {
          id: node.id,
          x,
          y,
          width: DATABASE_ER_NODE_WIDTH,
          height,
        });
        rowHeight = Math.max(rowHeight, height);
        maxCanvasWidth = Math.max(maxCanvasWidth, x + DATABASE_ER_NODE_WIDTH + CANVAS_PADDING);
        maxCanvasHeight = Math.max(maxCanvasHeight, y + height + CANVAS_PADDING);
      });
      gridY += rowHeight + GRID_GAP_Y;
    }
  }

  return {
    positions,
    bounds: {
      width: Math.round(maxCanvasWidth),
      height: Math.round(maxCanvasHeight),
    },
  };
};
