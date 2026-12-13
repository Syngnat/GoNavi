import { getSmoothStepPath, Position } from 'reactflow';
import {
  DATABASE_ER_NODE_BASE_HEIGHT,
  DATABASE_ER_NODE_WIDTH,
} from './databaseErLayout';

export interface ErEdgePoint {
  x: number;
  y: number;
}

export interface ErEdgeNodeRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ComputeDatabaseErEdgePathInput {
  source: string;
  target: string;
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  sourcePosition: Position;
  targetPosition: Position;
  sourceRect?: ErEdgeNodeRect | null;
  targetRect?: ErEdgeNodeRect | null;
  parallelIndex?: number;
  parallelCount?: number;
}

export interface ComputedDatabaseErEdgePath {
  path: string;
  labelX: number;
  labelY: number;
  kind: 'forward' | 'self' | 'backward';
  points?: ErEdgePoint[];
}

const DEFAULT_CORNER_RADIUS = 8;
const SELF_LOOP_LR_LIFT = 34;
const SELF_LOOP_LR_STEP = 24;
const SELF_LOOP_TB_OUTSET = 38;
const SELF_LOOP_TB_STEP = 24;
const BACKWARD_CLEARANCE = 34;
const BACKWARD_PARALLEL_STEP = 22;
const BACKWARD_STUB_BASE = 24;
const BACKWARD_STUB_STEP = 10;
const CORRIDOR_MARGIN = 22;

const roundCoord = (value: number): number => Math.round(value * 10) / 10;

const sanitizeOrthogonalPoints = (rawPoints: ErEdgePoint[]): ErEdgePoint[] => {
  const deduped: ErEdgePoint[] = [];
  rawPoints.forEach((point) => {
    const prev = deduped[deduped.length - 1];
    if (!prev || Math.hypot(point.x - prev.x, point.y - prev.y) >= 0.5) {
      deduped.push({ x: roundCoord(point.x), y: roundCoord(point.y) });
    }
  });

  if (deduped.length <= 2) {
    return deduped;
  }

  const simplified: ErEdgePoint[] = [deduped[0]];
  for (let i = 1; i < deduped.length - 1; i += 1) {
    const prev = simplified[simplified.length - 1];
    const curr = deduped[i];
    const next = deduped[i + 1];
    const sameX = Math.abs(prev.x - curr.x) < 0.01 && Math.abs(curr.x - next.x) < 0.01;
    const sameY = Math.abs(prev.y - curr.y) < 0.01 && Math.abs(curr.y - next.y) < 0.01;
    if (!sameX && !sameY) {
      simplified.push(curr);
    }
  }
  simplified.push(deduped[deduped.length - 1]);
  return simplified;
};

// 将正交折线转为圆角 SVG 路径，保持与 ReactFlow smoothstep 一致的视觉风格。
export const buildRoundedOrthogonalPath = (
  rawPoints: ErEdgePoint[],
  borderRadius = DEFAULT_CORNER_RADIUS,
): string => {
  const points = sanitizeOrthogonalPoints(rawPoints);
  if (points.length === 0) {
    return '';
  }
  if (points.length === 1) {
    return `M ${points[0].x} ${points[0].y}`;
  }
  if (points.length === 2) {
    return `M ${points[0].x} ${points[0].y} L ${points[1].x} ${points[1].y}`;
  }

  const commands: string[] = [`M ${points[0].x} ${points[0].y}`];
  for (let i = 1; i < points.length - 1; i += 1) {
    const prev = points[i - 1];
    const curr = points[i];
    const next = points[i + 1];
    const d1 = Math.hypot(curr.x - prev.x, curr.y - prev.y);
    const d2 = Math.hypot(next.x - curr.x, next.y - curr.y);
    const radius = Math.min(borderRadius, d1 / 2, d2 / 2);
    if (radius < 0.5 || d1 < 0.5 || d2 < 0.5) {
      commands.push(`L ${curr.x} ${curr.y}`);
      continue;
    }
    const beforeX = roundCoord(curr.x + ((prev.x - curr.x) / d1) * radius);
    const beforeY = roundCoord(curr.y + ((prev.y - curr.y) / d1) * radius);
    const afterX = roundCoord(curr.x + ((next.x - curr.x) / d2) * radius);
    const afterY = roundCoord(curr.y + ((next.y - curr.y) / d2) * radius);
    commands.push(`L ${beforeX} ${beforeY} Q ${curr.x} ${curr.y} ${afterX} ${afterY}`);
  }
  const last = points[points.length - 1];
  commands.push(`L ${last.x} ${last.y}`);
  return commands.join(' ');
};

const estimateRectFromHandle = (
  x: number,
  y: number,
  position: Position,
  fallbackWidth = DATABASE_ER_NODE_WIDTH,
  fallbackHeight = DATABASE_ER_NODE_BASE_HEIGHT + 160,
): ErEdgeNodeRect => {
  switch (position) {
    case Position.Left:
      return { x, y: y - fallbackHeight / 2, width: fallbackWidth, height: fallbackHeight };
    case Position.Right:
      return { x: x - fallbackWidth, y: y - fallbackHeight / 2, width: fallbackWidth, height: fallbackHeight };
    case Position.Top:
      return { x: x - fallbackWidth / 2, y, width: fallbackWidth, height: fallbackHeight };
    case Position.Bottom:
      return { x: x - fallbackWidth / 2, y: y - fallbackHeight, width: fallbackWidth, height: fallbackHeight };
    default:
      return { x: x - fallbackWidth / 2, y: y - fallbackHeight / 2, width: fallbackWidth, height: fallbackHeight };
  }
};

const isHorizontalFlow = (sourcePosition: Position, targetPosition: Position): boolean => (
  sourcePosition === Position.Right
  || sourcePosition === Position.Left
  || targetPosition === Position.Left
  || targetPosition === Position.Right
);

// 计算自关联（self-loop）外部回路路径：
// LR 模式画在卡片正上方，避免穿过卡片主体或侵入左右相邻卡片空隙；
// TB 模式画在卡片右侧外部，避免与顶部/底部连接点重叠。
const computeSelfLoopPath = (input: ComputeDatabaseErEdgePathInput): ComputedDatabaseErEdgePath => {
  const {
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    sourceRect,
    parallelIndex = 0,
  } = input;

  const horizontal = isHorizontalFlow(sourcePosition, targetPosition);
  const rect: ErEdgeNodeRect = sourceRect && sourceRect.width > 0 && sourceRect.height > 0
    ? sourceRect
    : horizontal
      ? {
        x: Math.min(sourceX, targetX),
        y: sourceY - 120,
        width: Math.max(DATABASE_ER_NODE_WIDTH, Math.abs(sourceX - targetX)),
        height: 240,
      }
      : {
        x: sourceX - DATABASE_ER_NODE_WIDTH / 2,
        y: Math.min(sourceY, targetY),
        width: DATABASE_ER_NODE_WIDTH,
        height: Math.max(DATABASE_ER_NODE_BASE_HEIGHT, Math.abs(sourceY - targetY)),
      };

  if (horizontal) {
    const loopLift = SELF_LOOP_LR_LIFT + (parallelIndex * SELF_LOOP_LR_STEP);
    const spanHalf = Math.min(54, Math.max(28, rect.width * 0.18));
    const centerX = rect.x + (rect.width / 2);
    const startX = roundCoord(centerX + spanHalf);
    const endX = roundCoord(centerX - spanHalf);
    const anchorY = roundCoord(rect.y - 1);
    const topY = roundCoord(rect.y - loopLift);
    const points: ErEdgePoint[] = [
      { x: startX, y: anchorY },
      { x: startX, y: topY },
      { x: endX, y: topY },
      { x: endX, y: anchorY },
    ];
    return {
      path: buildRoundedOrthogonalPath(points),
      labelX: roundCoord(centerX),
      labelY: topY,
      kind: 'self',
      points,
    };
  }

  const loopOut = SELF_LOOP_TB_OUTSET + (parallelIndex * SELF_LOOP_TB_STEP);
  const anchorX = roundCoord(rect.x + rect.width + 1);
  const outerX = roundCoord(rect.x + rect.width + loopOut);
  const startOffset = Math.min(48, Math.max(24, rect.height * 0.25));
  const span = Math.min(64, Math.max(40, rect.height * 0.34));
  const startY = roundCoord(rect.y + startOffset);
  const endY = roundCoord(Math.min(rect.y + rect.height - 16, startY + span));
  const points: ErEdgePoint[] = [
    { x: anchorX, y: startY },
    { x: outerX, y: startY },
    { x: outerX, y: endY },
    { x: anchorX, y: endY },
  ];
  return {
    path: buildRoundedOrthogonalPath(points),
    labelX: outerX,
    labelY: roundCoord((startY + endY) / 2),
    kind: 'self',
    points,
  };
};

// 计算反向边（如双向引用 A <-> B 或环回边）的外绕路径，防止折返段直接穿过卡片内部。
const computeBackwardEdgePath = (input: ComputeDatabaseErEdgePathInput): ComputedDatabaseErEdgePath => {
  const {
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    sourceRect,
    targetRect,
    parallelIndex = 0,
  } = input;

  const horizontal = isHorizontalFlow(sourcePosition, targetPosition);
  const sRect = sourceRect && sourceRect.width > 0 && sourceRect.height > 0
    ? sourceRect
    : estimateRectFromHandle(sourceX, sourceY, sourcePosition);
  const tRect = targetRect && targetRect.width > 0 && targetRect.height > 0
    ? targetRect
    : estimateRectFromHandle(targetX, targetY, targetPosition);
  const stub = BACKWARD_STUB_BASE + (parallelIndex * BACKWARD_STUB_STEP);

  if (horizontal) {
    const upper = sRect.y <= tRect.y ? sRect : tRect;
    const lower = sRect.y <= tRect.y ? tRect : sRect;
    const gapTop = upper.y + upper.height;
    const gapBottom = lower.y;
    const hasSafeCorridor = gapBottom - gapTop >= CORRIDOR_MARGIN * 2;

    const baseRouteY = hasSafeCorridor
      ? (gapTop + gapBottom) / 2 + (parallelIndex * BACKWARD_PARALLEL_STEP * (parallelIndex % 2 === 0 ? 1 : -1))
      : Math.min(sRect.y, tRect.y) - BACKWARD_CLEARANCE - (parallelIndex * BACKWARD_PARALLEL_STEP);
    const routeY = roundCoord(baseRouteY);

    const exitX = roundCoord(sourceX + stub);
    const entryX = roundCoord(targetX - stub);
    const points: ErEdgePoint[] = [
      { x: sourceX, y: sourceY },
      { x: exitX, y: sourceY },
      { x: exitX, y: routeY },
      { x: entryX, y: routeY },
      { x: entryX, y: targetY },
      { x: targetX, y: targetY },
    ];
    return {
      path: buildRoundedOrthogonalPath(points),
      labelX: roundCoord((exitX + entryX) / 2),
      labelY: routeY,
      kind: 'backward',
      points,
    };
  }

  const left = sRect.x <= tRect.x ? sRect : tRect;
  const right = sRect.x <= tRect.x ? tRect : sRect;
  const gapLeft = left.x + left.width;
  const gapRight = right.x;
  const hasSafeCorridor = gapRight - gapLeft >= CORRIDOR_MARGIN * 2;

  const baseRouteX = hasSafeCorridor
    ? (gapLeft + gapRight) / 2 + (parallelIndex * BACKWARD_PARALLEL_STEP * (parallelIndex % 2 === 0 ? 1 : -1))
    : Math.max(sRect.x + sRect.width, tRect.x + tRect.width) + BACKWARD_CLEARANCE + (parallelIndex * BACKWARD_PARALLEL_STEP);
  const routeX = roundCoord(baseRouteX);

  const exitY = roundCoord(sourceY + stub);
  const entryY = roundCoord(targetY - stub);
  const points: ErEdgePoint[] = [
    { x: sourceX, y: sourceY },
    { x: sourceX, y: exitY },
    { x: routeX, y: exitY },
    { x: routeX, y: entryY },
    { x: targetX, y: entryY },
    { x: targetX, y: targetY },
  ];
  return {
    path: buildRoundedOrthogonalPath(points),
    labelX: routeX,
    labelY: roundCoord((exitY + entryY) / 2),
    kind: 'backward',
    points,
  };
};

// 统一计算 ER 图边路径：
// 1. 自关联边使用外部闭合回路；
// 2. 反向边绕开节点卡片包络；
// 3. 常规前向边沿用 ReactFlow smoothstep 路径。
export const computeDatabaseErEdgePath = (
  input: ComputeDatabaseErEdgePathInput,
): ComputedDatabaseErEdgePath => {
  const {
    source,
    target,
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    parallelIndex = 0,
    parallelCount = 1,
  } = input;

  if (source === target) {
    return computeSelfLoopPath(input);
  }

  const isBackwardLR = sourcePosition === Position.Right
    && targetPosition === Position.Left
    && sourceX >= targetX - 16;
  const isBackwardTB = sourcePosition === Position.Bottom
    && targetPosition === Position.Top
    && sourceY >= targetY - 16;

  if (isBackwardLR || isBackwardTB) {
    return computeBackwardEdgePath(input);
  }

  const [path, rawLabelX, rawLabelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    borderRadius: DEFAULT_CORNER_RADIUS,
  });

  if (parallelCount > 1) {
    const laneOffset = (parallelIndex - ((parallelCount - 1) / 2)) * 22;
    const horizontal = isHorizontalFlow(sourcePosition, targetPosition);
    return {
      path,
      labelX: roundCoord(horizontal ? rawLabelX : rawLabelX + laneOffset),
      labelY: roundCoord(horizontal ? rawLabelY + laneOffset : rawLabelY),
      kind: 'forward',
    };
  }

  return {
    path,
    labelX: roundCoord(rawLabelX),
    labelY: roundCoord(rawLabelY),
    kind: 'forward',
  };
};
