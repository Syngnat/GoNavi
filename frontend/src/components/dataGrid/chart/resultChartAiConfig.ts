import { requestWorkbenchAiOneShotText } from '../../../utils/workbenchAiOneShot';
import {
  RESULT_CHART_AGGREGATES,
  RESULT_CHART_SPLIT_TYPES,
  RESULT_CHART_TYPES,
  sanitizeResultChartConfig,
  suggestResultChartConfig,
  type ResultChartAggregate,
  type ResultChartColumn,
  type ResultChartConfig,
  type ResultChartType,
} from './resultChartModel';

// Matches English & CJK chart type keywords (直方图/分布, 饼图/占比/构成/比例, 散点/相关, 面积, 折线/趋势/走势, 柱状/排行/对比)
const detectChartTypeFromText = (lower: string): ResultChartType | undefined => {
  if (/(histogram|\u76f4\u65b9\u56fe|\u5206\u5e03)/iu.test(lower)) return 'histogram';
  if (/(pie|donut|\u997c\u56fe|\u5360\u6bd4|\u6784\u6210|\u6bd4\u4f8b)/iu.test(lower)) return 'pie';
  if (/(scatter|\u6563\u70b9|\u76f8\u5173)/iu.test(lower)) return 'scatter';
  if (/(area|\u9762\u79ef)/iu.test(lower)) return 'area';
  if (/(line|trend|\u6298\u7ebf|\u8d8b\u52bf|\u8d70\u52bf)/iu.test(lower)) return 'line';
  if (/(bar|column|\u67f1\u72b6|\u6392\u884c|\u5bf9\u6bd4)/iu.test(lower)) return 'bar';
  return undefined;
};

// Matches English & CJK aggregation keywords (平均/均值, 求和/总和/合计/总额/总量, 最大/峰值/最高, 最小/最低, 计数/数量/行数/次数/笔数)
const detectAggregateFromText = (lower: string): ResultChartAggregate | undefined => {
  if (/(avg|average|mean|\u5e73\u5747|\u5747\u503c)/iu.test(lower)) return 'avg';
  if (/(sum|total|\u6c42\u548c|\u603b\u548c|\u5408\u8ba1|\u603b\u989d|\u603b\u91cf)/iu.test(lower)) return 'sum';
  if (/(max|maximum|\u6700\u5927|\u5cf0\u503c|\u6700\u9ad8)/iu.test(lower)) return 'max';
  if (/(min|minimum|\u6700\u5c0f|\u6700\u4f4e)/iu.test(lower)) return 'min';
  if (/(count|\u8ba1\u6570|\u6570\u91cf|\u884c\u6570|\u6b21\u6570|\u7b14\u6570)/iu.test(lower)) return 'count';
  return undefined;
};

const matchMentionedColumns = (text: string, columns: ResultChartColumn[]): ResultChartColumn[] => {
  const lower = text.toLowerCase();
  return [...columns]
    .sort((a, b) => b.name.length - a.name.length)
    .filter((col) => lower.includes(col.name.toLowerCase()))
    .sort((a, b) => lower.indexOf(a.name.toLowerCase()) - lower.indexOf(b.name.toLowerCase()));
};

export const resolveHeuristicChartConfigFromPrompt = (
  prompt: string,
  columns: ResultChartColumn[],
  currentConfig: ResultChartConfig | null,
): ResultChartConfig | null => {
  const trimmed = String(prompt || '').trim();
  if (!trimmed || columns.length === 0) return null;
  const base = currentConfig ?? suggestResultChartConfig(columns);
  if (!base) return null;

  const lower = trimmed.toLowerCase();
  const detectedType = detectChartTypeFromText(lower);
  const detectedAgg = detectAggregateFromText(lower);
  const mentioned = matchMentionedColumns(trimmed, columns);
  if (!detectedType && !detectedAgg && mentioned.length === 0) {
    return null;
  }

  const nextType: ResultChartType = detectedType ?? base.type;
  const mentionedDims = mentioned.filter((col) => col.kind === 'time' || col.kind === 'category');
  const mentionedMeasures = mentioned.filter((col) => col.kind === 'number');

  if (nextType === 'histogram') {
    const histCol = mentionedMeasures[0]
      ?? columns.find((col) => col.name === base.x && col.kind === 'number')
      ?? columns.find((col) => col.kind === 'number');
    if (!histCol) return null;
    return sanitizeResultChartConfig({
      type: 'histogram',
      x: histCol.name,
      ys: [],
      aggregate: 'count',
    }, columns);
  }

  const nextX = nextType === 'scatter'
    ? (mentionedMeasures[0]?.name ?? base.x)
    : (mentionedDims[0]?.name ?? (mentioned[0] && mentioned[0].kind !== 'number' ? mentioned[0].name : base.x));

  const nextYs = nextType === 'scatter'
    ? (mentionedMeasures.slice(1).map((c) => c.name).filter((n) => n !== nextX))
    : mentionedMeasures.map((c) => c.name).filter((n) => n !== nextX);

  const splitCandidate = RESULT_CHART_SPLIT_TYPES.includes(nextType) && mentionedDims.length >= 2
    ? mentionedDims[1]?.name
    : base.splitBy;

  const candidate: ResultChartConfig = {
    type: nextType,
    x: nextX,
    ys: nextYs.length > 0 ? nextYs : base.ys.filter((y) => y !== nextX),
    aggregate: detectedAgg ?? (nextType === 'pie' && base.aggregate === 'none' ? 'sum' : base.aggregate),
    splitBy: splitCandidate && splitCandidate !== nextX ? splitCandidate : undefined,
  };
  return sanitizeResultChartConfig(candidate, columns);
};

const extractJsonObject = (raw: string): Record<string, unknown> | null => {
  const cleaned = String(raw || '').replace(/```(?:json)?/giu, '').replace(/```/gu, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
};

export const requestSmartResultChartConfig = async ({
  prompt,
  columns,
  currentConfig,
}: {
  prompt: string;
  columns: ResultChartColumn[];
  currentConfig: ResultChartConfig | null;
}): Promise<ResultChartConfig | null> => {
  const trimmed = String(prompt || '').trim();
  if (!trimmed || columns.length === 0) return null;

  const heuristic = resolveHeuristicChartConfigFromPrompt(trimmed, columns, currentConfig);

  try {
    const response = await requestWorkbenchAiOneShotText({
      requestPrefix: 'chart-config',
      systemPrompt: [
        'You map a natural-language chart request onto a GoNavi Recharts JSON configuration.',
        'Return ONLY a valid JSON object with fields:',
        '{"type":"bar|line|area|pie|scatter|histogram","x":"<column>","ys":["<numeric_column>"],"aggregate":"none|sum|avg|min|max|count","splitBy":"<optional_category_column>"}',
        'Use ONLY column names from the provided schema list. Do not output markdown fences or commentary.',
      ].join('\n'),
      userPrompt: JSON.stringify({
        availableColumns: columns.map((col) => ({ name: col.name, kind: col.kind })),
        currentConfig,
        request: trimmed,
      }),
      temperature: 0,
      maxTokens: 280,
    });
    if (response.ready && response.text) {
      const parsed = extractJsonObject(response.text);
      if (parsed) {
        const rawType = String(parsed.type || '') as ResultChartType;
        const rawAgg = String(parsed.aggregate || '') as ResultChartAggregate;
        const candidate: ResultChartConfig = {
          type: RESULT_CHART_TYPES.includes(rawType) ? rawType : (currentConfig?.type ?? 'bar'),
          x: String(parsed.x || currentConfig?.x || columns[0].name),
          ys: Array.isArray(parsed.ys) ? parsed.ys.map((item) => String(item)) : (currentConfig?.ys ?? []),
          aggregate: RESULT_CHART_AGGREGATES.includes(rawAgg) ? rawAgg : (currentConfig?.aggregate ?? 'sum'),
          splitBy: typeof parsed.splitBy === 'string' && parsed.splitBy.trim() ? parsed.splitBy.trim() : undefined,
        };
        const sanitized = sanitizeResultChartConfig(candidate, columns);
        if (sanitized) return sanitized;
      }
    }
  } catch {
    // Fall back to deterministic heuristic matcher when AI provider is offline or fails.
  }

  return heuristic;
};
