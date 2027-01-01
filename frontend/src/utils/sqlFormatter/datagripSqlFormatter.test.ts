import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SQL_FORMAT_OPTIONS,
  DEFAULT_SQL_FORMAT_STYLE,
  formatSql,
} from './formatSql';
import { sanitizeSqlFormatOptions } from '../../store/storeSettingsSanitizers';

describe('DataGrip SQL Formatter', () => {
  it('defaults sqlFormatOptions style to datagrip and sanitizes legacy configs', () => {
    expect(DEFAULT_SQL_FORMAT_STYLE).toBe('datagrip');
    expect(DEFAULT_SQL_FORMAT_OPTIONS).toEqual({
      keywordCase: 'upper',
      style: 'datagrip',
    });
    expect(sanitizeSqlFormatOptions({ keywordCase: 'lower' })).toEqual({
      keywordCase: 'lower',
      style: 'datagrip',
    });
    expect(sanitizeSqlFormatOptions({ keywordCase: 'upper', style: 'standard' })).toEqual({
      keywordCase: 'upper',
      style: 'standard',
    });
    expect(sanitizeSqlFormatOptions(null)).toEqual({
      keywordCase: 'upper',
      style: 'datagrip',
    });
  });

  it('formats T-SQL CTE with WITH (NOLOCK), db..table, and SELECT INTO cleanly', () => {
    const input = `WITH tempDictionary AS (SELECT t1.Dictionary_value, t1.Dictionary_Code, t1.ID FROM LeYanERP..Tb_DictionaryType t1 WITH (nolock) LEFT JOIN LeYanERP..Tb_DictionaryType t2 WITH (nolock) ON t1.Dictionary_key = t2.ID WHERE t2.Dictionary_value = '发货条件' AND t1.Is_enable = 1 AND t2.Is_enable = 1) SELECT DISTINCT Catalog_No, DeliveryConditionAbroad INTO #tempProductAbroad FROM tempDictionary ORDER BY Catalog_No DESC;`;

    const formatted = formatSql(input, {
      language: 'transactsql',
      keywordCase: 'upper',
      style: 'datagrip',
    });

    expect(formatted).toBe([
      'WITH tempDictionary AS (',
      '    SELECT',
      '        t1.Dictionary_value,',
      '        t1.Dictionary_Code,',
      '        t1.ID',
      '    FROM LeYanERP..Tb_DictionaryType t1 WITH (NOLOCK)',
      '        LEFT JOIN LeYanERP..Tb_DictionaryType t2 WITH (NOLOCK) ON t1.Dictionary_key = t2.ID',
      "    WHERE t2.Dictionary_value = '发货条件'",
      '      AND t1.Is_enable = 1',
      '      AND t2.Is_enable = 1',
      ')',
      'SELECT DISTINCT',
      '    Catalog_No,',
      '    DeliveryConditionAbroad',
      'INTO #tempProductAbroad',
      'FROM tempDictionary',
      'ORDER BY Catalog_No DESC;',
    ].join('\n'));

    expect(formatSql(formatted, {
      language: 'transactsql',
      keywordCase: 'upper',
      style: 'datagrip',
    })).toBe(formatted);
  });

  it('formats T-SQL stored procedures with BEGIN TRY/CATCH, IF/ELSE, CASE, and GO', () => {
    const input = `CREATE OR ALTER PROCEDURE dbo.usp_SyncOrders @StartDate DATE, @BatchSize INT = 500, @Status TINYINT = 1 AS BEGIN SET NOCOUNT ON; DECLARE @Count INT = 0, @Now DATETIME = GETDATE(); BEGIN TRY IF @BatchSize > 0 BEGIN UPDATE o SET o.Status = @Status, o.UpdatedAt = @Now FROM dbo.Orders o WITH (NOLOCK) INNER JOIN dbo.OrderItems oi WITH (NOLOCK) ON o.OrderId = oi.OrderId WHERE o.CreatedAt >= @StartDate AND (o.Status = 0 OR o.Status IS NULL); SET @Count = @@ROWCOUNT; END ELSE BEGIN SELECT TOP 10 o.OrderId, CASE WHEN o.Amount > 100 THEN 'VIP' ELSE 'NORMAL' END AS LevelName FROM dbo.Orders o WHERE o.CreatedAt >= @StartDate ORDER BY o.OrderId DESC; RETURN; END END TRY BEGIN CATCH DECLARE @ErrMsg NVARCHAR(4000) = ERROR_MESSAGE(); RAISERROR(@ErrMsg, 16, 1); END CATCH END GO`;

    const formatted = formatSql(input, {
      language: 'transactsql',
      keywordCase: 'upper',
      style: 'datagrip',
    });

    expect(formatted).toBe([
      'CREATE OR ALTER PROCEDURE dbo.usp_SyncOrders',
      '    @StartDate DATE,',
      '    @BatchSize INT = 500,',
      '    @Status TINYINT = 1',
      'AS',
      'BEGIN',
      '    SET NOCOUNT ON;',
      '    DECLARE @Count INT = 0,',
      '            @Now DATETIME = GETDATE();',
      '',
      '    BEGIN TRY',
      '        IF @BatchSize > 0',
      '        BEGIN',
      '            UPDATE o',
      '            SET o.Status = @Status,',
      '                o.UpdatedAt = @Now',
      '            FROM dbo.Orders o WITH (NOLOCK)',
      '                INNER JOIN dbo.OrderItems oi WITH (NOLOCK) ON o.OrderId = oi.OrderId',
      '            WHERE o.CreatedAt >= @StartDate',
      '              AND (o.Status = 0 OR o.Status IS NULL);',
      '',
      '            SET @Count = @@ROWCOUNT;',
      '        END',
      '        ELSE',
      '        BEGIN',
      '            SELECT TOP 10',
      '                o.OrderId,',
      '                CASE',
      "                    WHEN o.Amount > 100 THEN 'VIP'",
      "                    ELSE 'NORMAL'",
      '                END AS LevelName',
      '            FROM dbo.Orders o',
      '            WHERE o.CreatedAt >= @StartDate',
      '            ORDER BY o.OrderId DESC;',
      '',
      '            RETURN;',
      '        END',
      '    END TRY',
      '    BEGIN CATCH',
      '        DECLARE @ErrMsg NVARCHAR(4000) = ERROR_MESSAGE();',
      '        RAISERROR(@ErrMsg, 16, 1);',
      '    END CATCH',
      'END',
      'GO',
    ].join('\n'));

    expect(formatSql(formatted, {
      language: 'transactsql',
      keywordCase: 'upper',
      style: 'datagrip',
    })).toBe(formatted);
  });

  it('formats MySQL, Oracle PL/SQL, and PostgreSQL stored procedures and functions', () => {
    const mysqlProc = `CREATE PROCEDURE sp_calc_orders(IN p_user_id BIGINT, OUT p_total DECIMAL(12,2)) BEGIN DECLARE v_cnt INT DEFAULT 0; SELECT COUNT(*), COALESCE(SUM(amount), 0) INTO v_cnt, p_total FROM orders o LEFT JOIN users u ON o.user_id = u.id WHERE o.user_id = p_user_id AND o.status IN (1, 2); IF v_cnt > 0 THEN UPDATE users SET last_calc_at = NOW() WHERE id = p_user_id; ELSE SET p_total = 0; END IF; END;`;
    const mysqlFormatted = formatSql(mysqlProc, {
      language: 'mysql',
      keywordCase: 'upper',
      style: 'datagrip',
    });
    expect(mysqlFormatted).toContain('CREATE PROCEDURE sp_calc_orders(\n    IN p_user_id BIGINT,\n    OUT p_total DECIMAL(12, 2)\n)\nBEGIN');
    expect(mysqlFormatted).toContain('    IF v_cnt > 0 THEN\n        UPDATE users');
    expect(mysqlFormatted).toContain('    ELSE\n        SET p_total = 0;\n    END IF;\nEND;');
    expect(formatSql(mysqlFormatted, { language: 'mysql', keywordCase: 'upper', style: 'datagrip' })).toBe(mysqlFormatted);

    const plsqlProc = `CREATE OR REPLACE PROCEDURE p_sync_member(p_id IN NUMBER, p_level OUT NUMBER) IS v_cnt NUMBER := 0; BEGIN SELECT COUNT(*) INTO v_cnt FROM t_memcard_reg WHERE id = p_id AND status = 1; IF v_cnt > 0 THEN UPDATE t_memcard_reg SET cardlevel = 2 WHERE id = p_id; p_level := 2; ELSE p_level := 0; END IF; EXCEPTION WHEN OTHERS THEN ROLLBACK; RAISE; END;`;
    const plsqlFormatted = formatSql(plsqlProc, {
      language: 'plsql',
      keywordCase: 'upper',
      style: 'datagrip',
    });
    expect(plsqlFormatted).toContain('CREATE OR REPLACE PROCEDURE p_sync_member(');
    expect(plsqlFormatted).toContain('IS\n    v_cnt NUMBER := 0;\nBEGIN');
    expect(plsqlFormatted).toContain('EXCEPTION\n    WHEN OTHERS THEN\n        ROLLBACK;\n        RAISE;\nEND;');
    expect(formatSql(plsqlFormatted, { language: 'plsql', keywordCase: 'upper', style: 'datagrip' })).toBe(plsqlFormatted);

    const pgFunc = `CREATE OR REPLACE FUNCTION fn_active_total(p_org_id bigint) RETURNS numeric LANGUAGE plpgsql AS $$ DECLARE v_total numeric := 0; BEGIN SELECT COALESCE(SUM(amount), 0) INTO v_total FROM public.orders WHERE org_id = p_org_id AND status = 'paid'; IF v_total > 1000 THEN RETURN v_total * 0.95; ELSE RETURN v_total; END IF; END; $$;`;
    const pgFormatted = formatSql(pgFunc, {
      language: 'postgresql',
      keywordCase: 'upper',
      style: 'datagrip',
    });
    expect(pgFormatted).toContain('AS $$\nDECLARE\n    v_total NUMERIC := 0;\nBEGIN');
    expect(pgFormatted).toContain('    IF v_total > 1000 THEN\n        RETURN v_total * 0.95;\n    ELSE\n        RETURN v_total;\n    END IF;\nEND;\n$$;');
    expect(formatSql(pgFormatted, { language: 'postgresql', keywordCase: 'upper', style: 'datagrip' })).toBe(pgFormatted);
  });

  it('supports lowercase keywords and preserves non-reserved column names, comments, and params', () => {
    const sql = `-- Load rows\nSELECT id, name, status, date, time, text, value FROM items WHERE owner_id = #{ownerId} AND created_at BETWEEN '2026-01-01' AND '2026-12-31'; -- trailing`;
    const formatted = formatSql(sql, {
      language: 'mysql',
      keywordCase: 'lower',
      style: 'datagrip',
    });

    expect(formatted).toBe([
      '-- Load rows',
      'select',
      '    id,',
      '    name,',
      '    status,',
      '    date,',
      '    time,',
      '    text,',
      '    value',
      'from items',
      'where owner_id = #{ownerId}',
      "  and created_at between '2026-01-01' and '2026-12-31'; -- trailing",
    ].join('\n'));
    expect(formatSql(formatted, { language: 'mysql', keywordCase: 'lower', style: 'datagrip' })).toBe(formatted);
  });

  it('preserves non-SQL PostgreSQL function bodies and formats ON CONFLICT / DO blocks', () => {
    const sql = `INSERT INTO kv (k, v) VALUES ($1, $2::jsonb) ON CONFLICT (k) DO NOTHING RETURNING k, v->>'tag'; DO $$ BEGIN PERFORM 1; END; $$; CREATE FUNCTION py_add(a int, b int) RETURNS int LANGUAGE plpython3u AS $$ return a + b $$;`;
    const formatted = formatSql(sql, {
      language: 'postgresql',
      keywordCase: 'upper',
      style: 'datagrip',
    });

    expect(formatted).toContain("INSERT INTO kv (k, v)\nVALUES ($1, $2::JSONB)\nON CONFLICT (k) DO NOTHING\nRETURNING k, v->>'tag';");
    expect(formatted).toContain('DO $$\nBEGIN\n    PERFORM 1;\nEND;\n$$;');
    expect(formatted).toContain('LANGUAGE plpython3u\nAS $$ return a + b $$;');
    expect(formatSql(formatted, { language: 'postgresql', keywordCase: 'upper', style: 'datagrip' })).toBe(formatted);
  });

  it('preserves PostgreSQL JSONB operators, ARRAY constructors, and subscripts without breaking T-SQL bracket identifiers', () => {
    const pgSql = "select array['a','b'], tags[1] from items where data ?| array['a','b'] and data ?& array['c'] and meta @> '{\"k\":1}'::jsonb;";
    const pgFormatted = formatSql(pgSql, {
      language: 'postgresql',
      keywordCase: 'upper',
      style: 'datagrip',
    });

    expect(pgFormatted).toBe([
      'SELECT',
      "    ARRAY['a', 'b'],",
      '    tags[1]',
      'FROM items',
      "WHERE data ?| ARRAY['a', 'b']",
      "  AND data ?& ARRAY['c']",
      "  AND meta @> '{\"k\":1}'::JSONB;",
    ].join('\n'));
    expect(formatSql(pgFormatted, { language: 'postgresql', keywordCase: 'upper', style: 'datagrip' })).toBe(pgFormatted);

    const tsqlBracketed = 'select [Order Id], [Total] from [dbo].[Order Items];';
    expect(formatSql(tsqlBracketed, {
      language: 'tsql',
      keywordCase: 'upper',
      style: 'datagrip',
    })).toBe([
      'SELECT',
      '    [Order Id],',
      '    [Total]',
      'FROM [dbo].[Order Items];',
    ].join('\n'));
  });

  it('formats semicolon-free T-SQL temp-table batches, MERGE, triggers, and malformed inputs safely', () => {
    const tsqlBatch = [
      'WITH tempDictionary AS (SELECT t1.Dictionary_value, t1.ID FROM LeYanERP..Tb_DictionaryType t1 WITH (nolock) LEFT JOIN LeYanERP..Tb_DictionaryType t2 WITH (nolock) ON t1.Dictionary_key = t2.ID WHERE t2.Dictionary_value = \'发货条件\' AND t1.Is_enable = 1)',
      'SELECT DISTINCT Catalog_No, DeliveryConditionAbroad INTO #tempProductAbroad FROM (SELECT t1.CatalogNo Catalog_No, t5.Dictionary_value DeliveryConditionAbroad FROM HaoYuanSystem..SpecialProductManagementNew t1 WITH (nolock) LEFT JOIN tempDictionary t5 WITH (nolock) ON t5.ID = t1.DeliveryConditionAbroad WHERE t1.CatalogNo NOT LIKE \'HY-RS%\' UNION ALL SELECT t1.Catalog_No, t5.Dictionary_value DeliveryConditionAbroad FROM LeYanERP..Product_ZLCP t1 WITH (nolock) LEFT JOIN tempDictionary t5 WITH (nolock) ON t5.ID = t1.DeliveryConditionAbroad WHERE t1.DeliveryCondition <> \'\') tb',
      'SELECT (CASE WHEN b.DeliveryCondition IS NULL THEN c.DeliveryConditionAbroad ELSE b.DeliveryCondition END) DeliveryCondition FROM SplitTask a WITH (nolock) LEFT JOIN SalesOrderDetail b WITH (nolock) ON a.ParentKey = b.IDKEY AND b.Closer = \'\' LEFT JOIN #tempProductAbroad c ON a.CatalogNO = c.Catalog_No WHERE (b.SCBZ = 0 OR b.SCBZ IS NULL) AND a.IDKey = \'67A35F70-7155-4DD6-902D-3B0859D9EAAA\'',
      'TRUNCATE TABLE #tempProductAbroad',
      'DROP TABLE #tempProductAbroad;',
    ].join('\n');
    const batchFormatted = formatSql(tsqlBatch, {
      language: 'tsql',
      keywordCase: 'upper',
      style: 'datagrip',
    });
    expect(batchFormatted).toContain("AND a.IDKey = '67A35F70-7155-4DD6-902D-3B0859D9EAAA'\n\nTRUNCATE TABLE #tempProductAbroad\nDROP TABLE #tempProductAbroad;");
    expect(batchFormatted).toContain(') tb\n\nSELECT');
    expect(formatSql(batchFormatted, { language: 'tsql', keywordCase: 'upper', style: 'datagrip' })).toBe(batchFormatted);

    const mergeAndNext = 'MERGE INTO target AS t USING source AS s ON t.id = s.id WHEN MATCHED THEN UPDATE SET t.v = s.v WHEN NOT MATCHED THEN INSERT (id, v) VALUES (s.id, s.v); SELECT 1;';
    const mergeFormatted = formatSql(mergeAndNext, {
      language: 'tsql',
      keywordCase: 'upper',
      style: 'datagrip',
    });
    expect(mergeFormatted).toBe([
      'MERGE INTO target AS t',
      'USING source AS s ON t.id = s.id',
      'WHEN MATCHED THEN',
      '    UPDATE',
      '    SET t.v = s.v',
      'WHEN NOT MATCHED THEN',
      '    INSERT (id, v)',
      '    VALUES (s.id, s.v);',
      '',
      'SELECT 1;',
    ].join('\n'));
    expect(formatSql(mergeFormatted, { language: 'tsql', keywordCase: 'upper', style: 'datagrip' })).toBe(mergeFormatted);

    const triggerSql = 'CREATE TRIGGER dbo.trg_orders ON dbo.orders AFTER INSERT, UPDATE AS BEGIN SET NOCOUNT ON; INSERT INTO dbo.audit(id) SELECT id FROM inserted; END;';
    const triggerFormatted = formatSql(triggerSql, {
      language: 'tsql',
      keywordCase: 'upper',
      style: 'datagrip',
    });
    expect(triggerFormatted).toContain('CREATE TRIGGER dbo.trg_orders ON dbo.orders AFTER INSERT, UPDATE\nAS\nBEGIN');
    expect(formatSql(triggerFormatted, { language: 'tsql', keywordCase: 'upper', style: 'datagrip' })).toBe(triggerFormatted);

    expect(formatSql('ALTER TABLE dbo.Orders DROP COLUMN legacy_flag;', { language: 'tsql', keywordCase: 'upper', style: 'datagrip' }))
      .toBe('ALTER TABLE dbo.Orders DROP COLUMN legacy_flag;');

    for (const malformed of ["SELECT 'unclosed", 'SELECT /* unclosed', 'SELECT ((a + b FROM t', '   \n\t  ']) {
      const first = formatSql(malformed, { language: 'tsql', keywordCase: 'upper', style: 'datagrip' });
      expect(formatSql(first, { language: 'tsql', keywordCase: 'upper', style: 'datagrip' })).toBe(first);
    }
  });

  it('keeps standard style using classic sql-formatter layout', () => {
    const sql = 'select a, b from users where a = 1 and b = 2;';
    const standardFormatted = formatSql(sql, {
      language: 'mysql',
      keywordCase: 'upper',
      style: 'standard',
    });
    const datagripFormatted = formatSql(sql, {
      language: 'mysql',
      keywordCase: 'upper',
      style: 'datagrip',
    });

    expect(standardFormatted).toContain('FROM\n  users\nWHERE\n  a = 1');
    expect(datagripFormatted).toContain('FROM users\nWHERE a = 1\n  AND b = 2;');
  });
});
