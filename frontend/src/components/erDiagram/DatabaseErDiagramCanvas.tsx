import React, {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Button, Tooltip } from 'antd';
import {
  ApartmentOutlined,
  ArrowRightOutlined,
  EditOutlined,
  LinkOutlined,
} from '@ant-design/icons';
import ReactFlow, {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Edge,
  type Node,
  type NodeMouseHandler,
} from 'reactflow';
import 'reactflow/dist/style.css';
import { t } from '../../i18n';
import type {
  DatabaseErEdge,
  DatabaseErFieldDisplayMode,
  DatabaseErGraphResult,
  DatabaseErNode,
} from './databaseErDiagramModel';
import {
  computeDatabaseErLayout,
  DATABASE_ER_NODE_EXPANDED_MAX_VISIBLE_ROWS,
  DATABASE_ER_NODE_WIDTH,
  estimateDatabaseErNodeHeight,
  getDatabaseErColumnViewportHeight,
  getDatabaseErVisibleColumns,
  type DatabaseErLayoutDirection,
} from './databaseErLayout';
import {
  databaseErEdgeTypes,
  type DatabaseErFlowEdgeData,
} from './DatabaseErDiagramEdge';
import type { SvgExportNodeInput } from './erDiagramExporters';

export interface DatabaseErCanvasHandle {
  focusNode: (nodeId: string) => void;
  getExportNodes: () => SvgExportNodeInput[];
}

export interface DatabaseErDiagramCanvasProps {
  graph: DatabaseErGraphResult;
  direction: DatabaseErLayoutDirection;
  fieldDisplayMode: DatabaseErFieldDisplayMode;
  layoutNonce: number;
  expandedNodeIds: Set<string>;
  showMiniMap: boolean;
  includeInferredRelations: boolean;
  onToggleNodeExpanded: (nodeId: string) => void;
  onOpenTable: (tableName: string) => void;
  onDesignTable: (tableName: string) => void;
}

type DatabaseErNodeViewData = {
  node: DatabaseErNode;
  direction: DatabaseErLayoutDirection;
  selected: boolean;
  dimmed: boolean;
  expanded: boolean;
  onToggleExpanded: (nodeId: string) => void;
  onOpenTable: (tableName: string) => void;
  onDesignTable: (tableName: string) => void;
};

const EDGE_COLOR = {
  physical: '#1971c2',
  inferred: '#d97706',
  self: '#7c3aed',
};

const DatabaseErTableNode = memo(function DatabaseErTableNode({ data }: { data: DatabaseErNodeViewData }) {
  const {
    node,
    direction,
    selected,
    dimmed,
    expanded,
    onToggleExpanded,
    onOpenTable,
    onDesignTable,
  } = data;

  const visibleColumns = getDatabaseErVisibleColumns(node, expanded);
  const columnsScrollable = expanded && visibleColumns.length > DATABASE_ER_NODE_EXPANDED_MAX_VISIBLE_ROWS;
  const footerLabel = expanded
    ? t('data_grid.metadata_view.er_collapse_fields')
    : t('data_grid.metadata_view.er_expand_hidden_columns', { count: node.hiddenColumnCount });
  const targetPos = direction === 'TB' ? Position.Top : Position.Left;
  const sourcePos = direction === 'TB' ? Position.Bottom : Position.Right;

  return (
    <div
      className={`gn-db-er-node-card${selected ? ' is-selected' : ''}${dimmed ? ' is-dimmed' : ''}${node.isIsolated ? ' is-isolated' : ''}`}
      data-db-er-node={node.tableName}
    >
      <Handle type="target" position={targetPos} className="gn-db-er-handle" />
      <Handle type="source" position={sourcePos} className="gn-db-er-handle" />

      <div className="gn-db-er-node-header">
        <div className="gn-db-er-node-title-wrap">
          <div className="gn-db-er-node-title">
            {node.schemaName && <span className="gn-db-er-node-schema">{node.schemaName}</span>}
            <strong title={node.tableName}>{node.shortName}</strong>
          </div>
          {node.comment && (
            <div className="gn-db-er-node-comment" title={node.comment}>
              {node.comment}
            </div>
          )}
        </div>
        <div className="gn-db-er-node-header-actions nodrag nopan">
          <Tooltip title={t('er_diagram.node.design_table')}>
            <Button
              size="small"
              type="text"
              icon={<EditOutlined />}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                onDesignTable(node.tableName);
              }}
            />
          </Tooltip>
          <Tooltip title={t('data_grid.metadata_view.er_open_table')}>
            <Button
              size="small"
              type="text"
              icon={<ArrowRightOutlined />}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                onOpenTable(node.tableName);
              }}
            />
          </Tooltip>
        </div>
      </div>

      <div className="gn-db-er-node-stats">
        <Tooltip title={t('data_grid.metadata_view.er_referenced_by_badge')}>
          <span>
            <ApartmentOutlined />
            {node.incomingCount}
          </span>
        </Tooltip>
        <Tooltip title={t('data_grid.metadata_view.er_reference_badge')}>
          <span>
            <LinkOutlined />
            {node.outgoingCount}
          </span>
        </Tooltip>
        {node.externalRelationCount > 0 && (
          <Tooltip title={t('er_diagram.node.external_relations_hint', { count: node.externalRelationCount })}>
            <span className="is-external">+{node.externalRelationCount}</span>
          </Tooltip>
        )}
      </div>

      <div
        className={`gn-db-er-node-columns nodrag nopan${columnsScrollable ? ' is-scrollable nowheel' : ''}`}
        style={{ '--er-node-columns-max-height': `${getDatabaseErColumnViewportHeight(node, expanded)}px` } as React.CSSProperties}
      >
        {visibleColumns.map((column) => (
          <div
            key={column.name}
            className={`gn-db-er-node-column${column.isRelationField ? ' is-relation' : ''}`}
          >
            <div className="gn-db-er-node-column-name">
              {column.isPrimary && <em className="is-pk">PK</em>}
              {!column.isPrimary && column.isForeign && <em className="is-fk">FK</em>}
              {!column.isPrimary && !column.isForeign && column.isInferredForeign && (
                <em className="is-inferred-fk" title={t('er_diagram.legend.inferred_relation')}>FK?</em>
              )}
              <code title={column.comment || column.name}>{column.name}</code>
            </div>
            <span className="gn-db-er-node-column-type">{column.type || '-'}</span>
          </div>
        ))}
      </div>

      {node.hiddenColumnCount > 0 && (
        <div className="gn-db-er-node-footer">
          <button
            type="button"
            className="gn-db-er-node-footer-toggle nodrag nopan"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onToggleExpanded(node.id);
            }}
          >
            {footerLabel}
          </button>
        </div>
      )}
    </div>
  );
});

// Keep nodeTypes reference stable across renders to avoid reactflow #002 remounts.
const databaseErNodeTypes = { dbErTable: DatabaseErTableNode };

const buildFlowEdge = (
  edge: DatabaseErEdge,
  highlighted: boolean,
  dimmed: boolean,
  data: DatabaseErFlowEdgeData,
): Edge<DatabaseErFlowEdgeData> => {
  const color = edge.direction === 'self'
    ? EDGE_COLOR.self
    : edge.relationSource === 'inferred'
      ? EDGE_COLOR.inferred
      : EDGE_COLOR.physical;
  const isInferred = edge.relationSource === 'inferred';
  return {
    id: edge.id,
    source: edge.source,
    target: edge.target,
    label: edge.label,
    type: 'dbErEdge',
    data,
    animated: edge.direction === 'self' || (highlighted && isInferred),
    markerEnd: {
      type: MarkerType.ArrowClosed,
      width: 16,
      height: 16,
      color,
    },
    style: {
      stroke: color,
      strokeWidth: highlighted ? 2.4 : 1.6,
      strokeDasharray: isInferred ? '6 4' : undefined,
      opacity: dimmed ? 0.18 : 1,
    },
    labelStyle: {
      fill: 'var(--gn-fg-3)',
      fontSize: 11,
      fontWeight: 600,
      opacity: dimmed ? 0.2 : 1,
    },
    labelBgPadding: [6, 3],
    labelBgBorderRadius: 4,
    labelBgStyle: {
      fill: 'var(--gn-bg-panel-2)',
      stroke: 'var(--gn-br-1)',
      opacity: dimmed ? 0.25 : 0.96,
    },
  };
};

const DatabaseErDiagramCanvasInner = forwardRef<DatabaseErCanvasHandle, DatabaseErDiagramCanvasProps>(({
  graph,
  direction,
  fieldDisplayMode,
  layoutNonce,
  expandedNodeIds,
  showMiniMap,
  includeInferredRelations,
  onToggleNodeExpanded,
  onOpenTable,
  onDesignTable,
}, ref) => {
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const { fitView, setCenter } = useReactFlow();

  const layoutKey = useMemo(
    () => [
      direction,
      fieldDisplayMode,
      layoutNonce,
      graph.nodes.map((node) => node.id).join(','),
      graph.edges.map((edge) => edge.id).join(','),
    ].join('|'),
    [direction, fieldDisplayMode, graph.edges, graph.nodes, layoutNonce],
  );

  const computedLayout = useMemo(
    () => computeDatabaseErLayout(graph.nodes, graph.edges, direction, expandedNodeIds),
    // Layout recalculates on graph topology / direction / explicit auto-layout, not on single-node expand.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [layoutKey],
  );

  const neighborNodeIds = useMemo(() => {
    if (!selectedNodeId) {
      return null;
    }
    const set = new Set<string>([selectedNodeId]);
    graph.edges.forEach((edge) => {
      if (edge.source === selectedNodeId) {
        set.add(edge.target);
      }
      if (edge.target === selectedNodeId) {
        set.add(edge.source);
      }
    });
    return set;
  }, [graph.edges, selectedNodeId]);

  const [nodes, setNodes, onNodesChange] = useNodesState<DatabaseErNodeViewData>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const prevLayoutKeyRef = useRef('');
  const nodesRef = useRef<Node<DatabaseErNodeViewData>[]>([]);
  nodesRef.current = nodes;

  useEffect(() => {
    if (selectedNodeId && !graph.nodes.some((node) => node.id === selectedNodeId)) {
      setSelectedNodeId(null);
    }
  }, [graph.nodes, selectedNodeId]);

  useEffect(() => {
    const isFreshLayout = prevLayoutKeyRef.current !== layoutKey;
    prevLayoutKeyRef.current = layoutKey;

    setNodes((currentNodes) => {
      const existingPositionById = new Map(currentNodes.map((item) => [item.id, item.position]));
      return graph.nodes.map((node) => {
        const expanded = expandedNodeIds.has(node.id);
        const selected = node.id === selectedNodeId;
        const dimmed = Boolean(neighborNodeIds && !neighborNodeIds.has(node.id));
        const placed = computedLayout.positions.get(node.id);
        const position = !isFreshLayout && existingPositionById.has(node.id)
          ? existingPositionById.get(node.id)!
          : { x: placed?.x ?? 32, y: placed?.y ?? 32 };
        return {
          id: node.id,
          type: 'dbErTable',
          position,
          selected,
          draggable: true,
          sourcePosition: direction === 'TB' ? Position.Bottom : Position.Right,
          targetPosition: direction === 'TB' ? Position.Top : Position.Left,
          data: {
            node,
            direction,
            selected,
            dimmed,
            expanded,
            onToggleExpanded: onToggleNodeExpanded,
            onOpenTable,
            onDesignTable,
          },
        };
      });
    });
  }, [
    computedLayout,
    direction,
    expandedNodeIds,
    graph.nodes,
    layoutKey,
    neighborNodeIds,
    onDesignTable,
    onOpenTable,
    onToggleNodeExpanded,
    selectedNodeId,
    setNodes,
  ]);

  useEffect(() => {
    const nodeHeightById = new Map<string, number>();
    graph.nodes.forEach((node) => {
      nodeHeightById.set(node.id, estimateDatabaseErNodeHeight(node, expandedNodeIds.has(node.id)));
    });
    const pairCounts = new Map<string, number>();
    graph.edges.forEach((edge) => {
      const pairKey = `${edge.source}|${edge.target}`;
      pairCounts.set(pairKey, (pairCounts.get(pairKey) || 0) + 1);
    });
    const pairSeen = new Map<string, number>();

    setEdges(graph.edges.map((edge) => {
      const pairKey = `${edge.source}|${edge.target}`;
      const parallelIndex = pairSeen.get(pairKey) || 0;
      pairSeen.set(pairKey, parallelIndex + 1);
      const highlighted = Boolean(
        selectedNodeId && (edge.source === selectedNodeId || edge.target === selectedNodeId),
      );
      const dimmed = Boolean(selectedNodeId && !highlighted);
      return buildFlowEdge(edge, highlighted, dimmed, {
        parallelIndex,
        parallelCount: pairCounts.get(pairKey) || 1,
        sourceEstimatedWidth: DATABASE_ER_NODE_WIDTH,
        sourceEstimatedHeight: nodeHeightById.get(edge.source),
        targetEstimatedWidth: DATABASE_ER_NODE_WIDTH,
        targetEstimatedHeight: nodeHeightById.get(edge.target),
      });
    }));
  }, [expandedNodeIds, graph.edges, graph.nodes, selectedNodeId, setEdges]);

  useEffect(() => {
    if (graph.nodes.length === 0) {
      return;
    }
    const timer = globalThis.setTimeout(() => {
      void fitView({ padding: 0.14, duration: 220 });
    }, 0);
    return () => {
      globalThis.clearTimeout(timer);
    };
  }, [fitView, layoutKey, graph.nodes.length]);

  useImperativeHandle(ref, () => ({
    focusNode: (nodeId: string) => {
      setSelectedNodeId(nodeId);
      const target = nodesRef.current.find((item) => item.id === nodeId);
      if (!target) {
        return;
      }
      const height = estimateDatabaseErNodeHeight(target.data.node, target.data.expanded);
      void setCenter(
        target.position.x + (DATABASE_ER_NODE_WIDTH / 2),
        target.position.y + (height / 2),
        { zoom: 0.95, duration: 280 },
      );
    },
    getExportNodes: () => nodesRef.current.map((item) => ({
      node: item.data.node,
      x: item.position.x,
      y: item.position.y,
      width: DATABASE_ER_NODE_WIDTH,
      height: estimateDatabaseErNodeHeight(item.data.node, item.data.expanded),
      expanded: item.data.expanded,
    })),
  }), [setCenter]);

  const handleNodeClick: NodeMouseHandler = useCallback((_event, node) => {
    setSelectedNodeId((current) => (current === node.id ? null : node.id));
  }, []);

  const handleNodeDoubleClick: NodeMouseHandler = useCallback((_event, node) => {
    const viewData = node.data as DatabaseErNodeViewData | undefined;
    if (viewData?.node?.tableName) {
      onOpenTable(viewData.node.tableName);
    }
  }, [onOpenTable]);

  return (
    <div className="gn-db-er-canvas-inner">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={databaseErNodeTypes}
        edgeTypes={databaseErEdgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeClick={handleNodeClick}
        onNodeDoubleClick={handleNodeDoubleClick}
        onPaneClick={() => setSelectedNodeId(null)}
        minZoom={0.12}
        maxZoom={2}
        fitView
        fitViewOptions={{ padding: 0.14 }}
        proOptions={{ hideAttribution: true }}
      >
        <Background variant={BackgroundVariant.Dots} gap={18} size={1.2} />
        <Controls showInteractive={false} />
        {showMiniMap && (
          <MiniMap
            pannable
            zoomable
            nodeStrokeWidth={2}
            className="gn-db-er-minimap"
          />
        )}
      </ReactFlow>

      <div className="gn-db-er-legend" data-db-er-legend="true">
        <span className="gn-db-er-legend-item">
          <i className="is-physical" />
          {t('er_diagram.legend.physical_fk')}
        </span>
        {includeInferredRelations && (
          <span className="gn-db-er-legend-item">
            <i className="is-inferred" />
            {t('er_diagram.legend.inferred_relation')}
          </span>
        )}
        <span className="gn-db-er-legend-item">
          <i className="is-self" />
          {t('er_diagram.legend.self_relation')}
        </span>
      </div>
    </div>
  );
});

DatabaseErDiagramCanvasInner.displayName = 'DatabaseErDiagramCanvasInner';

const DatabaseErDiagramCanvas = forwardRef<DatabaseErCanvasHandle, DatabaseErDiagramCanvasProps>((props, ref) => (
  <ReactFlowProvider>
    <DatabaseErDiagramCanvasInner {...props} ref={ref} />
  </ReactFlowProvider>
));

DatabaseErDiagramCanvas.displayName = 'DatabaseErDiagramCanvas';

export default DatabaseErDiagramCanvas;
