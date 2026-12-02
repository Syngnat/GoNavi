import { describe, expect, it } from 'vitest';
import { normalizeProfile } from '../userManagementModel';
import type { UMGrant } from '../userManagementTypes';
import {
  batchGrantAvailableScopes,
  buildBatchGrantAdditions,
  buildDatabaseCandidates,
  buildTableCandidates,
  matchesBatchGrantQuery,
  mergeBatchGrants,
} from './batchObjectGrants';

const profile = normalizeProfile({
  objectScopes: ['database', 'table'],
  privileges: [
    { name: 'SELECT', scopes: ['database', 'table'] },
    { name: 'CREATE', scopes: ['database'] },
  ],
});

describe('batch object grant search', () => {
  it('only offers batches for scopes covered by both object scopes and privileges', () => {
    expect(batchGrantAvailableScopes(profile, 'database')).toEqual(['database', 'table']);
    expect(batchGrantAvailableScopes(profile, 'schema')).toEqual(['table']);
    expect(batchGrantAvailableScopes(normalizeProfile({ objectScopes: ['database'] }), 'database')).toEqual([]);
  });

  it('matches case-insensitively and requires every whitespace-separated term', () => {
    expect(matchesBatchGrantQuery('Sales.Order_Items', 'sales order')).toBe(true);
    expect(matchesBatchGrantQuery('Sales.Order_Items', 'ORDER SALES')).toBe(true);
    expect(matchesBatchGrantQuery('Sales.Order_Items', 'sales users')).toBe(false);
    expect(matchesBatchGrantQuery('anything', '  ')).toBe(true);
  });

  it('builds database targets, deduplicates and applies the result limit', () => {
    const result = buildDatabaseCandidates('database', ['sales', 'SALES', 'hr', 'archive'], 'sa', 1);
    expect(result.matched).toBe(2);
    expect(result.truncated).toBe(true);
    expect(result.items).toEqual([{
      key: JSON.stringify(['database', 'sales', '', '', '', '']),
      label: 'sales',
      target: { privilege: '', scope: 'database', database: 'sales' },
    }]);
  });

  it('uses owning schema as the container for schema layouts', () => {
    const result = buildDatabaseCandidates('schema', ['HR', 'AUDIT'], 'hr');
    expect(result.items[0]?.target).toEqual({ privilege: '', scope: 'schema', schema: 'HR' });
  });

  it('builds table targets for every supported object tree layout', () => {
    expect(buildTableCandidates('database', 'sales', ['orders'], 'ord').items[0]?.target).toEqual({
      privilege: '', scope: 'table', database: 'sales', object: 'orders',
    });
    expect(buildTableCandidates('database-schema', 'app', ['public.order_items'], 'order').items[0]?.target).toEqual({
      privilege: '', scope: 'table', database: 'app', schema: 'public', object: 'order_items',
    });
    expect(buildTableCandidates('schema', 'HR', ['EMP'], 'emp').items[0]?.target).toEqual({
      privilege: '', scope: 'table', schema: 'HR', object: 'EMP',
    });
  });

  it('searches qualified table names and deduplicates repeated metadata rows', () => {
    const result = buildTableCandidates('database-schema', 'app', ['sales.orders', 'sales.orders', 'hr.users'], 'sales ord');
    expect(result.matched).toBe(1);
    expect(result.items[0]?.label).toBe('app.sales.orders');
  });
});

describe('batch object grant merge', () => {
  const orderTarget: UMGrant = { privilege: '', scope: 'table', database: 'sales', object: 'orders' };
  const userTarget: UMGrant = { privilege: '', scope: 'table', database: 'sales', object: 'users' };

  it('expands privileges for every target with an optional grant option', () => {
    expect(buildBatchGrantAdditions([orderTarget, orderTarget], ['SELECT', 'UPDATE', 'SELECT'], true)).toEqual([
      { privilege: 'SELECT', scope: 'table', database: 'sales', object: 'orders', withGrantOption: true },
      { privilege: 'UPDATE', scope: 'table', database: 'sales', object: 'orders', withGrantOption: true },
    ]);
  });

  it('adds missing grants, upgrades grant options and keeps existing options', () => {
    const existing: UMGrant[] = [
      { privilege: 'SELECT', scope: 'table', database: 'sales', object: 'orders' },
      { privilege: 'UPDATE', scope: 'table', database: 'sales', object: 'orders', withGrantOption: true },
    ];
    const additions = buildBatchGrantAdditions(
      [orderTarget, userTarget],
      ['SELECT', 'UPDATE', 'DELETE'],
      true,
    );
    const result = mergeBatchGrants(existing, additions);
    expect(result.added).toBe(4);
    expect(result.upgraded).toBe(1);
    expect(result.unchanged).toBe(1);
    expect(result.grants).toContainEqual({
      privilege: 'SELECT', scope: 'table', database: 'sales', object: 'orders', withGrantOption: true,
    });
    expect(result.grants).toContainEqual({
      privilege: 'DELETE', scope: 'table', database: 'sales', object: 'users', withGrantOption: true,
    });
  });

  it('does not overwrite an existing DENY with a batch GRANT', () => {
    const result = mergeBatchGrants(
      [{ privilege: 'SELECT', scope: 'table', database: 'sales', object: 'orders', deny: true }],
      [{ privilege: 'SELECT', scope: 'table', database: 'sales', object: 'orders', withGrantOption: true }],
    );
    expect(result.denied).toBe(1);
    expect(result.added + result.upgraded).toBe(0);
    expect(result.grants).toEqual([
      { privilege: 'SELECT', scope: 'table', database: 'sales', object: 'orders', deny: true },
    ]);
  });
});
