import type { ParamTypes, SqlLanguage } from 'sql-formatter';

export type SqlFormatKeywordCase = 'upper' | 'lower';
export type SqlFormatStyle = 'datagrip' | 'standard';

export interface SqlFormatOptions {
  keywordCase: SqlFormatKeywordCase;
  style: SqlFormatStyle;
}

export const DEFAULT_SQL_FORMAT_STYLE: SqlFormatStyle = 'datagrip';

export const DEFAULT_SQL_FORMAT_OPTIONS: SqlFormatOptions = {
  keywordCase: 'upper',
  style: DEFAULT_SQL_FORMAT_STYLE,
};

export interface FormatSqlInput {
  language: SqlLanguage;
  keywordCase: SqlFormatKeywordCase;
  style: SqlFormatStyle;
  paramTypes?: ParamTypes;
}
