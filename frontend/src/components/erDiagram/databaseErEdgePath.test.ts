import { describe, expect, it } from 'vitest';
import { Position } from 'reactflow';
import {
  buildRoundedOrthogonalPath,
  computeDatabaseErEdgePath,
  type ErEdgeNodeRect,
} from './databaseErEdgePath';

const isPointStrictlyInsideRect = (point: { x: number; y: number }, rect: ErEdgeNodeRect): boolean => (
  point.x > rect.x
  && point.x < rect.x + rect.width
  && point.y > rect.y
  && point.y < rect.y + rect.height
);

describe('databaseErEdgePath', () => {
  it('routes LR self-referencing edges as a clean top loop strictly outside the card and within its horizontal span', () => {
    const card: ErEdgeNodeRect = { x: 100, y: 120, width: 300, height: 340 };
    const result = computeDatabaseErEdgePath({
      source: 'db-er:iam_org_node',
      target: 'db-er:iam_org_node',
      sourceX: card.x + card.width,
      sourceY: card.y + card.height / 2,
      targetX: card.x,
      targetY: card.y + card.height / 2,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      sourceRect: card,
      targetRect: card,
    });

    expect(result.kind).toBe('self');
    expect(result.points).toHaveLength(4);
    result.points!.forEach((point) => {
      expect(isPointStrictlyInsideRect(point, card)).toBe(false);
      expect(point.y).toBeLessThanOrEqual(card.y);
      // 水平范围留在卡片自身宽度内，不伸入左右相邻卡片的空隙
      expect(point.x).toBeGreaterThan(card.x);
      expect(point.x).toBeLessThan(card.x + card.width);
    });
    expect(result.labelX).toBe(card.x + card.width / 2);
    expect(result.labelY).toBeLessThan(card.y);
    expect(result.path).toContain('Q ');
  });

  it('routes TB self-referencing edges as a right-side loop outside the card', () => {
    const card: ErEdgeNodeRect = { x: 80, y: 100, width: 300, height: 280 };
    const result = computeDatabaseErEdgePath({
      source: 'db-er:iam_permission',
      target: 'db-er:iam_permission',
      sourceX: card.x + card.width / 2,
      sourceY: card.y + card.height,
      targetX: card.x + card.width / 2,
      targetY: card.y,
      sourcePosition: Position.Bottom,
      targetPosition: Position.Top,
      sourceRect: card,
      targetRect: card,
    });

    expect(result.kind).toBe('self');
    expect(result.points).toHaveLength(4);
    result.points!.forEach((point) => {
      expect(isPointStrictlyInsideRect(point, card)).toBe(false);
      expect(point.x).toBeGreaterThanOrEqual(card.x + card.width);
    });
    expect(result.labelX).toBeGreaterThan(card.x + card.width);
  });

  it('offsets parallel self-loops so physical and inferred self-relations do not overlap', () => {
    const card: ErEdgeNodeRect = { x: 100, y: 140, width: 300, height: 260 };
    const first = computeDatabaseErEdgePath({
      source: 'db-er:category',
      target: 'db-er:category',
      sourceX: 400,
      sourceY: 270,
      targetX: 100,
      targetY: 270,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      sourceRect: card,
      parallelIndex: 0,
      parallelCount: 2,
    });
    const second = computeDatabaseErEdgePath({
      source: 'db-er:category',
      target: 'db-er:category',
      sourceX: 400,
      sourceY: 270,
      targetX: 100,
      targetY: 270,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      sourceRect: card,
      parallelIndex: 1,
      parallelCount: 2,
    });

    expect(second.labelY).toBeLessThan(first.labelY);
  });

  it('routes LR backward edges above both cards when nodes share the same horizontal band', () => {
    const leftCard: ErEdgeNodeRect = { x: 40, y: 120, width: 300, height: 320 };
    const rightCard: ErEdgeNodeRect = { x: 480, y: 120, width: 300, height: 320 };
    const result = computeDatabaseErEdgePath({
      source: 'db-er:orgs',
      target: 'db-er:users',
      sourceX: rightCard.x + rightCard.width,
      sourceY: rightCard.y + rightCard.height / 2,
      targetX: leftCard.x,
      targetY: leftCard.y + leftCard.height / 2,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      sourceRect: rightCard,
      targetRect: leftCard,
    });

    expect(result.kind).toBe('backward');
    expect(result.points).toHaveLength(6);
    result.points!.forEach((point) => {
      expect(isPointStrictlyInsideRect(point, leftCard)).toBe(false);
      expect(isPointStrictlyInsideRect(point, rightCard)).toBe(false);
    });
    // 中间水平回程段严格在两张卡片顶部之上，不穿卡片
    expect(result.points![2].y).toBeLessThan(leftCard.y);
    expect(result.points![3].y).toBe(result.points![2].y);
    expect(result.labelY).toBeLessThan(leftCard.y);
  });

  it('routes LR backward edges through the middle gap when cards are vertically separated', () => {
    const topLeftCard: ErEdgeNodeRect = { x: 40, y: 40, width: 300, height: 180 };
    const bottomRightCard: ErEdgeNodeRect = { x: 480, y: 340, width: 300, height: 180 };
    const result = computeDatabaseErEdgePath({
      source: 'db-er:orgs',
      target: 'db-er:users',
      sourceX: bottomRightCard.x + bottomRightCard.width,
      sourceY: bottomRightCard.y + bottomRightCard.height / 2,
      targetX: topLeftCard.x,
      targetY: topLeftCard.y + topLeftCard.height / 2,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      sourceRect: bottomRightCard,
      targetRect: topLeftCard,
    });

    expect(result.kind).toBe('backward');
    const corridorY = result.points![2].y;
    expect(corridorY).toBeGreaterThan(topLeftCard.y + topLeftCard.height);
    expect(corridorY).toBeLessThan(bottomRightCard.y);
  });

  it('routes TB backward edges outside the right envelope when nodes are stacked vertically', () => {
    const topCard: ErEdgeNodeRect = { x: 60, y: 40, width: 300, height: 220 };
    const bottomCard: ErEdgeNodeRect = { x: 60, y: 360, width: 300, height: 220 };
    const result = computeDatabaseErEdgePath({
      source: 'db-er:orgs',
      target: 'db-er:users',
      sourceX: bottomCard.x + bottomCard.width / 2,
      sourceY: bottomCard.y + bottomCard.height,
      targetX: topCard.x + topCard.width / 2,
      targetY: topCard.y,
      sourcePosition: Position.Bottom,
      targetPosition: Position.Top,
      sourceRect: bottomCard,
      targetRect: topCard,
    });

    expect(result.kind).toBe('backward');
    expect(result.points![2].x).toBeGreaterThan(topCard.x + topCard.width);
    expect(result.labelX).toBeGreaterThan(topCard.x + topCard.width);
  });

  it('keeps forward edges on standard smoothstep routing and separates parallel labels', () => {
    const single = computeDatabaseErEdgePath({
      source: 'db-er:orders',
      target: 'db-er:users',
      sourceX: 340,
      sourceY: 200,
      targetX: 480,
      targetY: 200,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
    });
    expect(single.kind).toBe('forward');
    expect(single.path.startsWith('M')).toBe(true);

    const first = computeDatabaseErEdgePath({
      source: 'db-er:orders',
      target: 'db-er:users',
      sourceX: 340,
      sourceY: 200,
      targetX: 480,
      targetY: 200,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      parallelIndex: 0,
      parallelCount: 2,
    });
    const second = computeDatabaseErEdgePath({
      source: 'db-er:orders',
      target: 'db-er:users',
      sourceX: 340,
      sourceY: 200,
      targetX: 480,
      targetY: 200,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      parallelIndex: 1,
      parallelCount: 2,
    });
    expect(first.labelY).not.toBe(second.labelY);
  });

  it('sanitizes collinear points when building rounded orthogonal paths', () => {
    const path = buildRoundedOrthogonalPath([
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 80 },
    ], 8);
    expect(path).toBe('M 0 0 L 92 0 Q 100 0 100 8 L 100 80');
  });
});
