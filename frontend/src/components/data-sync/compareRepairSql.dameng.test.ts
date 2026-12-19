import { describe, expect, it } from 'vitest';
import { addColumnStatement, modifyColumnStatement } from './compareRepairSqlColumn';
import { qualifyCompareTable, quoteCompareIdent } from './compareRepairSqlQuote';

describe('compareRepairSql Dameng dialect', () => {
  it('uses double quotes for Dameng and Oracle identifiers', () => {
    expect(quoteCompareIdent('ORDERS', 'dameng')).toBe('"ORDERS"');
    expect(quoteCompareIdent('ORDERS', 'dm8')).toBe('"ORDERS"');
    expect(qualifyCompareTable('ORDERS', 'APP_TEST', 'dameng')).toBe('"APP_TEST"."ORDERS"');
  });

  it('emits valid Dameng ADD / MODIFY DDL and separate COMMENT ON COLUMN statements', () => {
    const tableSql = qualifyCompareTable('ORDERS', 'APP_TEST', 'dameng');
    const addSql = addColumnStatement(
      tableSql,
      'REMARK',
      'VARCHAR(5000)',
      {
        name: 'REMARK',
        type: 'VARCHAR(5000)',
        nullable: true,
        hasDefault: false,
        extra: '',
        comment: '订单备注',
      },
      'dameng',
    );
    expect(addSql).toContain('ALTER TABLE "APP_TEST"."ORDERS" ADD ("REMARK" VARCHAR(5000));');
    expect(addSql).toContain(`COMMENT ON COLUMN "APP_TEST"."ORDERS"."REMARK" IS '订单备注';`);
    expect(addSql).not.toContain('ADD COLUMN');
    expect(addSql).not.toContain('`');

    const modifySql = modifyColumnStatement(
      tableSql,
      'ORDER_ID',
      'BIGINT',
      {
        name: 'ORDER_ID',
        type: 'BIGINT',
        nullable: false,
        hasDefault: false,
        extra: 'auto_increment',
      },
      'dameng',
    );
    expect(modifySql).toBe('ALTER TABLE "APP_TEST"."ORDERS" MODIFY ("ORDER_ID" BIGINT IDENTITY(1,1) NOT NULL);');
    expect(modifySql).not.toContain('AUTO_INCREMENT');
  });
});
