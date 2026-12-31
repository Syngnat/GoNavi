import { describe, expect, it } from 'vitest';
import {
  buildColumnDistinctCountSQL,
  buildColumnValueCountsSQL,
  collectCrossFilterConditions,
  parseColumnValueCountsRows,
  parseDistinctCountRow,
  supportsDatabaseColumnValueCounts,
} from './columnValueCountsSql';

describe('supportsDatabaseColumnValueCounts', () => {
  it('enables mainstream SQL databases and disables NoSQL / MQ / search / unsupported sources', () => {
    const supportedTypes = [
      'mysql',
      'mariadb',
      'tidb',
      'oceanbase',
      'oracle',
      'postgres',
      'kingbase',
      'highgo',
      'vastbase',
      'gaussdb',
      'sqlserver',
      'sqlite',
      'duckdb',
      'dameng',
      'clickhouse',
      'doris',
      'starrocks',
      'trino',
      'presto',
      'hive',
      'firebird',
      'gbase8s',
      'tdengine',
    ];
    for (const type of supportedTypes) {
      expect(supportsDatabaseColumnValueCounts(type), type).toBe(true);
    }

    const unsupportedTypes = [
      'mongodb',
      'redis',
      'etcd',
      'zookeeper',
      'elasticsearch',
      'opensearch',
      'meilisearch',
      'kafka',
      'rabbitmq',
      'rocketmq',
      'mqtt',
      'pulsar',
      'influxdb',
      'iotdb',
      'sphinx',
      'chroma',
      'qdrant',
      'nacos',
      'custom',
      'unknown',
      '',
    ];
    for (const type of unsupportedTypes) {
      expect(supportsDatabaseColumnValueCounts(type), type).toBe(false);
    }
  });

  it('respects OceanBase Oracle protocol config', () => {
    expect(supportsDatabaseColumnValueCounts('oracle', {
      type: 'oceanbase',
      oceanBaseProtocol: 'oracle',
    })).toBe(true);
  });
});

describe('collectCrossFilterConditions', () => {
  it('excludes current column and disabled conditions while keeping other columns and valid quick WHERE', () => {
    const { conditions, crossFiltered } = collectCrossFilterConditions(
      [
        { column: 'REC_REVISE_TIME', op: 'CONTAINS', value: '2021', enabled: true },
        { column: 'ARCHIVE_FLAG', op: '=', value: '1', enabled: true, logic: 'OR' },
        { column: 'DISABLED_COL', op: '=', value: 'x', enabled: false },
      ],
      'REC_REVISE_TIME',
      'WHERE STATUS = 1;',
    );

    expect(crossFiltered).toBe(true);
    expect(conditions).toHaveLength(2);
    expect(conditions[0].column).toBe('ARCHIVE_FLAG');
    expect(conditions[1].op).toBe('CUSTOM');
    expect(conditions[1].value).toBe('STATUS = 1');
  });

  it('ignores unsafe quick WHERE expressions with semicolons or comments', () => {
    const { conditions, crossFiltered } = collectCrossFilterConditions(
      [],
      'status',
      '1 = 1; DROP TABLE users',
    );
    expect(crossFiltered).toBe(false);
    expect(conditions).toHaveLength(0);
  });
});

describe('buildColumnValueCountsSQL & buildColumnDistinctCountSQL', () => {
  it('builds Oracle ROWNUM top-201 query with cross-filter exclusion and case-insensitive search', () => {
    const sql = buildColumnValueCountsSQL({
      dbType: 'oracle',
      tableName: 'APP.ORDERS',
      columnName: 'REC_REVISE_TIME',
      columnType: 'VARCHAR2(14 BYTE)',
      otherConditions: [
        { column: 'REC_REVISE_TIME', op: '=', value: 'ignore_me', enabled: true },
        { column: 'ARCHIVE_FLAG', op: '=', value: '0', enabled: true, logic: 'OR' },
      ],
      searchKeyword: '2021_03',
    });

    expect(sql).toBe(
      `SELECT * FROM (SELECT "REC_REVISE_TIME" AS "gonavi_val", COUNT(*) AS "gonavi_cnt" FROM "APP"."ORDERS" WHERE (("ARCHIVE_FLAG" = '0')) AND (LOWER("REC_REVISE_TIME") LIKE '%2021!_03%' ESCAPE '!') GROUP BY "REC_REVISE_TIME" ORDER BY COUNT(*) DESC, "REC_REVISE_TIME" ASC) WHERE ROWNUM <= 201`,
    );
  });

  it('casts non-string columns safely across Oracle, PostgreSQL, MySQL, SQL Server, and ClickHouse', () => {
    const oracleNumSql = buildColumnValueCountsSQL({
      dbType: 'oracle',
      tableName: 'ORDERS',
      columnName: 'AMOUNT',
      columnType: 'NUMBER(10,2)',
      searchKeyword: '99',
    });
    expect(oracleNumSql).toContain(`WHERE LOWER(TO_CHAR("AMOUNT")) LIKE '%99%'`);

    const pgSql = buildColumnValueCountsSQL({
      dbType: 'postgres',
      tableName: 'public.orders',
      columnName: 'userId',
      columnType: 'bigint',
      searchKeyword: '42',
    });
    expect(pgSql).toBe(
      `SELECT "userId" AS gonavi_val, COUNT(*) AS gonavi_cnt FROM public.orders WHERE LOWER(CAST("userId" AS TEXT)) LIKE '%42%' GROUP BY "userId" ORDER BY COUNT(*) DESC, "userId" ASC LIMIT 201`,
    );

    const mysqlSql = buildColumnValueCountsSQL({
      dbType: 'mysql',
      tableName: 'orders',
      columnName: 'total',
      columnType: 'decimal(10,2)',
      searchKeyword: '100%\\a',
    });
    expect(mysqlSql).toBe(
      "SELECT `total` AS `gonavi_val`, COUNT(*) AS `gonavi_cnt` FROM `orders` WHERE LOWER(CAST(`total` AS CHAR)) LIKE '%100!%\\\\a%' ESCAPE '!' GROUP BY `total` ORDER BY COUNT(*) DESC, `total` ASC LIMIT 201",
    );

    const mssqlSql = buildColumnValueCountsSQL({
      dbType: 'sqlserver',
      tableName: 'dbo.orders',
      columnName: 'code',
      columnType: 'int',
      searchKeyword: '[a]_1',
      limit: 50,
    });
    expect(mssqlSql).toBe(
      `SELECT TOP 51 [code] AS [gonavi_val], COUNT(*) AS [gonavi_cnt] FROM [dbo].[orders] WHERE LOWER(CAST([code] AS NVARCHAR(4000))) LIKE '%![a]!_1%' ESCAPE '!' GROUP BY [code] ORDER BY COUNT(*) DESC, [code] ASC`,
    );

    const chSql = buildColumnValueCountsSQL({
      dbType: 'clickhouse',
      tableName: 'events',
      columnName: 'event_type',
      columnType: 'Nullable(String)',
      searchKeyword: 'Click',
    });
    expect(chSql).toBe(
      "SELECT `event_type` AS `gonavi_val`, COUNT(*) AS `gonavi_cnt` FROM `events` WHERE lower(toString(`event_type`)) LIKE '%click%' GROUP BY `event_type` ORDER BY COUNT(*) DESC, `event_type` ASC LIMIT 201",
    );
  });

  it('supports Firebird ROWS and GBase 8s FIRST pagination limits', () => {
    const fbSql = buildColumnValueCountsSQL({
      dbType: 'firebird',
      tableName: 'ITEMS',
      columnName: 'STATUS',
      limit: 20,
    });
    expect(fbSql).toContain('ROWS 1 TO 21');

    const gbaseSql = buildColumnValueCountsSQL({
      dbType: 'gbase8s',
      tableName: 'items',
      columnName: 'status',
      columnType: 'integer',
      searchKeyword: '1',
      limit: 20,
    });
    expect(gbaseSql.startsWith('SELECT FIRST 21 ')).toBe(true);
    expect(gbaseSql).toContain('LOWER(CAST(status AS LVARCHAR(4000)))');
  });

  it('escapes backslashes unconditionally on Doris, StarRocks, ClickHouse, and Hive to prevent literal breakout', () => {
    for (const dbType of ['doris', 'starrocks', 'clickhouse', 'hive']) {
      const sql = buildColumnValueCountsSQL({
        dbType,
        tableName: 'logs',
        columnName: 'path',
        columnType: 'varchar',
        searchKeyword: "\\' OR 1=1 -- ",
      });
      expect(sql, dbType).toContain("'%\\\\'' or 1=1 --%'");
    }
  });

  it('normalizes dialect aliases and preserves raw column names with spaces or quotes', () => {
    const mssqlAlias = buildColumnValueCountsSQL({
      dbType: 'sql_server',
      tableName: 'dbo.items',
      columnName: ' amount ',
      columnType: 'int',
      searchKeyword: '9',
    });
    expect(mssqlAlias).toContain('SELECT TOP 201 [ amount ]');
    expect(mssqlAlias).toContain('CAST([ amount ] AS NVARCHAR(4000))');

    const pgAlias = buildColumnValueCountsSQL({
      dbType: 'postgresql',
      tableName: 'public.items',
      columnName: 'code',
      columnType: 'integer',
      searchKeyword: '7',
    });
    expect(pgAlias).toContain('LOWER(CAST(code AS TEXT))');

    const irisAlias = buildColumnValueCountsSQL({
      dbType: 'intersystems',
      tableName: 'Sample.Person',
      columnName: 'Age',
      limit: 10,
    });
    expect(irisAlias).toContain('SELECT TOP 11 ');
  });

  it('includes IS NULL fallback when searching for null keyword', () => {
    const sql = buildColumnValueCountsSQL({
      dbType: 'mysql',
      tableName: 'users',
      columnName: 'nickname',
      columnType: 'varchar(64)',
      searchKeyword: 'NULL',
    });
    expect(sql).toContain("WHERE (LOWER(`nickname`) LIKE '%null%' OR `nickname` IS NULL)");
  });

  it('builds distinct count SQL with NULL presence indicator', () => {
    const sql = buildColumnDistinctCountSQL({
      dbType: 'oracle',
      tableName: 'ORDERS',
      columnName: 'REC_REVISE_TIME',
      columnType: 'VARCHAR2(14)',
      otherConditions: [{ column: 'ARCHIVE_FLAG', op: '=', value: '1', enabled: true }],
    });
    expect(sql).toBe(
      `SELECT COUNT(DISTINCT "REC_REVISE_TIME") AS "gonavi_distinct_cnt", MAX(CASE WHEN "REC_REVISE_TIME" IS NULL THEN 1 ELSE 0 END) AS "gonavi_has_null" FROM "ORDERS" WHERE ("ARCHIVE_FLAG" = '1')`,
    );
  });
});

describe('parseColumnValueCountsRows & parseDistinctCountRow', () => {
  it('parses normal, null, empty, uppercase-aliased rows and detects truncation', () => {
    const rows = [
      { GONAVI_VAL: '20210324090221', GONAVI_CNT: '15' },
      { gonavi_val: null, gonavi_cnt: 4 },
      { gonavi_val: '', gonavi_cnt: 2 },
      { gonavi_val: 'overflow_item', gonavi_cnt: 1 },
    ];

    const parsed = parseColumnValueCountsRows(rows, 3);
    expect(parsed.truncated).toBe(true);
    expect(parsed.limit).toBe(3);
    expect(parsed.items).toEqual([
      { key: 'value:20210324090221', display: '20210324090221', kind: 'value', count: 15 },
      { key: 'nullish', display: '', kind: 'nullish', count: 4 },
      { key: 'empty', display: '', kind: 'empty', count: 2 },
    ]);
  });

  it('adds NULL group into distinct count accurately', () => {
    expect(parseDistinctCountRow([{ gonavi_distinct_cnt: '250', gonavi_has_null: 1 }])).toBe(251);
    expect(parseDistinctCountRow([{ GONAVI_DISTINCT_CNT: 18, GONAVI_HAS_NULL: 0 }])).toBe(18);
    expect(parseDistinctCountRow([{ gonavi_distinct_cnt: 0, gonavi_has_null: null }])).toBe(0);
    expect(parseDistinctCountRow([])).toBeNull();
  });
});
