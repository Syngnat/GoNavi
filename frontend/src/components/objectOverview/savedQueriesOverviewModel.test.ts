import { describe, expect, it } from 'vitest';
import type { SavedConnection, SavedQuery, SavedQueryGroup } from '../../types';
import {
  buildSavedQueryOverviewRows,
  filterSavedQueryOverviewRows,
  formatSqlPreview,
  groupSavedQueryOverviewRows,
} from './savedQueriesOverviewModel';

const makeConnection = (id: string, name: string): SavedConnection => ({
  id,
  name,
  config: { type: 'mysql', host: '127.0.0.1', port: 3306, user: 'root' },
});

const makeQuery = (overrides: Partial<SavedQuery> & { id: string }): SavedQuery => ({
  id: overrides.id,
  name: overrides.name ?? 'Query',
  sql: overrides.sql ?? 'SELECT 1;',
  connectionId: overrides.connectionId ?? 'conn-1',
  dbName: overrides.dbName ?? 'shop',
  createdAt: overrides.createdAt ?? 1000,
  bindingStatus: overrides.bindingStatus,
  originalConnectionId: overrides.originalConnectionId,
});

describe('savedQueriesOverviewModel', () => {
  it('resolves connection names, nested group paths, unmatched flags, and SQL previews', () => {
    const connections = [makeConnection('conn-1', 'Prod MySQL')];
    const groups: SavedQueryGroup[] = [
      { id: 'g-root', name: 'Analytics', queryIds: [] },
      { id: 'g-child', name: 'Daily', parentGroupId: 'g-root', queryIds: ['q1'] },
    ];
    const savedQueries = [
      makeQuery({ id: 'q1', name: 'Order Summary', sql: 'SELECT  *\n  FROM orders\n  WHERE status = 1;', createdAt: 2000 }),
      makeQuery({ id: 'q2', name: '', connectionId: 'missing-conn', originalConnectionId: 'Legacy Conn', dbName: 'billing', createdAt: 1000 }),
    ];

    const rows = buildSavedQueryOverviewRows({
      savedQueries,
      connections,
      savedQueryGroups: groups,
      untitledLabel: 'Untitled',
      unknownConnectionLabel: 'Unknown',
    });

    expect(rows.map((r) => r.query.id)).toEqual(['q1', 'q2']);
    expect(rows[0]).toMatchObject({
      displayName: 'Order Summary',
      connectionName: 'Prod MySQL',
      dbName: 'shop',
      groupPath: 'Analytics / Daily',
      sqlPreview: 'SELECT * FROM orders WHERE status = 1;',
      unmatched: false,
    });
    expect(rows[1]).toMatchObject({
      displayName: 'Untitled',
      connectionName: 'Legacy Conn',
      dbName: 'billing',
      groupPath: '',
      unmatched: true,
    });
  });

  it('filters by scope and multi-token search across name, SQL, connection, db, and group', () => {
    const rows = buildSavedQueryOverviewRows({
      savedQueries: [
        makeQuery({ id: 'q1', name: 'Revenue Report', sql: 'SELECT sum(amount) FROM invoices;', connectionId: 'conn-1', dbName: 'shop', createdAt: 3000 }),
        makeQuery({ id: 'q2', name: 'Audit Check', sql: 'SELECT * FROM audit_log;', connectionId: 'conn-1', dbName: 'admin', createdAt: 2000 }),
        makeQuery({ id: 'q3', name: 'Staging Orders', sql: 'SELECT * FROM orders;', connectionId: 'conn-2', dbName: 'shop', createdAt: 1000 }),
      ],
      connections: [
        makeConnection('conn-1', 'Prod MySQL'),
        makeConnection('conn-2', 'Stage PG'),
      ],
      savedQueryGroups: [{ id: 'g1', name: 'Finance', queryIds: ['q1'] }],
      untitledLabel: 'Untitled',
      unknownConnectionLabel: 'Unknown',
    });

    expect(filterSavedQueryOverviewRows({
      rows,
      scope: 'current-db',
      activeConnectionId: 'conn-1',
      activeDbName: 'shop',
      searchText: '',
    }).map((r) => r.query.id)).toEqual(['q1']);

    expect(filterSavedQueryOverviewRows({
      rows,
      scope: 'current-connection',
      activeConnectionId: 'conn-1',
      activeDbName: '',
      searchText: '',
    }).map((r) => r.query.id)).toEqual(['q1', 'q2']);

    expect(filterSavedQueryOverviewRows({
      rows,
      scope: 'all',
      searchText: 'finance invoices',
    }).map((r) => r.query.id)).toEqual(['q1']);

    expect(formatSqlPreview('SELECT ' + 'a'.repeat(300)).endsWith('…')).toBe(true);
  });

  it('groups queries by connection and database sub-groups, or by manual folder', () => {
    const connections = [
      makeConnection('conn-1', 'Local'),
      makeConnection('conn-2', 'KingBase'),
    ];
    const rows = buildSavedQueryOverviewRows({
      savedQueries: [
        makeQuery({ id: 'q1', name: 'Orders', connectionId: 'conn-1', dbName: 'shop', createdAt: 3000 }),
        makeQuery({ id: 'q2', name: 'Audit', connectionId: 'conn-1', dbName: 'admin', createdAt: 2000 }),
        makeQuery({ id: 'q3', name: 'RFM', connectionId: 'conn-2', dbName: 'lab', createdAt: 1000 }),
      ],
      connections,
      savedQueryGroups: [{ id: 'g1', name: 'Finance', queryIds: ['q3'] }],
      untitledLabel: 'Untitled',
      unknownConnectionLabel: 'Unknown',
    });

    const byConn = groupSavedQueryOverviewRows({
      rows,
      connections,
      mode: 'connection',
      activeConnectionId: 'conn-2',
      defaultDatabaseLabel: 'Default',
      ungroupedLabel: 'Ungrouped',
    });
    // Active connection floats first; single-db connection puts db in subtitle, multi-db shows sub-groups
    expect(byConn.map((s) => ({ key: s.key, title: s.title, subtitle: s.subtitle, subLabels: s.subGroups.map((sg) => sg.label) }))).toEqual([
      { key: 'conn:conn-2', title: 'KingBase', subtitle: 'lab', subLabels: [''] },
      { key: 'conn:conn-1', title: 'Local', subtitle: undefined, subLabels: ['admin', 'shop'] },
    ]);

    const byFolder = groupSavedQueryOverviewRows({
      rows,
      connections,
      mode: 'folder',
      defaultDatabaseLabel: 'Default',
      ungroupedLabel: 'Ungrouped',
    });
    expect(byFolder.map((s) => ({ title: s.title, count: s.totalCount }))).toEqual([
      { title: 'Finance', count: 1 },
      { title: 'Ungrouped', count: 2 },
    ]);
  });
});
