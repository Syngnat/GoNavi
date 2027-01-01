import { describe, expect, it } from 'vitest';

import { buildOrderBySQL, buildPaginatedSelectSQL, buildWhereSQL, quoteIdentPart, quoteQualifiedIdent, reverseOrderBySQL, splitTrailingIsolationClause } from './sql';

describe('buildOrderBySQL', () => {
  it('does not sort Elasticsearch table previews by the _id fallback column', () => {
    expect(buildOrderBySQL('elasticsearch', [], ['_id'])).toBe('');
  });

  it('ignores an explicit Elasticsearch _id sort while keeping sortable fields', () => {
    expect(buildOrderBySQL('elasticsearch', [
      { columnKey: '_id', order: 'descend' },
      { columnKey: 'created_at', order: 'ascend' },
    ])).toBe(' ORDER BY "created_at" ASC');
  });

  it('does not add fallback ORDER BY for DuckDB without explicit sort', () => {
    expect(buildOrderBySQL('duckdb', [], ['ID'])).toBe('');
  });

  it('keeps explicit DuckDB sort', () => {
    expect(buildOrderBySQL('duckdb', { columnKey: 'ID', order: 'descend' }, ['NAME'])).toBe(' ORDER BY "ID" DESC');
  });
});

describe('buildWhereSQL', () => {
  it.each([
    ['CONTAINS', "LIKE '%!_%'"],
    ['NOT_CONTAINS', "NOT LIKE '%!_%'"],
    ['STARTS_WITH', "LIKE '!_%'"],
    ['NOT_STARTS_WITH', "NOT LIKE '!_%'"],
    ['ENDS_WITH', "LIKE '%!_'"],
    ['NOT_ENDS_WITH', "NOT LIKE '%!_'"],
    ['LIKE', "LIKE '%!_%'"],
  ])('matches a literal underscore in SQLite %s filters', (op, expression) => {
    expect(buildWhereSQL('sqlite', [{ column: 'code', op, value: '_' }]))
      .toBe(`WHERE ("code" ${expression} ESCAPE '!')`);
  });

  it('escapes only user text, including the escape character and SQL quotes', () => {
    const condition = { column: 'code', op: 'CONTAINS', value: "O'Brien!50%" };
    expect(buildWhereSQL('postgres', [condition]))
      .toBe("WHERE (code LIKE '%O''Brien!!50!%%' ESCAPE '!')");
    expect(buildWhereSQL('mysql', [condition]))
      .toBe("WHERE (`code` LIKE '%O''Brien!!50!%%' ESCAPE '!')");
    expect(buildWhereSQL('sqlserver', [{ ...condition, value: '[ab]' }]))
      .toBe("WHERE ([code] LIKE '%![ab]%' ESCAPE '!')");
  });

  it('distinguishes SQL string escaping from LIKE escaping', () => {
    const filter = [{ column: 'code', op: 'STARTS_WITH', value: 'a\\_' }];
    expect(buildWhereSQL('mysql', filter))
      .toBe("WHERE (`code` LIKE 'a\\\\!_%' ESCAPE '!')");
    expect(buildWhereSQL('sqlite', filter))
      .toBe("WHERE (\"code\" LIKE 'a\\!_%' ESCAPE '!')");
  });

  it('keeps ordinary text and custom SQL patterns unchanged', () => {
    expect(buildWhereSQL('sqlite', [{ column: 'code', op: 'CONTAINS', value: 'abc' }]))
      .toBe(`WHERE ("code" LIKE '%abc%')`);
    expect(buildWhereSQL('sqlite', [{ op: 'CUSTOM', value: "code LIKE 'a_b%'" }]))
      .toBe("WHERE ((code LIKE 'a_b%'))");
  });

  it('builds one grouped expression for a structured value selection', () => {
    expect(buildWhereSQL('mysql', [{
      column: 'status',
      op: 'IN',
      valueSelection: { values: ['active', 'waiting,review'], includeNull: true, includeEmpty: true },
    }])).toBe("WHERE ((`status` IN ('active', 'waiting,review') OR `status` IS NULL OR `status` = ''))");
  });

  it('builds exclusion SQL for NOT_IN value selection with and without NULL exclusion', () => {
    expect(buildWhereSQL('mysql', [{
      column: 'info',
      op: 'NOT_IN',
      valueSelection: { values: ['show full processlist'], includeNull: true },
    }])).toBe("WHERE ((`info` NOT IN ('show full processlist') AND `info` IS NOT NULL))");

    expect(buildWhereSQL('mysql', [{
      column: 'info',
      op: 'NOT_IN',
      valueSelection: { values: ['show full processlist'] },
    }])).toBe("WHERE ((`info` IS NULL OR `info` NOT IN ('show full processlist')))");
  });

  it('escapes backslashes and formats dialect-specific valueSelection literals safely', () => {
    expect(buildWhereSQL('mysql', [{
      column: 'path',
      op: 'IN',
      valueSelection: { values: ['C:\\temp\\'] },
    }])).toBe("WHERE (`path` IN ('C:\\\\temp\\\\'))");

    expect(buildWhereSQL('clickhouse', [{
      column: 'code',
      columnType: 'Int64',
      op: 'IN',
      valueSelection: { values: ['42', '100'] },
    }])).toBe('WHERE (`code` IN (42, 100))');

    expect(buildWhereSQL('oracle', [{
      column: 'created_at',
      columnType: 'DATE',
      op: 'IN',
      valueSelection: { values: ['2021-03-24'], includeEmpty: true },
    }])).toBe(`WHERE (("created_at" IN (DATE '2021-03-24') OR "created_at" IS NULL))`);
  });
});

describe('buildPaginatedSelectSQL', () => {
  it('uses native Dameng pagination without wrapping duplicate JOIN columns', () => {
    const baseSql = 'SELECT t.ID, v.ID FROM VULNERABILITY_INFO_T t INNER JOIN VULNERABILITY_DETAIL_T v ON t.CODE = v.VULN_DETAIL';

    expect(buildPaginatedSelectSQL('dameng', baseSql, '', 5000, 0))
      .toBe(`${baseSql} LIMIT 5000 OFFSET 0`);
  });

  it.each(['UR', 'CS', 'RS', 'RR'])('keeps Dameng WITH %s after native pagination', (isolation) => {
    expect(buildPaginatedSelectSQL('dameng', `SELECT * FROM users WITH ${isolation}`, '', 500, 0))
      .toBe(`SELECT * FROM users LIMIT 500 OFFSET 0 WITH ${isolation}`);
  });

  it('does not treat trailing line-comment text as a Dameng isolation clause', () => {
    const sql = 'SELECT * FROM users -- example WITH UR';
    expect(splitTrailingIsolationClause(sql)).toEqual({ main: sql, tail: '' });
  });

  it('keeps the Oracle ROWNUM compatibility wrapper', () => {
    expect(buildPaginatedSelectSQL('oracle', 'SELECT * FROM users', '', 50, 0))
      .toBe('SELECT * FROM (SELECT * FROM users) WHERE ROWNUM <= 50');
  });

  it('uses SQL Server TOP for the first page to support old compatibility levels', () => {
    const sql = buildPaginatedSelectSQL('sqlserver', 'SELECT * FROM [Users]', ' ORDER BY [ID] ASC', 101, 0);

    expect(sql).toBe('SELECT TOP 101 * FROM [Users] ORDER BY [ID] ASC');
    expect(sql.toLowerCase()).not.toContain('fetch next');
    expect(sql.toLowerCase()).not.toContain('offset');
  });

  it('adds SQL Server TOP after DISTINCT', () => {
    expect(buildPaginatedSelectSQL('mssql', 'SELECT DISTINCT [Name] FROM [Users]', '', 50, 0))
      .toBe('SELECT DISTINCT TOP 50 [Name] FROM [Users]');
  });

  it('does not add another SQL Server TOP when base SQL already has one', () => {
    expect(buildPaginatedSelectSQL('sqlserver', 'SELECT TOP 10 * FROM [Users]', '', 50, 0))
      .toBe('SELECT TOP 10 * FROM [Users]');
  });

  it('uses SQL Server TOP window pagination instead of OFFSET FETCH for sorted pages', () => {
    const sql = buildPaginatedSelectSQL('sqlserver', 'SELECT * FROM [Users]', ' ORDER BY [ID] ASC', 25, 50);

    expect(sql).toContain('SELECT TOP 25 * FROM (SELECT TOP 75 * FROM (SELECT * FROM [Users])');
    expect(sql).toContain('ORDER BY [ID] DESC');
    expect(sql.endsWith('ORDER BY [ID] ASC')).toBe(true);
    expect(sql.toLowerCase()).not.toContain('fetch next');
  });

  it('keeps generic pagination for other databases', () => {
    expect(buildPaginatedSelectSQL('postgres', 'SELECT * FROM users', ' ORDER BY id ASC', 20, 40))
      .toBe('SELECT * FROM users ORDER BY id ASC LIMIT 20 OFFSET 40');
  });
});

describe('reverseOrderBySQL', () => {
  it('keeps commas inside ClickHouse column names when reversing multiple sort keys', () => {
    const order = buildOrderBySQL('clickhouse', [
      { columnKey: 'a,b', order: 'ascend' },
      { columnKey: 'id', order: 'descend' },
    ]);
    expect(order).toBe(' ORDER BY `a,b` ASC, `id` DESC');
    expect(reverseOrderBySQL(order)).toBe(' ORDER BY `a,b` DESC, `id` ASC');
  });

  it('handles doubled backticks and punctuation inside quoted identifiers', () => {
    expect(reverseOrderBySQL(' ORDER BY `a``b,c(` DESC, `d` ASC'))
      .toBe(' ORDER BY `a``b,c(` ASC, `d` DESC');
  });

  it('reverses comma separated order parts without splitting function arguments', () => {
    expect(reverseOrderBySQL(' ORDER BY COALESCE([a], [b]) ASC, [id] DESC'))
      .toBe(' ORDER BY COALESCE([a], [b]) DESC, [id] ASC');
  });
});

describe('quoteQualifiedIdent', () => {
  it.each([
    ['public.users', 'public.users'],
    ['"Sales"."User Accounts"', '"Sales"."User Accounts"'],
    ['"audit.log"', '"audit.log"'],
    ['"Orders"."User""s"', '"Orders"."User""s"'],
  ])('quotes PostgreSQL metadata name %s without changing its segments', (input, expected) => {
    expect(quoteQualifiedIdent('postgres', input)).toBe(expected);
  });

  it('keeps the Apache IoTDB root node bare while quoting child path segments', () => {
    expect(quoteQualifiedIdent('iotdb', 'root.sg.d1'))
      .toBe('root.`sg`.`d1`');
  });

  it('keeps Apache IoTDB measurement identifiers quoted', () => {
    expect(quoteIdentPart('iotdb', 'temperature'))
      .toBe('`temperature`');
  });

  it('keeps RocketMQ topic names as one quoted identifier', () => {
    expect(quoteQualifiedIdent('rocketmq', 'orders.events.v1'))
      .toBe('"orders.events.v1"');
  });

  it('keeps MQTT topic filters as one quoted identifier', () => {
    expect(quoteQualifiedIdent('mqtt', 'devices/+/telemetry.v1'))
      .toBe('"devices/+/telemetry.v1"');
  });

  it('keeps Kafka topic names as one quoted identifier', () => {
    expect(quoteQualifiedIdent('kafka', 'logs.app-1'))
      .toBe('"logs.app-1"');
  });

  it('keeps RabbitMQ queue names as one quoted identifier', () => {
    expect(quoteQualifiedIdent('rabbitmq', 'orders.events.v1'))
      .toBe('"orders.events.v1"');
  });

  it('quotes GoldenDB identifiers with MySQL-style backticks', () => {
    expect(quoteQualifiedIdent('goldendb', 'ledger.entries'))
      .toBe('`ledger`.`entries`');
  });

  it('does not split dots inside quoted DuckDB identifiers', () => {
    expect(quoteQualifiedIdent('duckdb', '"daily.events"."2026.06"'))
      .toBe('"daily.events"."2026.06"');
  });

  it('preserves three-part DuckDB names with quoted dots', () => {
    expect(quoteQualifiedIdent('duckdb', '"analytics.catalog"."main.schema"."daily.events"'))
      .toBe('"analytics.catalog"."main.schema"."daily.events"');
  });
});
