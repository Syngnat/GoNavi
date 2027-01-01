import { describe, expect, it } from 'vitest';

import {
  buildHeuristicWhereFromPrompt,
  sanitizeGeneratedWherePredicate,
} from './dataGridNlFilter';

describe('Phase 4 DataGrid Natural-Language Filter', () => {
  const columns = ['id', 'amount', 'status', 'email', 'created_at'];

  it('builds dialect-aware SQL WHERE clauses from natural-language prompts', () => {
    const mysqlWhere = buildHeuristicWhereFromPrompt(
      '近 7 天，amount 大于 1000 且 status 不为空',
      'mysql',
      columns,
    );
    expect(mysqlWhere).toContain('created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)');
    expect(mysqlWhere).toContain('amount > 1000');
    expect(mysqlWhere).toContain('status IS NOT NULL');

    const pgWhere = buildHeuristicWhereFromPrompt(
      'last 30 days and email contains @company.com and status = active',
      'postgres',
      columns,
    );
    expect(pgWhere).toContain("created_at >= NOW() - INTERVAL '30 days'");
    expect(pgWhere).toContain("email LIKE '%@company.com%'");
    expect(pgWhere).toContain("status = 'active'");

    const mongoFilter = buildHeuristicWhereFromPrompt('amount 大于 500', 'mongodb', columns);
    expect(JSON.parse(mongoFilter)).toEqual({ amount: { $gt: 500 } });
  });

  it('strips leading WHERE and rejects unsafe DML/DDL or semicolon payloads', () => {
    expect(sanitizeGeneratedWherePredicate('```sql\nWHERE amount >= 100 AND status = \'paid\';\n```', 'mysql'))
      .toBe("amount >= 100 AND status = 'paid'");
    expect(sanitizeGeneratedWherePredicate('1=1; DROP TABLE orders', 'postgres')).toBe('');
    expect(sanitizeGeneratedWherePredicate('DELETE FROM orders WHERE id = 1', 'mysql')).toBe('');
  });
});
