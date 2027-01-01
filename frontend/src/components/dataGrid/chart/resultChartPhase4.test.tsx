import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { AIToolResultChartBlock } from '../../ai/messageBubble/AIToolResultChartBlock';
import { parseChartableToolResult } from '../../ai/messageBubble/aiToolResultChartParser';
import { resolveHeuristicChartConfigFromPrompt } from './resultChartAiConfig';
import { serializeResultChartSvg } from './resultChartExport';
import { inferResultChartColumns } from './resultChartModel';

describe('Phase 4 Recharts Smart Config, Export & AI Chat Embedded Charts', () => {
  const sampleRows = [
    { month: '2026-01', region: 'East', revenue: 1200, orders: 15 },
    { month: '2026-02', region: 'West', revenue: 1850, orders: 22 },
    { month: '2026-03', region: 'East', revenue: 2400, orders: 31 },
  ];
  const columns = inferResultChartColumns(sampleRows, ['month', 'region', 'revenue', 'orders']);

  it('maps natural-language chart requests onto valid Recharts configurations', () => {
    const lineCfg = resolveHeuristicChartConfigFromPrompt('按 month 看 revenue 折线趋势', columns, null);
    expect(lineCfg).toMatchObject({
      type: 'line',
      x: 'month',
      ys: ['revenue'],
    });

    const pieCfg = resolveHeuristicChartConfigFromPrompt('region orders 占比饼图', columns, null);
    expect(pieCfg).toMatchObject({
      type: 'pie',
      x: 'region',
      ys: ['orders'],
    });

    const avgBarCfg = resolveHeuristicChartConfigFromPrompt('average revenue by region bar chart', columns, null);
    expect(avgBarCfg).toMatchObject({
      type: 'bar',
      x: 'region',
      ys: ['revenue'],
      aggregate: 'avg',
    });

    const histCfg = resolveHeuristicChartConfigFromPrompt('revenue 分布直方图', columns, null);
    expect(histCfg).toMatchObject({
      type: 'histogram',
      x: 'revenue',
      aggregate: 'count',
    });
  });

  it('serializes Recharts SVG container with explicit dimensions and viewBox', () => {
    const fakeSvg = {
      getBoundingClientRect: () => ({ width: 520, height: 280 }),
      getAttribute: (attr: string) => (attr === 'viewBox' ? '' : null),
      cloneNode: () => {
        const attrs = new Map<string, string>();
        return {
          firstChild: null,
          setAttribute: (k: string, v: string) => attrs.set(k, v),
          getAttribute: (k: string) => attrs.get(k) ?? null,
          insertBefore: () => {},
          get outerHTML() {
            return `<svg xmlns="${attrs.get('xmlns')}" width="${attrs.get('width')}" height="${attrs.get('height')}" viewBox="${attrs.get('viewBox')}"></svg>`;
          },
        };
      },
    };
    const fakeContainer = {
      querySelector: (sel: string) => (sel.includes('svg') ? fakeSvg : null),
    } as unknown as HTMLElement;

    const serialized = serializeResultChartSvg(fakeContainer, true);
    expect(serialized).not.toBeNull();
    expect(serialized?.width).toBe(520);
    expect(serialized?.height).toBe(280);
    expect(serialized?.svgMarkup).toContain('viewBox="0 0 520 280"');
  });

  it('parses both execute_sql JSON result sets and Markdown tables for inline AI Chat charts', () => {
    const executeSqlJson = JSON.stringify({
      connectionId: 'conn-1',
      statementCount: 1,
      readOnly: true,
      results: [
        {
          columns: ['day', 'total_sales'],
          rowCount: 3,
          rows: [
            { day: '2026-03-01', total_sales: 320 },
            { day: '2026-03-02', total_sales: 480 },
            { day: '2026-03-03', total_sales: 510 },
          ],
        },
      ],
    });
    const parsedJson = parseChartableToolResult('execute_sql', executeSqlJson);
    expect(parsedJson).not.toBeNull();
    expect(parsedJson?.columns).toEqual(['day', 'total_sales']);
    expect(parsedJson?.rows).toHaveLength(3);

    const markdownOutput = [
      'SQL 执行成功',
      '语句数：1，结果集：1',
      '',
      '结果集 1：3 行',
      '| category | count |',
      '| --- | --- |',
      '| paid | 42 |',
      '| pending | 15 |',
      '| refunded | 3 |',
    ].join('\n');
    const parsedMd = parseChartableToolResult('execute_sql', markdownOutput);
    expect(parsedMd).not.toBeNull();
    expect(parsedMd?.rows[0]).toEqual({ category: 'paid', count: 42 });

    // Non-tabular tools are ignored
    expect(parseChartableToolResult('get_databases', executeSqlJson)).toBeNull();

    const blockMarkup = renderToStaticMarkup(
      <AIToolResultChartBlock dataset={parsedJson!} darkMode={false} />,
    );
    expect(blockMarkup).toContain('data-testid="ai-tool-result-chart"');
  });
});
