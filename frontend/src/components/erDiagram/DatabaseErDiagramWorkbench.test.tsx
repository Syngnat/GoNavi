// @vitest-environment jsdom
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('antd', () => ({
  Alert: ({ message, action }: any) => <div data-mock-alert="true">{message}{action}</div>,
  Button: ({ children, onClick, ...rest }: any) => <button type="button" onClick={onClick} {...rest}>{children}</button>,
  Checkbox: ({ checked, onChange, ...rest }: any) => (
    <input type="checkbox" checked={Boolean(checked)} onChange={onChange} {...rest} />
  ),
  Dropdown: ({ children }: any) => <>{children}</>,
  Empty: ({ description, children }: any) => <div data-mock-empty="true">{description}{children}</div>,
  Input: ({ value, onChange, ...rest }: any) => <input value={value || ''} onChange={onChange} {...rest} />,
  Segmented: ({ value, onChange, options = [] }: any) => (
    <div data-mock-segmented={value}>
      {options.map((opt: any) => (
        <button key={opt.value} type="button" onClick={() => onChange?.(opt.value)}>{opt.label}</button>
      ))}
    </div>
  ),
  Select: ({ value, onChange }: any) => <select value={value || ''} onChange={(e) => onChange?.(e.target.value)} />,
  Spin: ({ children }: any) => <>{children}</>,
  Switch: ({ checked, onChange, ...rest }: any) => (
    <input type="checkbox" checked={Boolean(checked)} onChange={(e) => onChange?.(e.target.checked)} {...rest} />
  ),
  Tooltip: ({ children }: any) => <>{children}</>,
  message: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

const mocks = vi.hoisted(() => ({
  dbGetDatabaseErSnapshot: vi.fn(),
  exportTextFile: vi.fn(),
  exportImageFile: vi.fn(),
  addTab: vi.fn(),
  fitView: vi.fn(),
  setCenter: vi.fn(),
}));

vi.mock('../../../wailsjs/go/app/App', () => ({
  DBGetDatabaseErSnapshot: (...args: unknown[]) => mocks.dbGetDatabaseErSnapshot(...args),
  ExportTextFile: (...args: unknown[]) => mocks.exportTextFile(...args),
  ExportImageFile: (...args: unknown[]) => mocks.exportImageFile(...args),
}));

const mockConnections = [
  { id: 'conn-1', name: 'local', config: { type: 'mysql', host: '127.0.0.1', port: 3306, user: 'root' } },
];

vi.mock('../../store', () => ({
  useStore: (selector: (state: any) => unknown) => selector({
    connections: mockConnections,
    theme: 'light',
    addTab: mocks.addTab,
  }),
}));

vi.mock('reactflow', () => {
  const ReactFlow = ({ nodes = [], edges = [], nodeTypes = {}, edgeTypes = {}, children }: any) => (
    <div
      data-testid="mock-reactflow"
      data-node-count={nodes.length}
      data-edge-count={edges.length}
      data-edge-types={Object.keys(edgeTypes).join(',')}
    >
      {nodes.map((node: any) => {
        const NodeComp = nodeTypes[node.type];
        return NodeComp ? <NodeComp key={node.id} data={node.data} /> : null;
      })}
      {edges.map((edge: any) => (
        <div
          key={edge.id}
          data-mock-edge={edge.id}
          data-edge-type={edge.type}
          data-edge-source={edge.source}
          data-edge-target={edge.target}
          data-edge-label={edge.label}
        />
      ))}
      {children}
    </div>
  );
  return {
    __esModule: true,
    default: ReactFlow,
    Background: () => null,
    BackgroundVariant: { Dots: 'dots' },
    BaseEdge: ({ path }: { path: string }) => <path d={path} />,
    Controls: () => null,
    Handle: () => null,
    MarkerType: { ArrowClosed: 'arrowclosed' },
    MiniMap: () => <div data-testid="mock-minimap" />,
    Position: { Left: 'left', Right: 'right', Top: 'top', Bottom: 'bottom' },
    ReactFlowProvider: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
    getSmoothStepPath: ({ sourceX, sourceY, targetX, targetY }: any) => [
      `M ${sourceX} ${sourceY} L ${targetX} ${targetY}`,
      (sourceX + targetX) / 2,
      (sourceY + targetY) / 2,
    ],
    useNodesState: (initial: any[]) => {
      const [nodes, setNodes] = React.useState(initial);
      return [nodes, setNodes, vi.fn()];
    },
    useEdgesState: (initial: any[]) => {
      const [edges, setEdges] = React.useState(initial);
      return [edges, setEdges, vi.fn()];
    },
    useReactFlow: () => ({
      fitView: mocks.fitView,
      setCenter: mocks.setCenter,
    }),
    useStore: (selector: (state: any) => unknown) => selector({
      nodeInternals: new Map(),
    }),
  };
});

import DatabaseErDiagramWorkbench from './DatabaseErDiagramWorkbench';
import { invalidateDatabaseErSnapshotCache } from './useDatabaseErDiagram';

describe('DatabaseErDiagramWorkbench', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invalidateDatabaseErSnapshotCache('');
    mocks.exportTextFile.mockResolvedValue({ success: true, data: { path: '/tmp/out.mmd' } });
    mocks.exportImageFile.mockResolvedValue({ success: true, data: { path: '/tmp/out.png' } });
  });

  it('loads whole-database ER snapshot, toggles implicit relations, and filters isolated tables', async () => {
    mocks.dbGetDatabaseErSnapshot.mockResolvedValue({
      success: true,
      data: {
        database: 'shop',
        tables: [
          {
            tableName: 'users',
            comment: 'Users',
            columns: [{ name: 'id', type: 'bigint', nullable: 'NO', key: 'PRI', extra: '', comment: '' }],
            foreignKeys: [],
          },
          {
            tableName: 'orders',
            comment: 'Orders',
            columns: [
              { name: 'id', type: 'bigint', nullable: 'NO', key: 'PRI', extra: '', comment: '' },
              { name: 'user_id', type: 'bigint', nullable: 'NO', key: '', extra: '', comment: '' },
            ],
            foreignKeys: [
              { name: 'fk_orders_user', columnName: 'user_id', refTableName: 'users', refColumnName: 'id', constraintName: 'fk_orders_user' },
            ],
          },
          {
            tableName: 'invoices',
            comment: 'Invoices',
            columns: [
              { name: 'id', type: 'bigint', nullable: 'NO', key: 'PRI', extra: '', comment: '' },
              { name: 'order_id', type: 'bigint', nullable: 'NO', key: '', extra: '', comment: '' },
            ],
            foreignKeys: [],
          },
        ],
        totalTableCount: 3,
      },
    });

    let renderer: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        <DatabaseErDiagramWorkbench
          tab={{
            id: 'er-diagram:conn-1:shop:',
            title: 'shop ER',
            type: 'er-diagram',
            connectionId: 'conn-1',
            dbName: 'shop',
          }}
        />,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const flowBefore = renderer!.root.findByProps({ 'data-testid': 'mock-reactflow' });
    expect(flowBefore.props['data-node-count']).toBe(3);
    expect(flowBefore.props['data-edge-count']).toBe(1);

    const inferredSwitch = renderer!.root.findByProps({ 'data-db-er-toggle': 'inferred' });
    await act(async () => {
      inferredSwitch.props.onChange(true);
    });

    const flowAfterInferred = renderer!.root.findByProps({ 'data-testid': 'mock-reactflow' });
    expect(flowAfterInferred.props['data-edge-count']).toBe(2);

    const hideIsolatedSwitch = renderer!.root.findByProps({ 'data-db-er-toggle': 'hide-isolated' });
    await act(async () => {
      inferredSwitch.props.onChange(false);
      hideIsolatedSwitch.props.onChange(true);
    });

    const flowHiddenIsolated = renderer!.root.findByProps({ 'data-testid': 'mock-reactflow' });
    expect(flowHiddenIsolated.props['data-node-count']).toBe(2);

    // Clicking a hidden isolated table in the left panel reveals isolated tables so it can be focused.
    const invoicesRow = renderer!.root.findByProps({ 'data-db-er-table-row': 'invoices' });
    const invoicesFocusBtn = invoicesRow.findByProps({ className: 'gn-db-er-table-row-main' });
    await act(async () => {
      invoicesFocusBtn.props.onClick();
    });
    expect(renderer!.root.findByProps({ 'data-testid': 'mock-reactflow' }).props['data-node-count']).toBe(3);
  });

  it('shows large-database guard banner when table count exceeds threshold and loads all on click', async () => {
    const tables = Array.from({ length: 65 }, (_, idx) => ({
      tableName: `table_${idx}`,
      comment: '',
      columns: [{ name: 'id', type: 'bigint', nullable: 'NO', key: 'PRI', extra: '', comment: '' }],
      foreignKeys: [],
    }));
    mocks.dbGetDatabaseErSnapshot.mockResolvedValue({
      success: true,
      data: { database: 'bigdb', tables, totalTableCount: 65 },
    });

    let renderer: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        <DatabaseErDiagramWorkbench
          tab={{
            id: 'er-diagram:conn-1:bigdb:',
            title: 'bigdb ER',
            type: 'er-diagram',
            connectionId: 'conn-1',
            dbName: 'bigdb',
          }}
        />,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(renderer!.root.findAllByProps({ 'data-db-er-large-db-banner': 'true' })).toHaveLength(1);
    expect(renderer!.root.findByProps({ 'data-testid': 'mock-reactflow' }).props['data-node-count']).toBe(60);

    const loadAllBtn = renderer!.root.findByProps({ 'data-db-er-action': 'load-all-tables' });
    await act(async () => {
      loadAllBtn.props.onClick();
    });

    expect(renderer!.root.findAllByProps({ 'data-db-er-large-db-banner': 'true' })).toHaveLength(0);
    expect(renderer!.root.findByProps({ 'data-testid': 'mock-reactflow' }).props['data-node-count']).toBe(65);
  });

  it('uses custom dbErEdge type for inferred parent_id self-relations instead of default smoothstep', async () => {
    mocks.dbGetDatabaseErSnapshot.mockResolvedValue({
      success: true,
      data: {
        database: 'iam',
        tables: [
          {
            tableName: 'iam_org_node',
            comment: '',
            columns: [
              { name: 'id', type: 'bigint', nullable: 'NO', key: 'PRI', extra: '', comment: '' },
              { name: 'parent_id', type: 'bigint', nullable: 'YES', key: '', extra: '', comment: '' },
            ],
            foreignKeys: [],
          },
          {
            tableName: 'iam_permission',
            comment: '',
            columns: [
              { name: 'id', type: 'bigint', nullable: 'NO', key: 'PRI', extra: '', comment: '' },
              { name: 'parent_id', type: 'bigint', nullable: 'YES', key: '', extra: '', comment: '' },
            ],
            foreignKeys: [],
          },
        ],
        totalTableCount: 2,
      },
    });

    let renderer: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        <DatabaseErDiagramWorkbench
          tab={{
            id: 'er-diagram:conn-1:iam:',
            title: 'iam ER',
            type: 'er-diagram',
            connectionId: 'conn-1',
            dbName: 'iam',
          }}
        />,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const inferredSwitch = renderer!.root.findByProps({ 'data-db-er-toggle': 'inferred' });
    await act(async () => {
      inferredSwitch.props.onChange(true);
    });

    const flow = renderer!.root.findByProps({ 'data-testid': 'mock-reactflow' });
    expect(flow.props['data-edge-types']).toContain('dbErEdge');
    expect(flow.props['data-edge-count']).toBe(2);

    const renderedEdges = renderer!.root.findAll((node) => typeof node.props?.['data-mock-edge'] === 'string');
    expect(renderedEdges).toHaveLength(2);
    renderedEdges.forEach((edgeEl) => {
      expect(edgeEl.props['data-edge-type']).toBe('dbErEdge');
      expect(edgeEl.props['data-edge-source']).toBe(edgeEl.props['data-edge-target']);
      expect(edgeEl.props['data-edge-label']).toBe('parent_id -> id');
    });
  });
});
