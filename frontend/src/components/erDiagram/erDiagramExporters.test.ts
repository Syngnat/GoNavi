import { describe, expect, it } from 'vitest';
import { buildDatabaseErGraph, type DatabaseErTableSnapshot } from './databaseErDiagramModel';
import { computeDatabaseErLayout } from './databaseErLayout';
import {
  LIGHT_SVG_PALETTE,
  serializeErDiagramToMarkdown,
  serializeErDiagramToMermaid,
  serializeErDiagramToSvg,
} from './erDiagramExporters';

describe('erDiagramExporters', () => {
  const tables: DatabaseErTableSnapshot[] = [
    {
      tableName: 'public.users',
      comment: 'User accounts',
      columns: [
        { name: 'id', type: 'bigint', nullable: 'NO', key: 'PRI', extra: '', comment: 'Primary ID' },
        { name: 'email', type: 'varchar(128)', nullable: 'NO', key: '', extra: '', comment: '' },
      ],
      foreignKeys: [],
      uniqueKeyGroups: [],
    },
    {
      tableName: 'public.orders',
      comment: 'Orders',
      columns: [
        { name: 'id', type: 'bigint', nullable: 'NO', key: 'PRI', extra: '', comment: '' },
        { name: 'user_id', type: 'bigint', nullable: 'NO', key: '', extra: '', comment: '' },
      ],
      foreignKeys: [
        { name: 'fk_orders_users', columnName: 'user_id', refTableName: 'public.users', refColumnName: 'id', constraintName: 'fk_orders_users' },
      ],
      uniqueKeyGroups: [],
    },
    {
      tableName: 'public.invoices',
      comment: '',
      columns: [
        { name: 'id', type: 'bigint', nullable: 'NO', key: 'PRI', extra: '', comment: '' },
        { name: 'order_id', type: 'bigint', nullable: 'NO', key: '', extra: '', comment: '' },
      ],
      foreignKeys: [],
      uniqueKeyGroups: [],
    },
  ];

  const graph = buildDatabaseErGraph({
    tables,
    selectedTableKeys: new Set(['public.users', 'public.orders', 'public.invoices']),
    includeInferredRelations: true,
    hideIsolatedTables: false,
  });

  it('serializes physical edges as solid and inferred edges as dashed in Mermaid', () => {
    const mmd = serializeErDiagramToMermaid(graph);
    expect(mmd).toContain('erDiagram');
    expect(mmd).toContain('public_users["public.users"]');
    expect(mmd).toContain('bigint id PK "Primary ID"');
    expect(mmd).toContain('public_users ||--o{ public_orders : "user_id -> id"');
    expect(mmd).toContain('public_orders ||..o{ public_invoices : "order_id -> id (inferred)"');
  });

  it('serializes Markdown with fenced mermaid block and table summary', () => {
    const md = serializeErDiagramToMarkdown(graph, { database: 'shop', schema: 'public' });
    expect(md).toContain('# shop / public ER Diagram');
    expect(md).toContain('```mermaid');
    expect(md).toContain('| `public.users` |');
  });

  it('serializes standalone native SVG with solid/dashed paths and cards', () => {
    const layout = computeDatabaseErLayout(graph.nodes, graph.edges, 'LR', new Set());
    const svg = serializeErDiagramToSvg({
      nodes: graph.nodes.map((node) => {
        const pos = layout.positions.get(node.id)!;
        return {
          node,
          x: pos.x,
          y: pos.y,
          width: pos.width,
          height: pos.height,
          expanded: false,
        };
      }),
      edges: graph.edges,
      direction: 'LR',
      palette: LIGHT_SVG_PALETTE,
      title: 'shop / public',
    });
    expect(svg.startsWith('<svg ')).toBe(true);
    expect(svg).toContain('public.users');
    expect(svg).toContain('stroke-dasharray="6 4"');
    expect(svg).toContain('er-arrow-physical');
    expect(svg).toContain('</svg>');
  });

  it('caps expanded card rows in SVG export so columns never overflow card height', () => {
    const wideTable: DatabaseErTableSnapshot = {
      tableName: 'wide_table',
      comment: '',
      columns: Array.from({ length: 25 }, (_, idx) => ({
        name: `col_${idx}`,
        type: 'varchar(32)',
        nullable: 'YES',
        key: idx === 0 ? 'PRI' : '',
        extra: '',
        comment: '',
      })),
      foreignKeys: [],
      uniqueKeyGroups: [],
    };
    const wideGraph = buildDatabaseErGraph({
      tables: [wideTable],
      selectedTableKeys: new Set(['wide_table']),
      includeInferredRelations: false,
      hideIsolatedTables: false,
    });
    const wideLayout = computeDatabaseErLayout(wideGraph.nodes, wideGraph.edges, 'LR', new Set(['db-er:wide_table']));
    const pos = wideLayout.positions.get('db-er:wide_table')!;
    const svg = serializeErDiagramToSvg({
      nodes: [{ node: wideGraph.nodes[0], x: pos.x, y: pos.y, width: pos.width, height: pos.height, expanded: true }],
      edges: [],
      direction: 'LR',
      palette: LIGHT_SVG_PALETTE,
    });
    expect(svg).toContain('col_15');
    expect(svg).not.toContain('col_24');
    expect(svg).toContain('+9 columns');
  });

  it('routes dragged backward edges via facing sides and preserves CJK names in Mermaid', () => {
    const cjkTables: DatabaseErTableSnapshot[] = [
      {
        tableName: '用户表',
        comment: '',
        columns: [{ name: '主键ID', type: 'bigint', nullable: 'NO', key: 'PRI', extra: '', comment: '' }],
        foreignKeys: [],
        uniqueKeyGroups: [],
      },
      {
        tableName: '订单表',
        comment: '',
        columns: [
          { name: '订单号', type: 'bigint', nullable: 'NO', key: 'PRI', extra: '', comment: '主单号' },
          { name: '用户编号', type: 'bigint', nullable: 'NO', key: '', extra: '', comment: '' },
        ],
        foreignKeys: [
          { name: 'fk_cjk', columnName: '用户编号', refTableName: '用户表', refColumnName: '主键ID', constraintName: 'fk_cjk' },
        ],
        uniqueKeyGroups: [],
      },
    ];
    const cjkGraph = buildDatabaseErGraph({
      tables: cjkTables,
      selectedTableKeys: new Set(['用户表', '订单表']),
      includeInferredRelations: false,
      hideIsolatedTables: false,
    });
    const mmd = serializeErDiagramToMermaid(cjkGraph);
    expect(mmd).toContain('T_1["用户表"]');
    expect(mmd).toContain('T_2["订单表"]');
    expect(mmd).toContain('col_1 PK "订单号 - 主单号"');
    expect(mmd).toContain('col_2 FK "用户编号"');

    // Place source (订单表) to the right of target (用户表) to verify facing-side routing.
    const svg = serializeErDiagramToSvg({
      nodes: [
        { node: cjkGraph.nodes[0], x: 50, y: 50, width: 300, height: 140, expanded: false },
        { node: cjkGraph.nodes[1], x: 500, y: 50, width: 300, height: 140, expanded: false },
      ],
      edges: cjkGraph.edges,
      direction: 'LR',
      palette: LIGHT_SVG_PALETTE,
    });
    // Source starts at x=500 (left edge of right card) rather than x=800 (right edge).
    expect(svg).toContain('M 490 ');
  });

  it('exports self-referencing edges above the card in LR mode without clipping the viewport', () => {
    const selfTables: DatabaseErTableSnapshot[] = [
      {
        tableName: 'iam_org_node',
        comment: '',
        columns: [
          { name: 'id', type: 'bigint', nullable: 'NO', key: 'PRI', extra: '', comment: '' },
          { name: 'parent_id', type: 'bigint', nullable: 'YES', key: '', extra: '', comment: '' },
        ],
        foreignKeys: [],
        uniqueKeyGroups: [],
      },
    ];
    const selfGraph = buildDatabaseErGraph({
      tables: selfTables,
      selectedTableKeys: new Set(['iam_org_node']),
      includeInferredRelations: true,
      hideIsolatedTables: false,
    });
    const svg = serializeErDiagramToSvg({
      nodes: [{ node: selfGraph.nodes[0], x: 32, y: 32, width: 300, height: 150, expanded: false }],
      edges: selfGraph.edges,
      direction: 'LR',
      palette: LIGHT_SVG_PALETTE,
    });
    expect(svg).toContain('er-arrow-self');
    expect(svg).toContain('parent_id -&gt; id');
    // 顶部自环路径坐标均应为正值（不会落到 viewBox 负坐标区被裁切）
    expect(svg).not.toMatch(/M \d+ -|L \d+ -/);
  });
});
