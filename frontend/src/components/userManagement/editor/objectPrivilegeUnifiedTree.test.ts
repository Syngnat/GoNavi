import { describe, expect, it } from 'vitest';
import type { UMGrant } from '../userManagementTypes';
import { targetKey } from './objectPrivilegeTree';
import {
  ancestorKeysForTarget,
  buildUnifiedObjectTree,
  filterUnifiedObjectTree,
} from './objectPrivilegeUnifiedTree';

describe('objectPrivilegeUnifiedTree', () => {
  it('merges granted and ungranted objects into one tree, nesting table grants under their database and sorting granted first', () => {
    const grants: UMGrant[] = [
      { privilege: 'SELECT', scope: 'table', database: 'sales', object: 'orders' },
      { privilege: 'INSERT', scope: 'table', database: 'sales', object: 'order_items' },
      { privilege: 'SELECT', scope: 'database', database: 'reporting' },
    ];
    const salesKey = targetKey({ privilege: '', scope: 'database', database: 'sales' });

    const nodes = buildUnifiedObjectTree({
      layout: 'database',
      database: '',
      databases: ['alpha', 'sales', 'reporting', 'zeta'],
      columnsEnabled: false,
      grants,
      locatedTargets: [],
      loadedChildrenByKey: {
        [salesKey]: [
          { target: { privilege: '', scope: 'table', database: 'sales', object: 'users' }, label: 'users' },
          { target: { privilege: '', scope: 'table', database: 'sales', object: 'orders' }, label: 'orders' },
        ],
      },
      loadedKeys: new Set([salesKey]),
    });

    // Directly granted database ('reporting') comes first, then container with granted children ('sales'), then ungranted ('alpha', 'zeta').
    expect(nodes.map((item) => item.label)).toEqual(['reporting', 'sales', 'alpha', 'zeta']);
    expect(nodes[0]).toMatchObject({ directGrantCount: 1, grantedDescendantCount: 0 });
    expect(nodes[1]).toMatchObject({ directGrantCount: 0, grantedDescendantCount: 2 });
    expect(nodes[2]).toMatchObject({ directGrantCount: 0, grantedDescendantCount: 0 });

    // Inside 'sales', granted tables come first and 'orders' is deduplicated with the loaded catalog entry.
    expect(nodes[1].children.map((child) => `${child.label}:${child.directGrantCount}`)).toEqual([
      'orders:1',
      'order_items:1',
      'users:0',
    ]);
  });

  it('nests PostgreSQL table grants under database -> schema -> table and synthesizes missing ancestors', () => {
    const tableGrant: UMGrant = {
      privilege: 'SELECT',
      scope: 'table',
      database: 'app',
      schema: 'analytics',
      object: 'daily_metrics',
    };
    const nodes = buildUnifiedObjectTree({
      layout: 'database-schema',
      database: 'app',
      databases: ['app'],
      columnsEnabled: false,
      grants: [tableGrant],
      locatedTargets: [],
      loadedChildrenByKey: {},
      loadedKeys: new Set(),
    });

    expect(nodes).toHaveLength(1);
    expect(nodes[0].label).toBe('app');
    expect(nodes[0].grantedDescendantCount).toBe(1);
    expect(nodes[0].children[0].label).toBe('analytics');
    expect(nodes[0].children[0].children[0]).toMatchObject({
      label: 'daily_metrics',
      directGrantCount: 1,
      fullPath: 'app.analytics.daily_metrics',
    });
    expect(ancestorKeysForTarget('database-schema', tableGrant)).toEqual([
      targetKey({ privilege: '', scope: 'database', database: 'app' }),
      targetKey({ privilege: '', scope: 'schema', database: 'app', schema: 'analytics' }),
    ]);
  });

  it('filters by granted-only mode and multi-token search while returning auto-expand keys for matched children', () => {
    const grants: UMGrant[] = [
      { privilege: 'SELECT', scope: 'table', database: 'sales', object: 'order_items' },
    ];
    const nodes = buildUnifiedObjectTree({
      layout: 'database',
      database: '',
      databases: ['hr', 'sales'],
      columnsEnabled: false,
      grants,
      locatedTargets: [],
      loadedChildrenByKey: {},
      loadedKeys: new Set(),
    });
    const scopeLabel = (scope: string) => scope;

    const grantedOnly = filterUnifiedObjectTree(nodes, { mode: 'granted', keyword: '', scopeLabel });
    expect(grantedOnly.nodes.map((item) => item.label)).toEqual(['sales']);
    expect(grantedOnly.nodes[0].children.map((item) => item.label)).toEqual(['order_items']);
    expect(grantedOnly.autoExpandKeys).toEqual([nodes[0].key]);

    const searched = filterUnifiedObjectTree(nodes, { mode: 'all', keyword: 'sales items', scopeLabel });
    expect(searched.nodes.map((item) => item.label)).toEqual(['sales']);
    expect(searched.nodes[0].children.map((item) => item.label)).toEqual(['order_items']);
    expect(searched.autoExpandKeys).toEqual([nodes[0].key]);
  });
});
