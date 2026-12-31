import { describe, expect, it } from 'vitest';
import {
  classifySqlColumnTypeForInList,
  formatEditorSelectionWithComma,
  formatSqlInListValue,
  isAlreadySingleQuotedSqlLiteral,
  isNumericSqlColumnType,
  joinValuesWithCommaForSql,
  splitEditorTextForCommaJoin,
} from './sqlCommaJoin';

describe('sqlCommaJoin', () => {
  it('classifies SQL column types across dialects and ClickHouse wrappers', () => {
    expect(classifySqlColumnTypeForInList('VARCHAR2(14 BYTE)')).toBe('string');
    expect(classifySqlColumnTypeForInList('nvarchar(64)')).toBe('string');
    expect(classifySqlColumnTypeForInList('TIMESTAMP(6) WITH TIME ZONE')).toBe('string');
    expect(classifySqlColumnTypeForInList('LowCardinality(Nullable(String))')).toBe('string');
    expect(classifySqlColumnTypeForInList('DATE')).toBe('string');

    expect(classifySqlColumnTypeForInList('BIGINT(20) UNSIGNED')).toBe('numeric');
    expect(classifySqlColumnTypeForInList('NUMBER(10, 2)')).toBe('numeric');
    expect(classifySqlColumnTypeForInList('DECIMAL(18,4)')).toBe('numeric');
    expect(classifySqlColumnTypeForInList('DOUBLE PRECISION')).toBe('numeric');
    expect(classifySqlColumnTypeForInList('Nullable(Int64)')).toBe('numeric');
    expect(classifySqlColumnTypeForInList('SimpleAggregateFunction(max, UInt64)')).toBe('numeric');
    expect(isNumericSqlColumnType('int4')).toBe(true);
    expect(isNumericSqlColumnType('varchar(20)')).toBe(false);

    expect(classifySqlColumnTypeForInList('BOOLEAN')).toBe('boolean');
    expect(classifySqlColumnTypeForInList('')).toBe('unknown');
    expect(classifySqlColumnTypeForInList(undefined)).toBe('unknown');
  });

  it('quotes pure-digit values when column type is string or temporal, and leaves numeric columns unquoted', () => {
    expect(formatSqlInListValue('20210329112409', { columnType: 'VARCHAR2(14 BYTE)', dbType: 'oracle' }))
      .toBe("'20210329112409'");
    expect(formatSqlInListValue('20210329112409', { columnType: 'NUMBER(18)', dbType: 'oracle' }))
      .toBe('20210329112409');
    expect(formatSqlInListValue(42, { columnType: 'bigint unsigned', dbType: 'mysql' }))
      .toBe('42');
    expect(formatSqlInListValue('not-a-num', { columnType: 'INT', dbType: 'mysql' }))
      .toBe("'not-a-num'");
    expect(formatSqlInListValue('true', { columnType: 'BOOLEAN', dbType: 'postgres' }))
      .toBe('true');
    expect(formatSqlInListValue('FALSE', { columnType: 'bool', dbType: 'mysql' }))
      .toBe('FALSE');
    expect(formatSqlInListValue('yes', { columnType: 'BOOLEAN', dbType: 'postgres' }))
      .toBe("'yes'");
    expect(formatSqlInListValue(null, { columnType: 'VARCHAR(32)' })).toBeNull();
    expect(formatSqlInListValue(undefined, { columnType: 'INT' })).toBeNull();
  });

  it('uses safe smart inference when column type is unknown', () => {
    expect(formatSqlInListValue('42')).toBe('42');
    expect(formatSqlInListValue('-3.14')).toBe('-3.14');
    expect(formatSqlInListValue('00123')).toBe("'00123'");
    expect(formatSqlInListValue('4E0012')).toBe("'4E0012'");
    expect(formatSqlInListValue('4D0415B280')).toBe("'4D0415B280'");
    expect(formatSqlInListValue("O'Brien", { dbType: 'postgres' })).toBe("'O''Brien'");
    expect(formatSqlInListValue("a\\b'c", { dbType: 'mysql' })).toBe("'a\\\\b''c'");
  });

  it('detects single-quoted SQL literals accurately without mistaking multi-item lists', () => {
    expect(isAlreadySingleQuotedSqlLiteral("'abc'")).toBe(true);
    expect(isAlreadySingleQuotedSqlLiteral("'O''Brien'")).toBe(true);
    expect(isAlreadySingleQuotedSqlLiteral("'a', 'b'")).toBe(false);
    expect(isAlreadySingleQuotedSqlLiteral("'a\\'b'", 'mysql')).toBe(true);
  });

  it('splits multiline, comma, tab, and whitespace selections while keeping quoted commas intact', () => {
    expect(splitEditorTextForCommaJoin('20210329112409\n20210329112522\n\n20210329113204\n'))
      .toEqual(['20210329112409', '20210329112522', '20210329113204']);
    expect(splitEditorTextForCommaJoin("'4D0415B280',\n'4D04160180',"))
      .toEqual(["'4D0415B280'", "'4D04160180'"]);
    expect(splitEditorTextForCommaJoin("'a, b', 'c'"))
      .toEqual(["'a, b'", "'c'"]);
    expect(splitEditorTextForCommaJoin('Hello World\nFoo Bar'))
      .toEqual(['Hello World', 'Foo Bar']);
    expect(splitEditorTextForCommaJoin('101\t102\t103')).toEqual(['101', '102', '103']);
    expect(splitEditorTextForCommaJoin('101 102 103')).toEqual(['101', '102', '103']);
    expect(splitEditorTextForCommaJoin("'foo bar' 'baz qux'"))
      .toEqual(["'foo bar'", "'baz qux'"]);
    expect(formatEditorSelectionWithComma("'foo bar' 'baz qux'", { columnType: 'VARCHAR(64)' }))
      .toBe("'foo bar', 'baz qux'");
  });

  it('is idempotent on already formatted IN lists and respects column types in editor formatting', () => {
    const rawLines = '20210329112409\n20210329112522\n20210329113204';
    const asVarchar = formatEditorSelectionWithComma(rawLines, {
      columnType: 'VARCHAR2(14 BYTE)',
      dbType: 'oracle',
    });
    expect(asVarchar).toBe("'20210329112409', '20210329112522', '20210329113204'");
    // Running again on already formatted list produces identical output.
    expect(formatEditorSelectionWithComma(asVarchar, {
      columnType: 'VARCHAR2(14 BYTE)',
      dbType: 'oracle',
    })).toBe(asVarchar);

    expect(formatEditorSelectionWithComma(rawLines, {
      columnType: 'BIGINT',
      dbType: 'mysql',
    })).toBe('20210329112409, 20210329112522, 20210329113204');
  });

  it('joins mixed-column values and skips nulls', () => {
    expect(joinValuesWithCommaForSql([
      { value: '20210329112409', columnType: 'VARCHAR2(14 BYTE)' },
      { value: null, columnType: 'VARCHAR2(14 BYTE)' },
      { value: 100, columnType: 'NUMBER' },
    ], { dbType: 'oracle' })).toBe("'20210329112409', 100");
  });
});
