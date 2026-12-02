import React from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  formatMessageTimelineAxisTime,
  formatMessageTimelineDateTime,
  messageTimelineDomain,
  messageTimelineFieldColor,
  messageTimelineRangeSpansDays,
  type MessageTimelineRange,
  type MessageTimelineSeries,
} from './messageQueueTimelineModel';

type Translate = (key: string, params?: Record<string, string | number>) => string;

export interface MessageQueueTimelineChartsProps {
  series: MessageTimelineSeries[];
  range: MessageTimelineRange;
  darkMode: boolean;
  t: Translate;
}

const compactNumber = new Intl.NumberFormat(undefined, {
  notation: 'compact',
  maximumFractionDigits: 2,
});
const fullNumber = new Intl.NumberFormat(undefined, {
  maximumSignificantDigits: 6,
});

const formatValue = (value: number): string => {
  if (!Number.isFinite(value)) return '-';
  const magnitude = Math.abs(value);
  if (magnitude !== 0 && (magnitude >= 100_000 || magnitude < 0.001)) {
    return compactNumber.format(value);
  }
  return fullNumber.format(value);
};

const constantValueDomain = (min: number, max: number): [number, number] | undefined => {
  if (min !== max) return undefined;
  if (min === 0) return [0, 1];
  const padding = Math.abs(min) * 0.1;
  return [min - padding, max + padding];
};

const chartTheme = (darkMode: boolean) => (darkMode ? {
  surface: '#1f1f1f',
  text: 'rgba(255, 255, 255, 0.86)',
  mutedText: 'rgba(255, 255, 255, 0.58)',
  grid: 'rgba(255, 255, 255, 0.08)',
} : {
  surface: '#ffffff',
  text: 'rgba(0, 0, 0, 0.85)',
  mutedText: 'rgba(0, 0, 0, 0.55)',
  grid: 'rgba(0, 0, 0, 0.08)',
});

export const MessageQueueTimelineCharts = ({
  series,
  range,
  darkMode,
  t,
}: MessageQueueTimelineChartsProps) => {
  const theme = chartTheme(darkMode);
  const domain = messageTimelineDomain(range);
  const includeDateOnAxis = messageTimelineRangeSpansDays(range);
  const axisTick = { fill: theme.mutedText, fontSize: 10 };
  const tooltipStyle = {
    background: theme.surface,
    border: `1px solid ${theme.grid}`,
    borderRadius: 7,
    color: theme.text,
    fontSize: 11,
  };

  return (
    <div className="gn-mq-timeline-charts">
      {series.map((item, index) => {
        const color = messageTimelineFieldColor(index, darkMode);
        const isLast = index === series.length - 1;
        return (
          <section
            key={item.field.id}
            className="gn-mq-timeline-chart-panel"
            aria-label={item.field.path}
          >
            <header className="gn-mq-timeline-chart-head">
              <span className="gn-mq-timeline-chart-rail" style={{ background: color }} />
              <strong title={item.field.label}>{item.field.label}</strong>
              <code title={item.field.path}>{item.field.path}</code>
              <span className="gn-mq-timeline-chart-stats">
                <span>{t('message_queue_workbench.timeline.stats.min', { value: formatValue(item.min) })}</span>
                <span>{t('message_queue_workbench.timeline.stats.max', { value: formatValue(item.max) })}</span>
                <span>{t('message_queue_workbench.timeline.stats.current', { value: formatValue(item.current) })}</span>
              </span>
            </header>
            <div className="gn-mq-timeline-chart-canvas">
              <ResponsiveContainer width="100%" height="100%" minHeight={118}>
                <LineChart
                  data={item.points}
                  margin={{ top: 7, right: 12, bottom: isLast ? 2 : 0, left: 0 }}
                  syncId="message-queue-timeline"
                  syncMethod="value"
                >
                  <CartesianGrid stroke={theme.grid} vertical={false} />
                  <XAxis
                    dataKey="timestamp"
                    type="number"
                    scale="time"
                    domain={domain}
                    allowDataOverflow
                    hide={!isLast}
                    tick={axisTick}
                    axisLine={false}
                    tickLine={false}
                    minTickGap={38}
                    tickFormatter={(value: number) => formatMessageTimelineAxisTime(Number(value), includeDateOnAxis)}
                  />
                  <YAxis
                    width={66}
                    domain={constantValueDomain(item.min, item.max) ?? ['auto', 'auto']}
                    tick={axisTick}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(value: number) => formatValue(Number(value))}
                  />
                  <Tooltip
                    isAnimationActive={false}
                    cursor={{ stroke: theme.mutedText, strokeDasharray: '3 3' }}
                    contentStyle={tooltipStyle}
                    labelStyle={{ color: theme.text, fontSize: 11 }}
                    itemStyle={{ color }}
                    labelFormatter={(value) => formatMessageTimelineDateTime(Number(value))}
                    formatter={(value) => formatValue(Number(value))}
                  />
                  <Line
                    type="linear"
                    dataKey="value"
                    name={item.field.label}
                    stroke={color}
                    strokeWidth={1.8}
                    dot={item.points.length <= 36 ? { r: 2.4, strokeWidth: 0, fill: color } : false}
                    activeDot={{ r: 4, stroke: theme.surface, strokeWidth: 2 }}
                    connectNulls
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </section>
        );
      })}
    </div>
  );
};
