import type {
  DatabaseErEdge,
  DatabaseErGraphResult,
  DatabaseErNode,
} from './databaseErDiagramModel';
import {
  DATABASE_ER_NODE_BASE_HEIGHT,
  DATABASE_ER_NODE_FOOTER_HEIGHT,
  DATABASE_ER_NODE_ROW_HEIGHT,
  DATABASE_ER_NODE_WIDTH,
  getDatabaseErVisibleColumns,
  getDatabaseErVisibleRowCount,
  type DatabaseErLayoutDirection,
} from './databaseErLayout';

export interface SvgExportNodeInput {
  node: DatabaseErNode;
  x: number;
  y: number;
  width: number;
  height: number;
  expanded: boolean;
}

export interface SvgExportThemePalette {
  background: string;
  cardBg: string;
  cardHeaderBg: string;
  cardBorder: string;
  divider: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  pkBg: string;
  pkText: string;
  fkBg: string;
  fkText: string;
  inferredBg: string;
  inferredText: string;
  physicalEdge: string;
  inferredEdge: string;
  selfEdge: string;
  labelBg: string;
  labelBorder: string;
}

export const LIGHT_SVG_PALETTE: SvgExportThemePalette = {
  background: '#f8fafc',
  cardBg: '#ffffff',
  cardHeaderBg: '#f1f5f9',
  cardBorder: '#cbd5e1',
  divider: '#e2e8f0',
  textPrimary: '#0f172a',
  textSecondary: '#334155',
  textMuted: '#64748b',
  pkBg: '#fef3c7',
  pkText: '#b45309',
  fkBg: '#dbeafe',
  fkText: '#1d4ed8',
  inferredBg: '#ffedd5',
  inferredText: '#c2410c',
  physicalEdge: '#1971c2',
  inferredEdge: '#d97706',
  selfEdge: '#7c3aed',
  labelBg: '#ffffff',
  labelBorder: '#cbd5e1',
};

export const DARK_SVG_PALETTE: SvgExportThemePalette = {
  background: '#0f172a',
  cardBg: '#1e293b',
  cardHeaderBg: '#273449',
  cardBorder: '#475569',
  divider: '#334155',
  textPrimary: '#f8fafc',
  textSecondary: '#cbd5e1',
  textMuted: '#94a3b8',
  pkBg: '#451a03',
  pkText: '#fbbf24',
  fkBg: '#172554',
  fkText: '#60a5fa',
  inferredBg: '#431407',
  inferredText: '#fb923c',
  physicalEdge: '#38bdf8',
  inferredEdge: '#f59e0b',
  selfEdge: '#a78bfa',
  labelBg: '#1e293b',
  labelBorder: '#475569',
};

const sanitizeMermaidEntityId = (tableName: string, usedIds: Map<string, string>): string => {
  const existing = usedIds.get(tableName);
  if (existing) {
    return existing;
  }
  const cleaned = String(tableName || '')
    .trim()
    .replace(/[^a-zA-Z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  const hasAsciiToken = /[a-zA-Z0-9]/.test(cleaned);
  const taken = new Set(usedIds.values());
  let base: string;
  if (!hasAsciiToken) {
    base = `T_${taken.size + 1}`;
  } else {
    base = /^[a-zA-Z]/.test(cleaned) ? cleaned : `T_${cleaned}`;
  }
  let candidate = base;
  let suffix = 2;
  while (taken.has(candidate)) {
    candidate = `${base}_${suffix}`;
    suffix += 1;
  }
  usedIds.set(tableName, candidate);
  return candidate;
};

const sanitizeMermaidFieldType = (rawType: string): string => {
  const cleaned = String(rawType || 'unknown')
    .trim()
    .replace(/\s+/g, '_')
    .replace(/[^a-zA-Z0-9_()-]/g, '');
  return cleaned || 'unknown';
};

const sanitizeMermaidFieldName = (
  rawName: string,
  usedNames: Set<string>,
): { identifier: string; fallbackLabel: string } => {
  const original = String(rawName || '').trim();
  const cleaned = original
    .replace(/[^a-zA-Z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  const isCleanExact = cleaned === original && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(cleaned);
  let base: string;
  if (!cleaned || !/[a-zA-Z0-9]/.test(cleaned)) {
    base = `col_${usedNames.size + 1}`;
  } else {
    base = /^[a-zA-Z_]/.test(cleaned) ? cleaned : `col_${cleaned}`;
  }
  let candidate = base;
  let suffix = 2;
  while (usedNames.has(candidate)) {
    candidate = `${base}_${suffix}`;
    suffix += 1;
  }
  usedNames.add(candidate);
  return {
    identifier: candidate,
    fallbackLabel: isCleanExact ? '' : original,
  };
};

const sanitizeMermaidString = (raw: string): string => String(raw || '')
  .replace(/[\r\n]+/g, ' ')
  .replace(/"/g, "'")
  .trim();

export const serializeErDiagramToMermaid = (graph: DatabaseErGraphResult): string => {
  const lines: string[] = ['erDiagram'];
  const entityIdByTable = new Map<string, string>();
  const tableByNodeId = new Map<string, string>();

  graph.nodes.forEach((node) => {
    const entityId = sanitizeMermaidEntityId(node.tableName, entityIdByTable);
    tableByNodeId.set(node.id, entityId);
    const alias = entityId !== node.tableName ? `["${sanitizeMermaidString(node.tableName)}"]` : '';
    lines.push(`  ${entityId}${alias} {`);
    const usedFieldNames = new Set<string>();
    node.columns.forEach((col) => {
      const tags: string[] = [];
      if (col.isPrimary) {
        tags.push('PK');
      }
      if (col.isForeign || col.isInferredForeign) {
        tags.push('FK');
      }
      const { identifier, fallbackLabel } = sanitizeMermaidFieldName(col.name, usedFieldNames);
      const commentText = [fallbackLabel, col.comment].filter(Boolean).join(' - ');
      const tagPart = tags.length > 0 ? ` ${tags.join(',')}` : '';
      const commentPart = commentText ? ` "${sanitizeMermaidString(commentText)}"` : '';
      lines.push(`    ${sanitizeMermaidFieldType(col.type)} ${identifier}${tagPart}${commentPart}`);
    });
    lines.push('  }');
  });

  graph.edges.forEach((edge) => {
    const sourceEntity = tableByNodeId.get(edge.source);
    const targetEntity = tableByNodeId.get(edge.target);
    if (!sourceEntity || !targetEntity) {
      return;
    }
    const connector = edge.relationSource === 'inferred' ? '||..o{' : '||--o{';
    const labelSuffix = edge.relationSource === 'inferred' ? ' (inferred)' : '';
    const label = sanitizeMermaidString(`${edge.label}${labelSuffix}`);
    lines.push(`  ${targetEntity} ${connector} ${sourceEntity} : "${label}"`);
  });

  return `${lines.join('\n')}\n`;
};

export const serializeErDiagramToMarkdown = (
  graph: DatabaseErGraphResult,
  meta: {
    database: string;
    schema?: string;
    titleLabel?: string;
    summaryLabel?: string;
  },
): string => {
  const title = [meta.database, meta.schema].filter(Boolean).join(' / ') || 'ER Diagram';
  const heading = meta.titleLabel ? `# ${meta.titleLabel}: ${title}` : `# ${title} ER Diagram`;
  const mermaidCode = serializeErDiagramToMermaid(graph).trimEnd();
  const tableRows = graph.nodes.map((node) => {
    const pkCols = node.columns.filter((col) => col.isPrimary).map((col) => col.name).join(', ') || '-';
    const safeComment = sanitizeMermaidString(node.comment || '-').replace(/\|/g, '\\|');
    return `| \`${node.tableName}\` | ${node.columns.length} | \`${pkCols}\` | ${node.relationCount} | ${safeComment} |`;
  });

  const sections = [
    heading,
    '',
    meta.summaryLabel
      ? `> ${meta.summaryLabel}`
      : `> Tables: ${graph.visibleTableCount} / ${graph.totalTableCount} | Physical FKs: ${graph.physicalRelationCount} | Inferred: ${graph.inferredRelationCount}`,
    '',
    '```mermaid',
    mermaidCode,
    '```',
  ];

  if (tableRows.length > 0) {
    sections.push(
      '',
      '| Table | Columns | Primary Key | Relations | Comment |',
      '| --- | ---: | --- | ---: | --- |',
      ...tableRows,
    );
  }
  return `${sections.join('\n')}\n`;
};

const escapeXml = (value: string): string => String(value || '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const truncateText = (value: string, maxChars: number): string => {
  const text = String(value || '');
  if (text.length <= maxChars) {
    return text;
  }
  return `${text.slice(0, Math.max(1, maxChars - 1))}…`;
};

const computeOrthogonalEdgePath = (
  source: SvgExportNodeInput,
  target: SvgExportNodeInput,
  direction: DatabaseErLayoutDirection,
): { path: string; labelX: number; labelY: number } => {
  if (source.node.id === target.node.id) {
    if (direction === 'LR') {
      const centerX = Math.round(source.x + (source.width / 2));
      const spanHalf = Math.round(Math.min(54, Math.max(28, source.width * 0.18)));
      const startX = centerX + spanHalf;
      const endX = centerX - spanHalf;
      const anchorY = source.y;
      const topY = source.y - 34;
      return {
        path: `M ${startX} ${anchorY} L ${startX} ${topY} L ${endX} ${topY} L ${endX} ${anchorY}`,
        labelX: centerX,
        labelY: topY,
      };
    }
    const startX = source.x + source.width;
    const startY = source.y + 36;
    const loopX = startX + 38;
    const endY = source.y + 84;
    return {
      path: `M ${startX} ${startY} L ${loopX} ${startY} L ${loopX} ${endY} L ${startX} ${endY}`,
      labelX: loopX + 6,
      labelY: (startY + endY) / 2,
    };
  }

  if (direction === 'TB') {
    const sourceBelowTarget = source.y >= target.y + target.height;
    const sx = Math.round(source.x + (source.width / 2));
    const sy = sourceBelowTarget ? source.y : source.y + source.height;
    const tx = Math.round(target.x + (target.width / 2));
    const ty = sourceBelowTarget ? target.y + target.height : target.y;
    const midY = Math.round((sy + ty) / 2);
    return {
      path: `M ${sx} ${sy} L ${sx} ${midY} L ${tx} ${midY} L ${tx} ${ty}`,
      labelX: Math.round((sx + tx) / 2),
      labelY: midY - 6,
    };
  }

  const sourceRightOfTarget = source.x >= target.x + target.width;
  const sx = sourceRightOfTarget ? source.x : source.x + source.width;
  const sy = Math.round(source.y + Math.min(source.height / 2, 72));
  const tx = sourceRightOfTarget ? target.x + target.width : target.x;
  const ty = Math.round(target.y + Math.min(target.height / 2, 72));
  const midX = Math.round((sx + tx) / 2);
  return {
    path: `M ${sx} ${sy} L ${midX} ${sy} L ${midX} ${ty} L ${tx} ${ty}`,
    labelX: midX,
    labelY: Math.round((sy + ty) / 2) - 6,
  };
};

// 直接根据当前画布坐标与节点元数据生成纯原生矢量 SVG，不依赖 foreignObject，
// 避免 WebView2 / WKWebView 下的跨域画布污染与 CSS 变量丢失问题。
export const serializeErDiagramToSvg = (params: {
  nodes: SvgExportNodeInput[];
  edges: DatabaseErEdge[];
  direction: DatabaseErLayoutDirection;
  palette?: SvgExportThemePalette;
  title?: string;
}): string => {
  const {
    nodes,
    edges,
    direction,
    palette = LIGHT_SVG_PALETTE,
    title = '',
  } = params;

  const PADDING = 40;
  const HEADER_OFFSET = title ? 44 : 0;

  if (nodes.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="200" viewBox="0 0 480 200"><rect width="480" height="200" fill="${palette.background}"/><text x="240" y="104" text-anchor="middle" fill="${palette.textMuted}" font-family="system-ui, sans-serif" font-size="14">${escapeXml(title || 'Empty ER Diagram')}</text></svg>`;
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  const selfEdgeNodeIds = new Set(
    edges.filter((edge) => edge.source === edge.target).map((edge) => edge.source),
  );

  nodes.forEach((item) => {
    const hasSelf = selfEdgeNodeIds.has(item.node.id);
    const nodeWidth = item.width || DATABASE_ER_NODE_WIDTH;
    const nodeHeight = item.height || DATABASE_ER_NODE_BASE_HEIGHT;
    minX = Math.min(minX, item.x);
    minY = Math.min(minY, item.y - (hasSelf && direction === 'LR' ? 52 : 0));
    maxX = Math.max(maxX, item.x + nodeWidth + (hasSelf && direction === 'TB' ? 120 : 0));
    maxY = Math.max(maxY, item.y + nodeHeight);
  });

  const shiftX = PADDING - minX;
  const shiftY = PADDING + HEADER_OFFSET - minY;
  const width = Math.max(400, Math.round((maxX - minX) + (PADDING * 2) + 48));
  const height = Math.max(240, Math.round((maxY - minY) + (PADDING * 2) + HEADER_OFFSET));

  const positionedById = new Map<string, SvgExportNodeInput>();
  const shiftedNodes = nodes.map((item) => {
    const shifted = {
      ...item,
      x: Math.round(item.x + shiftX),
      y: Math.round(item.y + shiftY),
      width: Math.round(item.width || DATABASE_ER_NODE_WIDTH),
      height: Math.round(item.height || DATABASE_ER_NODE_BASE_HEIGHT),
    };
    positionedById.set(shifted.node.id, shifted);
    return shifted;
  });

  const edgeParts: string[] = [];
  const edgeLabelParts: string[] = [];
  edges.forEach((edge) => {
    const source = positionedById.get(edge.source);
    const target = positionedById.get(edge.target);
    if (!source || !target) {
      return;
    }
    const stroke = edge.direction === 'self'
      ? palette.selfEdge
      : edge.relationSource === 'inferred'
        ? palette.inferredEdge
        : palette.physicalEdge;
    const markerId = edge.direction === 'self'
      ? 'er-arrow-self'
      : edge.relationSource === 'inferred'
        ? 'er-arrow-inferred'
        : 'er-arrow-physical';
    const dashAttr = edge.relationSource === 'inferred' ? ' stroke-dasharray="6 4"' : '';
    const routed = computeOrthogonalEdgePath(source, target, direction);
    edgeParts.push(
      `<path d="${routed.path}" fill="none" stroke="${stroke}" stroke-width="1.6"${dashAttr} marker-end="url(#${markerId})" />`,
    );
    if (edge.label) {
      const labelText = truncateText(edge.label, 36);
      const labelWidth = Math.max(48, (labelText.length * 6.4) + 14);
      const labelX = Math.round(routed.labelX - (labelWidth / 2));
      const labelY = Math.round(routed.labelY - 11);
      edgeLabelParts.push(
        `<rect x="${labelX}" y="${labelY}" width="${Math.round(labelWidth)}" height="18" rx="4" fill="${palette.labelBg}" stroke="${palette.labelBorder}" stroke-width="0.8" />`,
        `<text x="${Math.round(routed.labelX)}" y="${Math.round(routed.labelY + 1)}" text-anchor="middle" fill="${palette.textSecondary}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="10">${escapeXml(labelText)}</text>`,
      );
    }
  });

  const nodeParts: string[] = [];
  shiftedNodes.forEach((item) => {
    const { node, x, y, width: w, height: h, expanded } = item;
    const maxVisibleRows = getDatabaseErVisibleRowCount(node, expanded);
    const visibleCols = getDatabaseErVisibleColumns(node, expanded).slice(0, maxVisibleRows);
    const headerHeight = node.comment ? 56 : 40;
    const rows: string[] = [];

    rows.push(
      `<g class="er-svg-node">`,
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="${palette.cardBg}" stroke="${palette.cardBorder}" stroke-width="1.2" />`,
      `<path d="M ${x + 8} ${y} H ${x + w - 8} Q ${x + w} ${y} ${x + w} ${y + 8} V ${y + headerHeight} H ${x} V ${y + 8} Q ${x} ${y} ${x + 8} ${y} Z" fill="${palette.cardHeaderBg}" />`,
      `<line x1="${x}" y1="${y + headerHeight}" x2="${x + w}" y2="${y + headerHeight}" stroke="${palette.divider}" stroke-width="1" />`,
      `<text x="${x + 12}" y="${y + 25}" fill="${palette.textPrimary}" font-family="system-ui, -apple-system, sans-serif" font-size="13" font-weight="700">${escapeXml(truncateText(node.tableName, 34))}</text>`,
    );

    if (node.comment) {
      rows.push(
        `<text x="${x + 12}" y="${y + 44}" fill="${palette.textMuted}" font-family="system-ui, -apple-system, sans-serif" font-size="11">${escapeXml(truncateText(node.comment, 38))}</text>`,
      );
    }

    let rowY = y + headerHeight;
    visibleCols.forEach((col, idx) => {
      if (idx > 0) {
        rows.push(`<line x1="${x + 10}" y1="${rowY}" x2="${x + w - 10}" y2="${rowY}" stroke="${palette.divider}" stroke-width="0.6" />`);
      }
      const textY = rowY + 18;
      let nameStartX = x + 12;
      if (col.isPrimary) {
        rows.push(
          `<rect x="${x + 10}" y="${rowY + 6}" width="24" height="15" rx="3" fill="${palette.pkBg}" />`,
          `<text x="${x + 22}" y="${rowY + 17}" text-anchor="middle" fill="${palette.pkText}" font-family="system-ui, sans-serif" font-size="9" font-weight="700">PK</text>`,
        );
        nameStartX = x + 40;
      } else if (col.isForeign || col.isInferredForeign) {
        const badgeBg = col.isForeign ? palette.fkBg : palette.inferredBg;
        const badgeText = col.isForeign ? palette.fkText : palette.inferredText;
        rows.push(
          `<rect x="${x + 10}" y="${rowY + 6}" width="24" height="15" rx="3" fill="${badgeBg}" />`,
          `<text x="${x + 22}" y="${rowY + 17}" text-anchor="middle" fill="${badgeText}" font-family="system-ui, sans-serif" font-size="9" font-weight="700">FK</text>`,
        );
        nameStartX = x + 40;
      }
      rows.push(
        `<text x="${nameStartX}" y="${textY}" fill="${palette.textPrimary}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="11.5">${escapeXml(truncateText(col.name, 22))}</text>`,
        `<text x="${x + w - 12}" y="${textY}" text-anchor="end" fill="${palette.textMuted}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="10.5">${escapeXml(truncateText(col.type || '-', 16))}</text>`,
      );
      rowY += DATABASE_ER_NODE_ROW_HEIGHT;
    });

    const hiddenRemaining = Math.max(0, node.columns.length - visibleCols.length);
    if (hiddenRemaining > 0) {
      const footerY = Math.min(rowY, y + h - DATABASE_ER_NODE_FOOTER_HEIGHT);
      rows.push(
        `<line x1="${x}" y1="${footerY}" x2="${x + w}" y2="${footerY}" stroke="${palette.divider}" stroke-width="0.8" />`,
        `<text x="${x + (w / 2)}" y="${footerY + 21}" text-anchor="middle" fill="${palette.textMuted}" font-family="system-ui, sans-serif" font-size="11">+${hiddenRemaining} columns</text>`,
      );
    }

    rows.push('</g>');
    nodeParts.push(rows.join(''));
  });

  const titleMarkup = title
    ? `<text x="${PADDING}" y="34" fill="${palette.textPrimary}" font-family="system-ui, -apple-system, sans-serif" font-size="16" font-weight="700">${escapeXml(title)}</text>`
    : '';

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<defs>`,
    `<marker id="er-arrow-physical" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="${palette.physicalEdge}" /></marker>`,
    `<marker id="er-arrow-inferred" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="${palette.inferredEdge}" /></marker>`,
    `<marker id="er-arrow-self" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="${palette.selfEdge}" /></marker>`,
    `</defs>`,
    `<rect width="${width}" height="${height}" fill="${palette.background}" />`,
    titleMarkup,
    ...edgeParts,
    ...nodeParts,
    ...edgeLabelParts,
    `</svg>`,
  ].join('');
};

const MAX_PNG_CANVAS_EDGE = 12000;

export const renderErSvgToPngDataUrl = async (
  svgMarkup: string,
  preferredScale = 2,
): Promise<string> => {
  const widthMatch = svgMarkup.match(/width="(\d+)"/);
  const heightMatch = svgMarkup.match(/height="(\d+)"/);
  const rawWidth = Math.max(1, Number(widthMatch?.[1] || 800));
  const rawHeight = Math.max(1, Number(heightMatch?.[1] || 600));
  const maxDimension = Math.max(rawWidth, rawHeight);
  const scale = maxDimension * preferredScale > MAX_PNG_CANVAS_EDGE
    ? Math.max(1, MAX_PNG_CANVAS_EDGE / maxDimension)
    : preferredScale;

  const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Failed to load ER SVG for PNG export'));
      image.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(rawWidth * scale));
    canvas.height = Math.max(1, Math.round(rawHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context is unavailable');
    }
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0, rawWidth, rawHeight);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
};
