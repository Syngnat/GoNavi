import React, { useState } from 'react';
import { Button, Input, Tag, message } from 'antd';
import { CloseOutlined, CopyOutlined, DownloadOutlined, SendOutlined } from '@ant-design/icons';

import AiSparkOutlined from '../../icons/AiSparkOutlined';
import { dispatchQueryEditorAiPrompt } from '../../queryEditor/queryEditorAiPromptInject';
import type { ResultChartClickedSlice } from './ResultChartCanvas';
import { requestSmartResultChartConfig } from './resultChartAiConfig';
import { exportResultChartAsPng, exportResultChartAsSvg } from './resultChartExport';
import type { ResultChartState } from './useResultChartState';

type Translate = (key: string, params?: Record<string, string | number>) => string;

export interface ResultChartAiBarProps {
  chart: ResultChartState;
  chartContainerRef: React.RefObject<HTMLDivElement>;
  clickedSlice: ResultChartClickedSlice | null;
  onClearSlice: () => void;
  darkMode: boolean;
  translate: Translate;
}

const buildSliceWhereSnippet = (xColumn: string, rawValue: unknown, label: string): string => {
  const col = String(xColumn || '').trim() || 'column';
  if (rawValue === null || rawValue === undefined) return `${col} IS NULL`;
  if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
    return `${col} = ${label && /[-:/]/u.test(label) ? `'${label.replace(/'/gu, "''")}'` : rawValue}`;
  }
  const escaped = String(label || rawValue).replace(/'/gu, "''");
  return `${col} = '${escaped}'`;
};

export const ResultChartAiBar: React.FC<ResultChartAiBarProps> = ({
  chart,
  chartContainerRef,
  clickedSlice,
  onClearSlice,
  darkMode,
  translate,
}) => {
  const [prompt, setPrompt] = useState('');
  const [applying, setApplying] = useState(false);
  const [exportingPng, setExportingPng] = useState(false);

  const handleApplyPrompt = async () => {
    const trimmed = prompt.trim();
    if (!trimmed) return;
    setApplying(true);
    try {
      const next = await requestSmartResultChartConfig({
        prompt: trimmed,
        columns: chart.columns,
        currentConfig: chart.config,
      });
      if (!next) {
        void message.warning(translate('data_grid.chart.ai.unmatched'));
        return;
      }
      chart.applyConfig(next);
      setPrompt('');
    } finally {
      setApplying(false);
    }
  };

  const handleAskAiSlice = () => {
    if (!clickedSlice || !chart.config) return;
    const whereExpr = buildSliceWhereSnippet(chart.config.x, clickedSlice.xValue, clickedSlice.xLabel);
    const aiText = translate('data_grid.chart.drilldown.ai_prompt', {
      xColumn: chart.config.x,
      xValue: clickedSlice.xLabel,
      series: clickedSlice.seriesLabel,
      metricValue: String(clickedSlice.value ?? ''),
      whereExpr,
    });
    dispatchQueryEditorAiPrompt(aiText, 0, false);
  };

  const handleCopySliceWhere = async () => {
    if (!clickedSlice || !chart.config) return;
    const whereExpr = buildSliceWhereSnippet(chart.config.x, clickedSlice.xValue, clickedSlice.xLabel);
    if (typeof navigator?.clipboard?.writeText === 'function') {
      await navigator.clipboard.writeText(whereExpr);
      void message.success(translate('data_grid.message.copied_to_clipboard'));
    }
  };

  return (
    <div
      className="gn-result-chart-ai-bar"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        padding: '4px 12px 6px',
        borderBottom: darkMode ? '1px solid rgba(255,255,255,0.06)' : '1px solid rgba(0,0,0,0.05)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <AiSparkOutlined style={{ color: '#2563eb', fontSize: 14 }} />
        <Input
          size="small"
          value={prompt}
          disabled={!chart.config || applying}
          onChange={(e) => setPrompt(e.target.value)}
          onPressEnter={() => { void handleApplyPrompt(); }}
          placeholder={translate('data_grid.chart.ai.placeholder')}
          style={{ flex: '1 1 220px', minWidth: 180 }}
        />
        <Button size="small" icon={<SendOutlined />} loading={applying} disabled={!chart.config || !prompt.trim()} onClick={() => { void handleApplyPrompt(); }}>
          {translate('data_grid.chart.ai.apply')}
        </Button>
        <Button
          size="small"
          icon={<DownloadOutlined />}
          disabled={!chart.data || chart.data.points.length === 0}
          onClick={() => {
            if (!exportResultChartAsSvg(chartContainerRef.current, { darkMode })) {
              void message.warning(translate('data_grid.chart.export.failed'));
            }
          }}
        >
          SVG
        </Button>
        <Button
          size="small"
          icon={<DownloadOutlined />}
          loading={exportingPng}
          disabled={!chart.data || chart.data.points.length === 0}
          onClick={() => {
            setExportingPng(true);
            void exportResultChartAsPng(chartContainerRef.current, { darkMode })
              .then((ok) => {
                if (!ok) void message.warning(translate('data_grid.chart.export.failed'));
              })
              .finally(() => setExportingPng(false));
          }}
        >
          PNG
        </Button>
      </div>

      {clickedSlice && chart.config ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12 }}>
          <Tag color="processing" style={{ marginInlineEnd: 0 }}>
            {`${chart.config.x}: ${clickedSlice.xLabel} · ${clickedSlice.seriesLabel} = ${String(clickedSlice.value ?? '-')}`}
          </Tag>
          <Button size="small" type="link" icon={<AiSparkOutlined />} onClick={handleAskAiSlice} style={{ padding: '0 4px' }}>
            {translate('data_grid.chart.drilldown.ask_ai')}
          </Button>
          <Button size="small" type="link" icon={<CopyOutlined />} onClick={() => { void handleCopySliceWhere(); }} style={{ padding: '0 4px' }}>
            {translate('data_grid.chart.drilldown.copy_where')}
          </Button>
          <Button size="small" type="text" icon={<CloseOutlined />} aria-label={translate('common.cancel')} onClick={onClearSlice} />
        </div>
      ) : null}
    </div>
  );
};
