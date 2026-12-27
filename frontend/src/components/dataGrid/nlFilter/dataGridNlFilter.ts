import { requestWorkbenchAiOneShotText } from '../../../utils/workbenchAiOneShot';

const FORBIDDEN_WHERE_TOKEN_RE = /\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|GRANT|REVOKE|EXEC|EXECUTE|INTO\s+OUTFILE)\b/iu;

export const sanitizeGeneratedWherePredicate = (raw: string, dbType: string): string => {
  let text = String(raw || '')
    .replace(/```(?:sql|json)?/giu, '')
    .replace(/```/gu, '')
    .trim();
  if (!text) return '';

  if (String(dbType || '').toLowerCase() === 'mongodb') {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0 || end <= start) return '';
    const slice = text.slice(start, end + 1);
    try {
      const parsed = JSON.parse(slice);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? JSON.stringify(parsed) : '';
    } catch {
      return '';
    }
  }

  text = text.replace(/^WHERE\s+/iu, '').replace(/;+\s*$/gu, '').trim();
  if (!text || text.includes(';') || FORBIDDEN_WHERE_TOKEN_RE.test(text)) {
    return '';
  }
  return text;
};

const buildRecentDaysClause = (col: string, days: number, dbType: string): string => {
  const lower = String(dbType || '').toLowerCase();
  if (lower.includes('postgres') || lower.includes('kingbase') || lower.includes('highgo') || lower.includes('vastbase')) {
    return `${col} >= NOW() - INTERVAL '${days} days'`;
  }
  if (lower === 'sqlite') {
    return `${col} >= datetime('now', '-${days} days')`;
  }
  if (lower === 'duckdb') {
    return `${col} >= CURRENT_TIMESTAMP - INTERVAL '${days} days'`;
  }
  if (lower === 'mssql' || lower === 'sqlserver') {
    return `${col} >= DATEADD(day, -${days}, GETDATE())`;
  }
  if (lower === 'oracle' || lower === 'dm' || lower === 'dameng') {
    return `${col} >= SYSDATE - ${days}`;
  }
  if (lower === 'clickhouse') {
    return `${col} >= now() - INTERVAL ${days} DAY`;
  }
  return `${col} >= DATE_SUB(NOW(), INTERVAL ${days} DAY)`;
};

const findMatchingColumn = (segment: string, columns: string[]): string | undefined => {
  const lower = segment.toLowerCase();
  return [...columns]
    .sort((a, b) => b.length - a.length)
    .find((col) => lower.includes(col.toLowerCase()));
};

const findLikelyDateColumn = (columns: string[]): string | undefined => (
  columns.find((col) => /(?:^|_)(?:created|updated|deleted|time|date|at|timestamp|day)(?:_|$)|(?:Time|Date|At)$/u.test(col))
);

export const buildHeuristicWhereFromPrompt = (
  prompt: string,
  dbType: string,
  columns: string[],
): string => {
  const trimmed = String(prompt || '').trim();
  if (!trimmed || columns.length === 0) return '';

  if (String(dbType || '').toLowerCase() === 'mongodb') {
    const col = findMatchingColumn(trimmed, columns) || columns[0];
    // Matches '>' or '大于'
    const gtMatch = trimmed.match(/(?:>|\u5927\u4e8e)\s*(-?\d+(?:\.\d+)?)/iu);
    if (gtMatch) return JSON.stringify({ [col]: { $gt: Number(gtMatch[1]) } });
    // Matches '不为空' / 'is not null'
    if (/(\u4e0d\u4e3a\u7a7a|is\s+not\s+null|not\s+empty)/iu.test(trimmed)) {
      return JSON.stringify({ [col]: { $nin: [null, ''] } });
    }
    return '';
  }

  // Split on conjunctions (并且 / 而且 / 同时 / 且 / and / comma)
  const parts = trimmed
    .split(/\s*(?:\u5e76\u4e14|\u800c\u4e14|\u540c\u65f6|\u4e14|\band\b|,|\uff0c)\s*/iu)
    .map((s) => s.trim())
    .filter(Boolean);

  const clauses: string[] = [];
  for (const seg of parts) {
    // Matches '近/最近/过去/last N 天/days'
    const recentMatch = seg.match(/(?:\u8fd1|\u6700\u8fd1|\u8fc7\u53bb|last)\s*(\d+)\s*(?:\u5929|days?)/iu);
    if (recentMatch) {
      const dateCol = findMatchingColumn(seg, columns) ?? findLikelyDateColumn(columns);
      if (dateCol) {
        clauses.push(buildRecentDaysClause(dateCol, Math.max(1, Number(recentMatch[1])), dbType));
      }
    }

    const col = findMatchingColumn(seg, columns);
    if (!col) continue;

    if (/(\u4e0d\u4e3a\u7a7a|\u975e\u7a7a|is\s+not\s+null|not\s+null|not\s+empty)/iu.test(seg)) {
      clauses.push(`${col} IS NOT NULL`);
      continue;
    }
    if (/(\u4e3a\u7a7a|is\s+null)/iu.test(seg)) {
      clauses.push(`${col} IS NULL`);
      continue;
    }
    const gteMatch = seg.match(/(?:>=|\u5927\u4e8e\u7b49\u4e8e|\u4e0d\u5c11\u4e8e|\u4e0d\u5c0f\u4e8e|at\s+least)\s*(-?\d+(?:\.\d+)?)/iu);
    if (gteMatch) {
      clauses.push(`${col} >= ${gteMatch[1]}`);
      continue;
    }
    const lteMatch = seg.match(/(?:<=|\u5c0f\u4e8e\u7b49\u4e8e|\u4e0d\u8d85\u8fc7|\u4e0d\u5927\u4e8e|at\s+most)\s*(-?\d+(?:\.\d+)?)/iu);
    if (lteMatch) {
      clauses.push(`${col} <= ${lteMatch[1]}`);
      continue;
    }
    const gtMatch = seg.match(/(?:>|\u5927\u4e8e|\u8d85\u8fc7|\u9ad8\u4e8e|greater\s+than)\s*(-?\d+(?:\.\d+)?)/iu);
    if (gtMatch) {
      clauses.push(`${col} > ${gtMatch[1]}`);
      continue;
    }
    const ltMatch = seg.match(/(?:<|\u5c0f\u4e8e|\u4f4e\u4e8e|less\s+than)\s*(-?\d+(?:\.\d+)?)/iu);
    if (ltMatch) {
      clauses.push(`${col} < ${ltMatch[1]}`);
      continue;
    }
    const containsMatch = seg.match(/(?:\u5305\u542b|\u542b\u6709|contains?|like)\s*['"]?([^\s'",\uff0c]+)['"]?/iu);
    if (containsMatch) {
      const escaped = containsMatch[1].replace(/'/gu, "''");
      clauses.push(`${col} LIKE '%${escaped}%'`);
      continue;
    }
    const eqMatch = seg.match(/(?:=|\u7b49\u4e8e|\u4e3a|is)\s*['"]?([a-zA-Z0-9_@.-]+)['"]?/iu);
    if (eqMatch && !/^(null|not)$/iu.test(eqMatch[1])) {
      const val = /^-?\d+(?:\.\d+)?$/u.test(eqMatch[1]) ? eqMatch[1] : `'${eqMatch[1].replace(/'/gu, "''")}'`;
      clauses.push(`${col} = ${val}`);
    }
  }

  return sanitizeGeneratedWherePredicate(Array.from(new Set(clauses)).join(' AND '), dbType);
};

export const requestDataGridNaturalLanguageWhere = async ({
  prompt,
  dbType,
  columns,
  currentWhere,
}: {
  prompt: string;
  dbType: string;
  columns: string[];
  currentWhere?: string;
}): Promise<string> => {
  const trimmed = String(prompt || '').trim();
  if (!trimmed) return '';
  const heuristic = buildHeuristicWhereFromPrompt(trimmed, dbType, columns);

  try {
    const isMongo = String(dbType || '').toLowerCase() === 'mongodb';
    const response = await requestWorkbenchAiOneShotText({
      requestPrefix: 'datagrid-nl-where',
      systemPrompt: isMongo
        ? 'Translate the natural-language row filter into a single MongoDB JSON filter object using ONLY the provided field names. Return ONLY valid JSON without markdown fences.'
        : [
          `Translate the natural-language row filter into a single ${dbType || 'SQL'} WHERE predicate expression.`,
          'Use ONLY column names from the provided list.',
          'Do NOT include the leading keyword WHERE, semicolons, SELECT/UPDATE/DELETE, or markdown code fences.',
        ].join('\n'),
      userPrompt: JSON.stringify({
        dialect: dbType || 'sql',
        columns,
        existingCondition: currentWhere || '',
        request: trimmed,
      }),
      temperature: 0,
      maxTokens: 240,
    });
    if (response.ready && response.text) {
      const sanitized = sanitizeGeneratedWherePredicate(response.text, dbType);
      if (sanitized) return sanitized;
    }
  } catch {
    // Fall back to deterministic heuristic filter builder when AI service is unavailable.
  }

  return heuristic;
};
