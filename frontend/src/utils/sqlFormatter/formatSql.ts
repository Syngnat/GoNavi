import { format } from 'sql-formatter';
import { formatSqlDataGrip } from './datagripSqlFormatter';
import type { FormatSqlInput } from './types';

export {
  DEFAULT_SQL_FORMAT_OPTIONS,
  DEFAULT_SQL_FORMAT_STYLE,
  type FormatSqlInput,
  type SqlFormatKeywordCase,
  type SqlFormatOptions,
  type SqlFormatStyle,
} from './types';

export const formatSql = (sourceSql: string, input: FormatSqlInput): string => {
  if (input.style === 'standard') {
    return format(sourceSql, {
      language: input.language,
      keywordCase: input.keywordCase,
      ...(input.paramTypes ? { paramTypes: input.paramTypes } : {}),
    });
  }
  return formatSqlDataGrip(sourceSql, {
    language: input.language,
    keywordCase: input.keywordCase,
  });
};
