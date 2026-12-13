import React, { memo } from 'react';
import {
  BaseEdge,
  Position,
  useStore,
  type EdgeProps,
  type Node,
} from 'reactflow';
import {
  computeDatabaseErEdgePath,
  type ErEdgeNodeRect,
} from './databaseErEdgePath';

export interface DatabaseErFlowEdgeData {
  parallelIndex?: number;
  parallelCount?: number;
  sourceEstimatedWidth?: number;
  sourceEstimatedHeight?: number;
  targetEstimatedWidth?: number;
  targetEstimatedHeight?: number;
}

const resolveNodeRect = (
  node: Node | undefined,
  estimatedWidth?: number,
  estimatedHeight?: number,
): ErEdgeNodeRect | null => {
  if (!node) {
    return null;
  }
  const pos = node.positionAbsolute ?? node.position;
  const width = (typeof node.width === 'number' && node.width > 0) ? node.width : (estimatedWidth ?? 0);
  const height = (typeof node.height === 'number' && node.height > 0) ? node.height : (estimatedHeight ?? 0);
  if (!pos || width <= 0 || height <= 0) {
    return null;
  }
  return {
    x: pos.x,
    y: pos.y,
    width,
    height,
  };
};

const DatabaseErDiagramEdge = memo(function DatabaseErDiagramEdge({
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition = Position.Right,
  targetPosition = Position.Left,
  style,
  markerEnd,
  markerStart,
  label,
  labelStyle,
  labelShowBg,
  labelBgStyle,
  labelBgPadding,
  labelBgBorderRadius,
  interactionWidth,
  data,
}: EdgeProps<DatabaseErFlowEdgeData>) {
  const sourceNode = useStore((state) => state.nodeInternals.get(source));
  const targetNode = useStore((state) => state.nodeInternals.get(target));

  const sourceRect = resolveNodeRect(
    sourceNode,
    data?.sourceEstimatedWidth,
    data?.sourceEstimatedHeight,
  );
  const targetRect = target === source
    ? sourceRect
    : resolveNodeRect(
      targetNode,
      data?.targetEstimatedWidth,
      data?.targetEstimatedHeight,
    );

  const routed = computeDatabaseErEdgePath({
    source,
    target,
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    sourceRect,
    targetRect,
    parallelIndex: data?.parallelIndex ?? 0,
    parallelCount: data?.parallelCount ?? 1,
  });

  return (
    <BaseEdge
      path={routed.path}
      labelX={routed.labelX}
      labelY={routed.labelY}
      label={label}
      labelStyle={labelStyle}
      labelShowBg={labelShowBg}
      labelBgStyle={labelBgStyle}
      labelBgPadding={labelBgPadding}
      labelBgBorderRadius={labelBgBorderRadius}
      style={style}
      markerEnd={markerEnd}
      markerStart={markerStart}
      interactionWidth={interactionWidth}
    />
  );
});

DatabaseErDiagramEdge.displayName = 'DatabaseErDiagramEdge';

// Keep edgeTypes reference stable across renders to avoid reactflow #002 warnings.
export const databaseErEdgeTypes = { dbErEdge: DatabaseErDiagramEdge };

export default DatabaseErDiagramEdge;
