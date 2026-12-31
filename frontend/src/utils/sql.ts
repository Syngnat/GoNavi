import { resolveSqlDialect } from './sqlDialectCore';
import { buildHivePageSQL } from './hivePagination';
import { buildOffsetLimitSelectSQL, buildRegistryPaginatedSelectSQL, resolveRegistryQuoting, usesRegistryFlatObjectNames } from './dataSourceRegistry/sqlBehavior';
import { splitQualifiedNameSegments, stripIdentifierQuotes } from './qualifiedName';
import { isElasticsearchFamilyType } from './elasticsearchFamily';
import { buildInterSystemsPaginatedSelectSQL, isInterSystemsDialect } from './intersystemsSql';
import { quoteInterSystemsIdent } from './intersystemsIdentifiers';

export type FilterValueSelection = {
  values: string[];
  includeNull?: boolean;
  includeEmpty?: boolean;
};

export type FilterCondition = {
  id?: number;
  enabled?: boolean;
  logic?: 'AND' | 'OR';
  column?: string;
  columnType?: string;
  op?: string;
  value?: string;
  value2?: string;
  valueSelection?: FilterValueSelection;
};

const normalizeIdentPart = (ident: string) => stripIdentifierQuotes(ident);

// 检查标识符是否需要引号（包含特殊字符或是保留字）
const needsQuote = (ident: string): boolean => {
  if (!ident) return false;
  // 如果包含特殊字符（非字母、数字、下划线）则需要引号
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(ident)) return true;
  // PostgreSQL 会将未加引号的标识符折叠为小写，含大写字母时必须加引号
  if (/[A-Z]/.test(ident)) return true;
  // 常见 SQL 保留字列表（简化版）
  const reserved = ['select', 'from', 'where', 'table', 'index', 'user', 'order', 'group', 'by', 'limit', 'offset', 'and', 'or', 'not', 'null', 'true', 'false', 'key', 'primary', 'foreign', 'references', 'default', 'constraint', 'create', 'drop', 'alter', 'insert', 'update', 'delete', 'set', 'values', 'into', 'join', 'left', 'right', 'inner', 'outer', 'on', 'as', 'is', 'in', 'like', 'between', 'case', 'when', 'then', 'else', 'end', 'having', 'distinct', 'all', 'any', 'exists', 'union', 'except', 'intersect'];
  return reserved.includes(ident.toLowerCase());
};

export const quoteIdentPart = (dbType: string, ident: string) =>
  quoteRawIdentPart(dbType, normalizeIdentPart(ident));

export const quoteRawIdentPart = (dbType: string, raw: string) => {
  if (!raw) return raw;
  const dbTypeLower = (dbType || '').toLowerCase();
  const registryQuoting = resolveRegistryQuoting(dbTypeLower);

  if (registryQuoting === 'backtick' || dbTypeLower === 'mysql' || dbTypeLower === 'goldendb' || dbTypeLower === 'mariadb' || dbTypeLower === 'oceanbase' || dbTypeLower === 'diros' || dbTypeLower === 'starrocks' || dbTypeLower === 'sphinx' || dbTypeLower === 'tdengine' || dbTypeLower === 'iotdb' || dbTypeLower === 'clickhouse') {
    return `\`${raw.replace(/`/g, '``')}\``;
  }

  // IRIS/Caché 的双引号只在服务端开启 DelimitedIds 时才是标识符定界符，关闭时被当成
  // 字符串字面量（`FROM "BDA_Store"` 报 LITERAL ('BDA_Store') found）。裸名在两种配置下
  // 都能解析且大小写不敏感，因此与 PostgreSQL 不同：只有无法裸写的名字才加引号。
  if (isInterSystemsDialect(dbTypeLower) && raw === raw.trim()) {
    return quoteInterSystemsIdent(raw);
  }

  // 对于 KingBase/PostgreSQL，只在必要时加引号
  if (registryQuoting === 'pg' || dbTypeLower === 'kingbase' || dbTypeLower === 'postgres' || dbTypeLower === 'opengauss' || dbTypeLower === 'gaussdb') {
    if (needsQuote(raw)) {
      return `"${raw.replace(/"/g, '""')}"`;
    }
    // 不加引号，保持原样（数据库会自动转小写处理）
    return raw;
  }

  // SQL Server 使用 [bracket] 标识符
  if (registryQuoting === 'bracket' || dbTypeLower === 'sqlserver' || dbTypeLower === 'mssql') {
    return `[${raw.replace(/]/g, ']]')}]`;
  }

  // 其他数据库默认加双引号
  return `"${raw.replace(/"/g, '""')}"`;
};

export const quoteQualifiedIdent = (dbType: string, ident: string) => {
  const raw = (ident || '').trim();
  if (!raw) return raw;
  const normalizedType = (dbType || '').trim().toLowerCase();
  if (['rocketmq', 'mqtt', 'kafka', 'rabbitmq', 'pulsar'].includes(normalizedType) || usesRegistryFlatObjectNames(normalizedType)) {
    return quoteIdentPart(dbType, raw);
  }
  const parts = splitQualifiedNameSegments(raw).filter(Boolean);
  if (parts.length === 0) return quoteIdentPart(dbType, raw);
  // IoTDB Tree SQL reserves the root node as a path keyword. Quoting it makes
  // an otherwise valid device query fail during parsing, while child nodes can
  // still be quoted to preserve special characters and reserved words.
  if (normalizedType === 'iotdb' && normalizeIdentPart(parts[0]).toLowerCase() === 'root') {
    return ['root', ...parts.slice(1).map((part) => quoteIdentPart(dbType, part))].join('.');
  }
  if (parts.length === 1 && parts[0] === normalizeIdentPart(raw)) return quoteIdentPart(dbType, raw);
  return parts.map((part) => quoteIdentPart(dbType, part)).join('.');
};

export const escapeLiteral = (val: string) => (val || '').replace(/'/g, "''");

const BACKSLASH_ESCAPE_LITERAL_DIALECTS = new Set([
  'mysql', 'mariadb', 'oceanbase', 'diros', 'starrocks', 'clickhouse', 'hive',
]);

export const isBackslashEscapeDialect = (dbType: string): boolean => (
  BACKSLASH_ESCAPE_LITERAL_DIALECTS.has(resolveSqlDialect(dbType))
);

export const escapeSqlStringLiteral = (dbType: string, val: string): string => {
  const raw = String(val || '');
  const escapedBackslash = isBackslashEscapeDialect(dbType) ? raw.replace(/\\/g, '\\\\') : raw;
  return escapeLiteral(escapedBackslash);
};

type SortInfoItem = {
  columnKey?: string;
  order?: string;
  enabled?: boolean;
};

type SortInfo = SortInfoItem | SortInfoItem[] | null | undefined;

// 为排序查询按库类型注入 sort_buffer 提升参数（仅影响当前语句）。
// MySQL: 使用 Optimizer Hint `SET_VAR`。
// MariaDB: 使用 `SET STATEMENT ... FOR` 包装当前查询。
export const withSortBufferTuningSQL = (
  dbType: string,
  sql: string,
  sortBufferBytes: number,
) => {
  const rawSql = String(sql || '');
  const trimmed = rawSql.trim();
  if (!trimmed) return rawSql;
  if (!/^select\b/i.test(trimmed)) return rawSql;

  const normalizedType = String(dbType || '').trim().toLowerCase();
  const bytes = Math.max(256 * 1024, Math.floor(Number(sortBufferBytes) || 0));
  if (normalizedType === 'mysql') {
    return rawSql.replace(
      /^\s*select\b/i,
      (matched) => `${matched} /*+ SET_VAR(sort_buffer_size=${bytes}) */`,
    );
  }
  if (normalizedType === 'mariadb') {
    return `SET STATEMENT sort_buffer_size=${bytes} FOR ${rawSql}`;
  }
  return rawSql;
};

/** 将 SortInfo（单字段或多字段）标准化为 SortInfoItem 数组 */
const normalizeSortInfoItems = (sortInfo: SortInfo): SortInfoItem[] => {
  if (!sortInfo) return [];
  if (Array.isArray(sortInfo)) return sortInfo;
  return [sortInfo];
};

/** 判断 SortInfo 中是否存在至少一个有效排序 */
export const hasExplicitSort = (sortInfo: SortInfo): boolean => {
  const items = normalizeSortInfoItems(sortInfo);
  return items.some(item => {
    if (item?.enabled === false) return false;
    const col = String(item?.columnKey || '').trim();
    const order = String(item?.order || '');
    return !!col && (order === 'ascend' || order === 'descend');
  });
};

export const buildOrderBySQL = (
  dbType: string,
  sortInfo: SortInfo,
  fallbackColumns: string[] = [],
) => {
  const dbTypeLower = String(dbType || '').trim().toLowerCase();
  const isElasticsearch = isElasticsearchFamilyType(dbTypeLower);
  const items = normalizeSortInfoItems(sortInfo);
  const seen = new Set<string>();
  const sortParts: string[] = [];

  for (const item of items) {
    if (item?.enabled === false) continue;
    const sortColumn = normalizeIdentPart(String(item?.columnKey || ''));
    const sortOrder = String(item?.order || '');
    const direction = sortOrder === 'ascend' ? 'ASC' : sortOrder === 'descend' ? 'DESC' : '';
    // Elasticsearch reserves _id for document lookup and disables its fielddata by default.
    // Ignore stale or user-selected _id sort state instead of issuing a request that ES rejects.
    if (isElasticsearch && sortColumn.toLowerCase() === '_id') continue;
    if (sortColumn && direction) {
      const key = sortColumn.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        sortParts.push(`${quoteIdentPart(dbType, sortColumn)} ${direction}`);
      }
    }
  }

  if (sortParts.length > 0) {
    return ` ORDER BY ${sortParts.join(', ')}`;
  }

  // 部分数据源在无显式排序需求时强制 ORDER BY（即使按主键）会显著放大大表预览成本：
  // MySQL/MariaDB 可能触发 filesort 和 sort memory 错误，DuckDB 大文件可能被排序拖到连接超时；
  // Elasticsearch 的文档定位列 _id 默认禁止 fielddata，按它排序会让普通索引预览直接返回 HTTP 400。
  // 因此仅在用户主动点击排序时下发 ORDER BY，默认分页查询不加兜底排序。
  if (dbTypeLower === 'mysql' || dbTypeLower === 'goldendb' || dbTypeLower === 'mariadb' || dbTypeLower === 'oceanbase' || dbTypeLower === 'diros' || dbTypeLower === 'starrocks' || dbTypeLower === 'duckdb' || isElasticsearch) {
    return '';
  }

  const stableColumns = (fallbackColumns || [])
    .map((col) => normalizeIdentPart(String(col || '')))
    .filter((col) => {
      if (!col) return false;
      const key = col.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  if (stableColumns.length > 0) {
    const parts = stableColumns.map((col) => `${quoteIdentPart(dbType, col)} ASC`);
    return ` ORDER BY ${parts.join(', ')}`;
  }

  return '';
};

const splitOrderByParts = (body: string): string[] => {
  const text = String(body || '');
  const parts: string[] = [];
  let start = 0;
  let parenDepth = 0;
  let closingQuote = '';

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = i + 1 < text.length ? text[i + 1] : '';

    if (closingQuote) {
      if (ch === closingQuote) {
        if (next === closingQuote) i++;
        else closingQuote = '';
      }
      continue;
    }

    if (ch === "'" || ch === '"' || ch === '`' || ch === '[') {
      closingQuote = ch === '[' ? ']' : ch;
      continue;
    }
    if (ch === '(') {
      parenDepth++;
      continue;
    }
    if (ch === ')') {
      if (parenDepth > 0) parenDepth--;
      continue;
    }
    if (ch === ',' && parenDepth === 0) {
      const part = text.slice(start, i).trim();
      if (part) parts.push(part);
      start = i + 1;
    }
  }

  const tail = text.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
};

export const reverseOrderBySQL = (orderBySQL: string): string => {
  const raw = String(orderBySQL || '').trim();
  if (!raw) return '';
  const body = raw.replace(/^order\s+by\s+/i, '').trim();
  if (!body) return '';

  const parts = splitOrderByParts(body)
    .map((part) => {
      if (/\s+asc$/i.test(part)) return part.replace(/\s+asc$/i, ' DESC');
      if (/\s+desc$/i.test(part)) return part.replace(/\s+desc$/i, ' ASC');
      return `${part} DESC`;
    })
    .filter(Boolean);
  if (parts.length === 0) return '';
  return ` ORDER BY ${parts.join(', ')}`;
};

const addSqlServerTopLimit = (sql: string, limit: number): string => {
  const text = String(sql || '').trim();
  if (!text) return text;
  if (/^\s*select\s+(?:distinct\s+)?top\b/i.test(text)) {
    return text;
  }
  return text.replace(
    /^(\s*select\b)(\s+distinct\b)?/i,
    (_match, selectKeyword: string, distinctKeyword = '') => `${selectKeyword}${distinctKeyword} TOP ${limit}`,
  );
};

export const splitTrailingIsolationClause = (sql: string): { main: string; tail: string } => {
  const text = String(sql || '').trim();
  const match = text.match(/^(.*?)(\s+WITH\s+(?:UR|CS|RS|RR))\s*$/is);
  if (!match) return { main: text, tail: '' };
  const clauseStart = match[1].length;
  const currentLine = text.slice(text.lastIndexOf('\n', clauseStart - 1) + 1, clauseStart);
  if (/(?:--|#)[^\r\n]*$/u.test(currentLine)) return { main: text, tail: '' };
  return {
    main: match[1].trimEnd(),
    tail: match[2],
  };
};

const buildSqlServerPaginatedSelectSQL = (
  base: string,
  orderBy: string,
  limit: number,
  offset: number,
): string => {
  if (offset <= 0) {
    return `${addSqlServerTopLimit(base, limit)}${orderBy}`;
  }

  const effectiveOrderBy = orderBy.trim();
  if (effectiveOrderBy) {
    const reverseOrderBy = reverseOrderBySQL(effectiveOrderBy);
    if (reverseOrderBy) {
      const upperBound = offset + limit;
      return `SELECT * FROM (SELECT TOP ${limit} * FROM (SELECT TOP ${upperBound} * FROM (${base}) AS [__gonavi_page_base__] ${effectiveOrderBy}) AS [__gonavi_page_window__] ${reverseOrderBy}) AS [__gonavi_page_slice__] ${effectiveOrderBy}`;
    }
  }

  const rowNumberOrderBy = effectiveOrderBy || 'ORDER BY (SELECT NULL)';
  const upperBound = offset + limit;
  return `SELECT * FROM (SELECT [__gonavi_page__].*, ROW_NUMBER() OVER (${rowNumberOrderBy}) AS [__gonavi_rn__] FROM (${base}) AS [__gonavi_page__]) AS [__gonavi_page_result__] WHERE [__gonavi_rn__] > ${offset} AND [__gonavi_rn__] <= ${upperBound} ORDER BY [__gonavi_rn__]`;
};

export const buildPaginatedSelectSQL = (
  dbType: string,
  baseSql: string,
  orderBySQL: string,
  limit: number,
  offset: number,
  columns?: readonly string[],
) => {
  const normalizedType = String(dbType || '').trim().toLowerCase();
  const safeLimit = Math.max(0, Math.floor(Number(limit) || 0));
  const safeOffset = Math.max(0, Math.floor(Number(offset) || 0));
  const base = String(baseSql || '').trim();
  const orderBy = String(orderBySQL || '');

  if (!base || safeLimit <= 0) {
    return `${base}${orderBy}`;
  }
  if (normalizedType === 'hive') return buildHivePageSQL(base, orderBy, safeLimit, safeOffset, columns);
  if (isInterSystemsDialect(normalizedType)) {
    return buildInterSystemsPaginatedSelectSQL(base, orderBy, safeLimit, safeOffset);
  }
  const registrySql = buildRegistryPaginatedSelectSQL(normalizedType, base, orderBy, safeLimit, safeOffset);
  if (registrySql !== undefined) return registrySql;

  switch (normalizedType) {
    case 'oracle': {
      const orderedSql = `${base}${orderBy}`;
      const upperBound = safeOffset + safeLimit;
      if (safeOffset <= 0) {
        return `SELECT * FROM (${orderedSql}) WHERE ROWNUM <= ${upperBound}`;
      }
      return `SELECT * FROM (SELECT "__gonavi_page__".*, ROWNUM "__gonavi_rn__" FROM (${orderedSql}) "__gonavi_page__" WHERE ROWNUM <= ${upperBound}) WHERE "__gonavi_rn__" > ${safeOffset}`;
    }
    case 'dameng': {
      // WITH UR/CS/RS/RR is a terminal isolation clause in Dameng DB2
      // compatibility mode. Keep it after native LIMIT/OFFSET; appending the
      // limit after WITH UR is rejected. Native pagination also avoids
      // wrapping JOIN results whose duplicate column names are ambiguous in a
      // derived table.
      const statement = splitTrailingIsolationClause(base);
      return `${statement.main}${orderBy} LIMIT ${safeLimit} OFFSET ${safeOffset}${statement.tail}`;
    }
    case 'sqlserver':
    case 'mssql': {
      return buildSqlServerPaginatedSelectSQL(base, orderBy, safeLimit, safeOffset);
    }
    case 'trino':
      // 查询结果翻页按方言拼装，借用 Trino 方言的 Presto 也走这里。
      return buildOffsetLimitSelectSQL(base, orderBy, safeLimit, safeOffset);
    default:
      return `${base}${orderBy} LIMIT ${safeLimit} OFFSET ${safeOffset}`;
  }
};

export const parseListValues = (val: string) => {
  const raw = (val || '').trim();
  if (!raw) return [];
  return raw
    .split(/[\n,，]+/)
    .map(s => s.trim())
    .filter(Boolean);
};

const normalizeConditionLogic = (logic: unknown): 'AND' | 'OR' => {
  return String(logic || '').trim().toUpperCase() === 'OR' ? 'OR' : 'AND';
};

// 不向自定义查询语言或不支持 ESCAPE 的方言附加 SQL 子句。
const LIKE_ESCAPE_DIALECTS = new Set([
  'sqlite', 'duckdb', 'mysql', 'mariadb', 'oceanbase', 'postgres', 'kingbase',
  'highgo', 'vastbase', 'opengauss', 'gaussdb', 'oracle', 'dameng', 'sqlserver', 'trino',
]);

const buildTextFilterPattern = (dbType: string, op: string, value: string): string => {
  const dialect = resolveSqlDialect(dbType);
  const prefix = op.endsWith('STARTS_WITH') ? '' : '%';
  const suffix = op.endsWith('ENDS_WITH') ? '' : '%';
  const needsEscape = LIKE_ESCAPE_DIALECTS.has(dialect)
    && (/[%_\\]/.test(value) || (dialect === 'sqlserver' && value.includes('[')));
  if (!needsEscape) return `'${prefix}${escapeSqlStringLiteral(dbType, value)}${suffix}'`;

  // Only escape user input while preserving the surrounding operator wildcards.
  const special = dialect === 'sqlserver' ? /[!%_\[]/g : /[!%_]/g;
  const literal = value.replace(special, '!$&');
  return `'${prefix}${escapeSqlStringLiteral(dbType, literal)}${suffix}' ESCAPE '!'`;
};

const STRICT_TYPED_LITERAL_DIALECTS = new Set(['clickhouse', 'trino', 'presto']);

const formatTypedValueSelectionLiteral = (
  dbType: string,
  item: string,
  columnType?: string,
): string => {
  const dialect = resolveSqlDialect(dbType);
  const normalizedType = String(columnType || '').trim().toLowerCase()
    .replace(/^(?:nullable|lowcardinality)\((.+)\)$/, '$1')
    .replace(/\(.*/, '')
    .trim();
  const trimmed = item.trim();

  if (normalizedType && STRICT_TYPED_LITERAL_DIALECTS.has(dialect)) {
    const isNumericType = /(?:^int|int\d*$|^uint|bigint|smallint|tinyint|integer|decimal|numeric|float|double|real)/.test(normalizedType);
    if (isNumericType && /^[+-]?\d+(?:\.\d+)?$/.test(trimmed)) {
      return trimmed;
    }
    if ((normalizedType === 'bool' || normalizedType === 'boolean') && /^(?:true|false)$/i.test(trimmed)) {
      return trimmed.toUpperCase();
    }
  }

  if (normalizedType && (dialect === 'oracle' || dialect === 'yashandb' || STRICT_TYPED_LITERAL_DIALECTS.has(dialect))) {
    if (normalizedType === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return `DATE '${trimmed}'`;
    }
    if (normalizedType.includes('timestamp') && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(trimmed)) {
      return `TIMESTAMP '${trimmed.replace('T', ' ')}'`;
    }
  }

  return `'${escapeSqlStringLiteral(dbType, item)}'`;
};

export interface BuildWhereSqlOptions {
  columnTypes?: Record<string, string>;
}

export const buildWhereSQL = (
  dbType: string,
  conditions: FilterCondition[],
  options?: BuildWhereSqlOptions,
) => {
  const whereParts: Array<{ expr: string; logic: 'AND' | 'OR' }> = [];
  const dialect = resolveSqlDialect(dbType);
  const treatsEmptyAsNull = dialect === 'oracle' || dialect === 'yashandb';

  (conditions || []).forEach((cond) => {
    if (cond?.enabled === false) return;

    const op = (cond?.op || '').trim();
    const column = cond?.column || '';
    const value = (cond?.value ?? '').toString();
    const value2 = (cond?.value2 ?? '').toString();
    const logic = normalizeConditionLogic(cond?.logic);

    const appendWherePart = (expr: string) => {
      const normalizedExpr = String(expr || '').trim();
      if (!normalizedExpr) return;
      whereParts.push({ expr: normalizedExpr, logic });
    };

    if (op === 'CUSTOM') {
      const expr = value.trim();
      if (expr) appendWherePart(`(${expr})`);
      return;
    }

    if (!column) return;

    // 筛选列来自元数据，首尾空格和引号都是列名的一部分。
    const col = quoteRawIdentPart(dbType, column);
    const columnType = options?.columnTypes?.[column]
      ?? options?.columnTypes?.[column.toLowerCase()]
      ?? cond?.columnType;
    const valueSelection = cond?.valueSelection;
    if (valueSelection) {
      const selectedValues = Array.from(new Set((valueSelection.values || []).map((item) => String(item))));
      const includeNull = Boolean(valueSelection.includeNull || (treatsEmptyAsNull && valueSelection.includeEmpty));
      const includeEmpty = Boolean(!treatsEmptyAsNull && valueSelection.includeEmpty);
      if (op === 'NOT_IN') {
        const exclusionParts: string[] = [];
        if (selectedValues.length > 0) {
          const quotedList = selectedValues
            .map((item) => formatTypedValueSelectionLiteral(dbType, item, columnType))
            .join(', ');
          // SQL 中 NULL NOT IN (...) 为 UNKNOWN；未勾选排除 NULL 时需显式保留 NULL 行。
          exclusionParts.push(
            includeNull
              ? `${col} NOT IN (${quotedList})`
              : `(${col} IS NULL OR ${col} NOT IN (${quotedList}))`,
          );
        }
        if (includeNull) exclusionParts.push(`${col} IS NOT NULL`);
        if (includeEmpty) {
          exclusionParts.push(
            includeNull
              ? `${col} <> ''`
              : `(${col} IS NULL OR ${col} <> '')`,
          );
        }
        if (exclusionParts.length === 0) return;
        appendWherePart(exclusionParts.length === 1 ? exclusionParts[0] : `(${exclusionParts.join(' AND ')})`);
        return;
      }
      const selectionParts: string[] = [];
      if (selectedValues.length > 0) {
        const quotedList = selectedValues
          .map((item) => formatTypedValueSelectionLiteral(dbType, item, columnType))
          .join(', ');
        selectionParts.push(`${col} IN (${quotedList})`);
      }
      if (includeNull) selectionParts.push(`${col} IS NULL`);
      if (includeEmpty) selectionParts.push(`${col} = ''`);
      if (selectionParts.length === 0) return;
      appendWherePart(selectionParts.length === 1 ? selectionParts[0] : `(${selectionParts.join(' OR ')})`);
      return;
    }

    switch (op) {
      case 'IS_NULL':
        appendWherePart(`${col} IS NULL`);
        return;
      case 'IS_NOT_NULL':
        appendWherePart(`${col} IS NOT NULL`);
        return;
      case 'IS_EMPTY':
        // 兼容：空值通常理解为 NULL 或空字符串
        appendWherePart(treatsEmptyAsNull ? `${col} IS NULL` : `(${col} IS NULL OR ${col} = '')`);
        return;
      case 'IS_NOT_EMPTY':
        appendWherePart(treatsEmptyAsNull ? `${col} IS NOT NULL` : `(${col} IS NOT NULL AND ${col} <> '')`);
        return;
      case 'BETWEEN': {
        const v1 = value.trim();
        const v2 = value2.trim();
        if (!v1 || !v2) return;
        appendWherePart(`${col} BETWEEN '${escapeSqlStringLiteral(dbType, v1)}' AND '${escapeSqlStringLiteral(dbType, v2)}'`);
        return;
      }
      case 'NOT_BETWEEN': {
        const v1 = value.trim();
        const v2 = value2.trim();
        if (!v1 || !v2) return;
        appendWherePart(`${col} NOT BETWEEN '${escapeSqlStringLiteral(dbType, v1)}' AND '${escapeSqlStringLiteral(dbType, v2)}'`);
        return;
      }
      case 'IN': {
        const items = parseListValues(value);
        if (items.length === 0) return;
        const list = items.map(v => `'${escapeSqlStringLiteral(dbType, v)}'`).join(', ');
        appendWherePart(`${col} IN (${list})`);
        return;
      }
      case 'NOT_IN': {
        const items = parseListValues(value);
        if (items.length === 0) return;
        const list = items.map(v => `'${escapeSqlStringLiteral(dbType, v)}'`).join(', ');
        appendWherePart(`${col} NOT IN (${list})`);
        return;
      }
      case 'CONTAINS':
      case 'NOT_CONTAINS':
      case 'STARTS_WITH':
      case 'NOT_STARTS_WITH':
      case 'ENDS_WITH':
      case 'NOT_ENDS_WITH': {
        const v = value.trim();
        if (!v) return;
        const operator = op.startsWith('NOT_') ? 'NOT LIKE' : 'LIKE';
        appendWherePart(`${col} ${operator} ${buildTextFilterPattern(dbType, op, v)}`);
        return;
      }
      case '=':
      case '!=':
      case '<':
      case '<=':
      case '>':
      case '>=': {
        const v = value.trim();
        if (!v) return;
        appendWherePart(`${col} ${op} '${escapeSqlStringLiteral(dbType, v)}'`);
        return;
      }
      default: {
        // 兼容旧值：LIKE
        if (op.toUpperCase() === 'LIKE') {
          const v = value.trim();
          if (!v) return;
          appendWherePart(`${col} LIKE ${buildTextFilterPattern(dbType, op, v)}`);
          return;
        }

        const v = value.trim();
        if (!v) return;
        appendWherePart(`${col} ${op} '${escapeSqlStringLiteral(dbType, v)}'`);
      }
    }
  });

  if (whereParts.length === 0) return '';

  let whereExpr = `(${whereParts[0].expr})`;
  for (let i = 1; i < whereParts.length; i++) {
    const part = whereParts[i];
    whereExpr = `(${whereExpr} ${part.logic} (${part.expr}))`;
  }
  return `WHERE ${whereExpr}`;
};
