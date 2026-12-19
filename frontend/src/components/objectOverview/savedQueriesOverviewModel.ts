import type { SavedConnection, SavedQuery, SavedQueryGroup } from '../../types';

export type SavedQueriesScopeMode = 'all' | 'current-db' | 'current-connection';
export type SavedQueriesGroupMode = 'connection' | 'folder';

export interface SavedQueryOverviewRow {
  query: SavedQuery;
  connection?: SavedConnection;
  displayName: string;
  connectionName: string;
  dbName: string;
  groupPath: string;
  sqlPreview: string;
  unmatched: boolean;
}

export interface SavedQueryOverviewSubGroup {
  key: string;
  label: string;
  rows: SavedQueryOverviewRow[];
}

export interface SavedQueryOverviewSection {
  key: string;
  kind: 'connection' | 'unmatched' | 'folder' | 'ungrouped';
  title: string;
  subtitle?: string;
  connection?: SavedConnection;
  totalCount: number;
  subGroups: SavedQueryOverviewSubGroup[];
}

export interface BuildSavedQueryRowsInput {
  savedQueries: readonly SavedQuery[];
  connections: readonly SavedConnection[];
  savedQueryGroups?: readonly SavedQueryGroup[];
  untitledLabel: string;
  unknownConnectionLabel: string;
}

export interface FilterSavedQueryRowsInput {
  rows: readonly SavedQueryOverviewRow[];
  scope: SavedQueriesScopeMode;
  activeConnectionId?: string;
  activeDbName?: string;
  searchText: string;
}

export interface GroupSavedQueryRowsInput {
  rows: readonly SavedQueryOverviewRow[];
  connections: readonly SavedConnection[];
  mode: SavedQueriesGroupMode;
  activeConnectionId?: string;
  defaultDatabaseLabel: string;
  ungroupedLabel: string;
}

const MAX_SQL_PREVIEW_CHARS = 260;

export const formatSqlPreview = (sql: string): string => {
  const collapsed = String(sql || '').replace(/\s+/g, ' ').trim();
  if (collapsed.length <= MAX_SQL_PREVIEW_CHARS) return collapsed;
  return `${collapsed.slice(0, MAX_SQL_PREVIEW_CHARS - 1)}…`;
};

const buildGroupPathMap = (groups: readonly SavedQueryGroup[]): Map<string, string> => {
  const byId = new Map(groups.map((group) => [group.id, group]));
  const pathByGroupId = new Map<string, string>();
  const resolveGroupPath = (groupId: string, visited = new Set<string>()): string => {
    const cached = pathByGroupId.get(groupId);
    if (cached !== undefined) return cached;
    const group = byId.get(groupId);
    if (!group || visited.has(groupId)) return '';
    visited.add(groupId);
    const ownName = String(group.name || '').trim();
    const parentPath = group.parentGroupId ? resolveGroupPath(group.parentGroupId, visited) : '';
    const fullPath = parentPath && ownName ? `${parentPath} / ${ownName}` : (ownName || parentPath);
    pathByGroupId.set(groupId, fullPath);
    return fullPath;
  };

  const queryToGroupPath = new Map<string, string>();
  groups.forEach((group) => {
    const path = resolveGroupPath(group.id);
    if (!path) return;
    (group.queryIds || []).forEach((queryId) => {
      if (queryId && !queryToGroupPath.has(queryId)) {
        queryToGroupPath.set(queryId, path);
      }
    });
  });
  return queryToGroupPath;
};

export const buildSavedQueryOverviewRows = ({
  savedQueries,
  connections,
  savedQueryGroups = [],
  untitledLabel,
  unknownConnectionLabel,
}: BuildSavedQueryRowsInput): SavedQueryOverviewRow[] => {
  const connById = new Map(connections.map((conn) => [conn.id, conn]));
  const groupPathByQueryId = buildGroupPathMap(savedQueryGroups);

  return savedQueries
    .map((query): SavedQueryOverviewRow => {
      const conn = connById.get(query.connectionId);
      const unmatched = !conn || query.bindingStatus === 'orphan';
      const displayName = String(query.name || '').trim() || untitledLabel;
      const connectionName = conn
        ? (String(conn.name || '').trim() || conn.id)
        : (String(query.originalConnectionId || query.connectionId || '').trim() || unknownConnectionLabel);
      const dbName = String(query.dbName || '').trim();
      return {
        query,
        connection: conn,
        displayName,
        connectionName,
        dbName,
        groupPath: groupPathByQueryId.get(query.id) || '',
        sqlPreview: formatSqlPreview(query.sql),
        unmatched,
      };
    })
    .sort((left, right) => {
      const timeDiff = (Number(right.query.createdAt) || 0) - (Number(left.query.createdAt) || 0);
      if (timeDiff !== 0) return timeDiff;
      return left.displayName.localeCompare(right.displayName, undefined, { sensitivity: 'base' });
    });
};

export const filterSavedQueryOverviewRows = ({
  rows,
  scope,
  activeConnectionId,
  activeDbName,
  searchText,
}: FilterSavedQueryRowsInput): SavedQueryOverviewRow[] => {
  const connId = String(activeConnectionId || '').trim();
  const dbName = String(activeDbName || '').trim();
  const tokens = String(searchText || '').trim().toLowerCase().split(/\s+/).filter(Boolean);

  return rows.filter((row) => {
    if (scope === 'current-connection' && connId && row.query.connectionId !== connId) {
      return false;
    }
    if (scope === 'current-db' && connId) {
      if (row.query.connectionId !== connId) return false;
      if (dbName && row.dbName !== dbName) return false;
    }
    if (tokens.length === 0) return true;
    const haystack = [
      row.displayName,
      row.connectionName,
      row.dbName,
      row.groupPath,
      row.query.sql,
    ].join(' ').toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });
};

export const groupSavedQueryOverviewRows = ({
  rows,
  connections,
  mode,
  activeConnectionId,
  defaultDatabaseLabel,
  ungroupedLabel,
}: GroupSavedQueryRowsInput): SavedQueryOverviewSection[] => {
  if (rows.length === 0) return [];

  if (mode === 'folder') {
    const folderBuckets = new Map<string, SavedQueryOverviewRow[]>();
    const ungroupedRows: SavedQueryOverviewRow[] = [];
    rows.forEach((row) => {
      if (row.groupPath) {
        folderBuckets.set(row.groupPath, [...(folderBuckets.get(row.groupPath) || []), row]);
      } else {
        ungroupedRows.push(row);
      }
    });

    const sections: SavedQueryOverviewSection[] = Array.from(folderBuckets.entries())
      .sort(([left], [right]) => left.localeCompare(right, undefined, { sensitivity: 'base' }))
      .map(([folderPath, items]) => ({
        key: `folder:${folderPath}`,
        kind: 'folder',
        title: folderPath,
        totalCount: items.length,
        subGroups: [{ key: `folder:${folderPath}:all`, label: '', rows: items }],
      }));

    if (ungroupedRows.length > 0) {
      sections.push({
        key: 'folder:__ungrouped__',
        kind: 'ungrouped',
        title: ungroupedLabel,
        totalCount: ungroupedRows.length,
        subGroups: [{ key: 'folder:__ungrouped__:all', label: '', rows: ungroupedRows }],
      });
    }
    return sections;
  }

  // Group by connection -> database, keeping the sidebar's connection order (with active connection first).
  const connectionOrder = new Map<string, number>();
  connections.forEach((conn, index) => connectionOrder.set(conn.id, index));
  const activeConnId = String(activeConnectionId || '').trim();

  type ConnectionBucket = {
    key: string;
    kind: 'connection' | 'unmatched';
    title: string;
    connection?: SavedConnection;
    connectionId: string;
    dbs: Map<string, SavedQueryOverviewRow[]>;
  };

  const buckets = new Map<string, ConnectionBucket>();
  rows.forEach((row) => {
    const isUnmatched = row.unmatched;
    const bucketKey = isUnmatched ? `unmatched:${row.connectionName}` : `conn:${row.query.connectionId}`;
    let bucket = buckets.get(bucketKey);
    if (!bucket) {
      bucket = {
        key: bucketKey,
        kind: isUnmatched ? 'unmatched' : 'connection',
        title: row.connectionName,
        connection: row.connection,
        connectionId: row.query.connectionId,
        dbs: new Map(),
      };
      buckets.set(bucketKey, bucket);
    }
    const dbKey = row.dbName || defaultDatabaseLabel;
    bucket.dbs.set(dbKey, [...(bucket.dbs.get(dbKey) || []), row]);
  });

  const sortedBuckets = Array.from(buckets.values()).sort((left, right) => {
    if (left.kind !== right.kind) return left.kind === 'connection' ? -1 : 1;
    if (activeConnId) {
      const leftActive = left.kind === 'connection' && left.connectionId === activeConnId;
      const rightActive = right.kind === 'connection' && right.connectionId === activeConnId;
      if (leftActive !== rightActive) return leftActive ? -1 : 1;
    }
    const leftIdx = connectionOrder.get(left.connectionId);
    const rightIdx = connectionOrder.get(right.connectionId);
    if (leftIdx !== undefined && rightIdx !== undefined && leftIdx !== rightIdx) {
      return leftIdx - rightIdx;
    }
    return left.title.localeCompare(right.title, undefined, { sensitivity: 'base' });
  });

  return sortedBuckets.map((bucket) => {
    const dbEntries = Array.from(bucket.dbs.entries()).sort(([left], [right]) => (
      left.localeCompare(right, undefined, { sensitivity: 'base' })
    ));
    const totalCount = dbEntries.reduce((sum, [, items]) => sum + items.length, 0);
    const singleDbSubtitle = dbEntries.length === 1 ? dbEntries[0][0] : undefined;
    const subGroups: SavedQueryOverviewSubGroup[] = dbEntries.map(([dbLabel, items]) => ({
      key: `${bucket.key}:db:${dbLabel}`,
      label: dbEntries.length > 1 ? dbLabel : '',
      rows: items,
    }));
    return {
      key: bucket.key,
      kind: bucket.kind,
      title: bucket.title,
      subtitle: singleDbSubtitle,
      connection: bucket.connection,
      totalCount,
      subGroups,
    };
  });
};
