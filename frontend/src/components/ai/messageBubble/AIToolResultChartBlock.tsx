import React, { useRef, useState } from 'react';
import { Button, Segmented, Select, message } from 'antd';
import { BarChartOutlined, DownloadOutlined } from '@ant-design/icons';

import { t as catalogTranslate } from '../../../i18n/catalog';
import { useOptionalI18n } from '../../../i18n/provider';
import ResultChartCanvas from '../../dataGrid/chart/ResultChartCanvas';
import { exportResultChartAsPng, exportResultChartAsSvg } from '../../dataGrid/chart/resultChartExport';
import { RESULT_CHART_TYPES, type ResultChartType } from '../../dataGrid/chart/resultChartModel';
import { useResultChartState } from '../../dataGrid/chart/useResultChartState';
import type { ParsedToolChartDataset } from './aiToolResultChartParser';

export interface AIToolResultChartBlockProps {
  dataset: ParsedToolChartDataset;
  darkMode: boolean;
}

export const AIToolResultChartBlock: React.FC<AIToolResultChartBlockProps> = ({
  dataset,
  darkMode,
}) => {
  const i18n = useOptionalI18n();
  const translate = (key: string, params?: Record<string, string | number>) =>
    (i18n?.t ?? ((catalogKey: string, catalogParams?: Record<string, string | number>) =>
      catalogTranslate('en-US', catalogKey, catalogParams)))(key, params);

  const [visible, setVisible] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chart = useResultChartState({
    rows: dataset.rows,
    columns: dataset.columns,
  });

  if (!chart.config || !chart.data || chart.data.points.length === 0) {
    return null;
  }

  return (
    <div className="ai-probe-chart-section" data-testid="ai-tool-result-chart" style={{ marginTop: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <Button
          size="small"
          type={visible ? 'primary' : 'default'}
          icon={<BarChartOutlined />}
          onClick={() => setVisible((prev) => !prev)}
        >
          {translate(visible ? 'ai_chat.tool_chart.action.hide' : 'ai_chat.tool_chart.action.show')}
        </Button>
        {visible ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <Segmented<ResultChartType>
              size="small"
              value={chart.config.type}
              onChange={chart.setType}
              options={RESULT_CHART_TYPES.map((type) => ({
                value: type,
                label: translate(`data_grid.chart.type.${type}`),
              }))}
            />
            <Select
              size="small"
              value={chart.config.x}
              onChange={chart.setX}
              popupMatchSelectWidth={false}
              style={{ minWidth: 96 }}
              options={chart.columns.map((col) => ({ value: col.name, label: col.name }))}
            />
            <Button
              size="small"
              icon={<DownloadOutlined />}
              onClick={() => {
                if (!exportResultChartAsSvg(containerRef.current, { darkMode })) {
                  void message.warning(translate('data_grid.chart.export.failed'));
                }
              }}
            >
              SVG
            </Button>
            <Button
              size="small"
              icon={<DownloadOutlined />}
              onClick={() => {
                void exportResultChartAsPng(containerRef.current, { darkMode }).then((ok) => {
                  if (!ok) void message.warning(translate('data_grid.chart.export.failed'));
                });
              }}
            >
              PNG
            </Button>
          </div>
        ) : null}
      </div>

      {visible ? (
        <div
          ref={containerRef}
          style={{
            marginTop: 8,
            height: 220,
            padding: '8px 6px 4px',
            borderRadius: 8,
            border: darkMode ? '1px solid rgba(255,255,255,0.1)' : '1px solid rgba(0,0,0,0.08)',
            background: darkMode ? 'rgba(17,24,39,0.55)' : 'rgba(255,255,255,0.88)',
          }}
        >
          <ResultChartCanvas
            type={chart.config.type}
            data={chart.data}
            darkMode={darkMode}
            translate={translate}
          />
        </div>
      ) : null}
    </div>
  );
};
