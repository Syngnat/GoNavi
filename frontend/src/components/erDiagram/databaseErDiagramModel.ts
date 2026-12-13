import type { ColumnDefinition, ForeignKeyDefinition } from '../../types';
import {
  normalizeErQualifiedName,
  normalizeForeignKeyDefinitions,
  resolveErActualTableName,
} from '../dataGridErDiagramModel';
import { inferImplicitErRelations } from './erRelationInference';

export type DatabaseErFieldDisplayMode = 'keys' | 'preview' | 'all';
export type DatabaseErRelationSource = 'physical' | 'inferred';

export interface DatabaseErTableSnapshot {
  tableName: string;
  comment: string;
  columns: ColumnDefinition[];
  foreignKeys: ForeignKeyDefinition[];
  uniqueKeyGroups: string[][];
}

export interface DatabaseErSnapshotData {
  database: string;
  schema: string;
  tables: DatabaseErTableSnapshot[];
  totalTableCount: number;
  partial: boolean;
  warnings: string[];
}

export interface DatabaseErRelation {
  sourceTableName: string;
  targetTableName: string;
  columnName: string;
  refColumnName: string;
  constraintName: string;
  direction: 'outgoing' | 'self';
  relationSource: DatabaseErRelationSource;
}

export interface DatabaseErNodeField {
  name: string;
  type: string;
  comment: string;
  nullable: boolean;
  isPrimary: boolean;
  isForeign: boolean;
  isInferredForeign: boolean;
  isRelationField: boolean;
}

export interface DatabaseErNode {
  id: string;
  tableName: string;
  schemaName: string;
  shortName: string;
  comment: string;
  incomingCount: number;
  outgoingCount: number;
  relationCount: number;
  externalRelationCount: number;
  isIsolated: boolean;
  columns: DatabaseErNodeField[];
  previewColumnCount: number;
  hiddenColumnCount: number;
}

export interface DatabaseErEdge {
  id: string;
  source: string;
  target: string;
  label: string;
  direction: 'outgoing' | 'self';
  relationSource: DatabaseErRelationSource;
  relations: DatabaseErRelation[];
}

export interface DatabaseErGraphResult {
  nodes: DatabaseErNode[];
  edges: DatabaseErEdge[];
  totalTableCount: number;
  selectedTableCount: number;
  visibleTableCount: number;
  physicalRelationCount: number;
  inferredRelationCount: number;
  isolatedTableCount: number;
  hiddenIsolatedCount: number;
  allPhysicalRelations: DatabaseErRelation[];
  allInferredRelations: DatabaseErRelation[];
}

export const DATABASE_ER_LARGE_DB_THRESHOLD = 60;
const DEFAULT_PREVIEW_COLUMNS = 10;

const normalizeCol = (name: string): string => String(name || '')
  .trim()
  .replace(/^[`"'[]+|[`"'[\]]+$/g, '')
  .toLowerCase();

export const getDatabaseErNodeId = (tableName: string): string => `db-er:${normalizeErQualifiedName(tableName)}`;

export const splitDatabaseErTableName = (tableName: string): { schemaName: string; shortName: string } => {
  const trimmed = String(tableName || '').trim();
  const dot = trimmed.indexOf('.');
  if (dot > 0 && dot < trimmed.length - 1) {
    return {
      schemaName: trimmed.slice(0, dot).replace(/^[`"'[]+|[`"'[\]]+$/g, ''),
      shortName: trimmed.slice(dot + 1).replace(/^[`"'[]+|[`"'[\]]+$/g, ''),
    };
  }
  return {
    schemaName: '',
    shortName: trimmed.replace(/^[`"'[]+|[`"'[\]]+$/g, ''),
  };
};

const isPrimaryColumn = (col: ColumnDefinition, uniqueKeyGroups: string[][]): boolean => {
  if (String(col?.key || '').trim().toUpperCase() === 'PRI') {
    return true;
  }
  return uniqueKeyGroups.some((group) => group.length === 1 && normalizeCol(group[0]) === normalizeCol(col.name));
};

export const normalizeDatabaseErSnapshotPayload = (
  raw: unknown,
  fallbackDbName: string,
  fallbackSchemaName = '',
): DatabaseErSnapshotData => {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawTables = Array.isArray(obj.tables) ? obj.tables : [];
  const tables: DatabaseErTableSnapshot[] = rawTables
    .map<DatabaseErTableSnapshot | null>((item) => {
      const rec = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      const tableName = String(rec.tableName || '').trim();
      if (!tableName) {
        return null;
      }
      const columns: ColumnDefinition[] = Array.isArray(rec.columns)
        ? (rec.columns as ColumnDefinition[]).map<ColumnDefinition>((col) => ({
          name: String(col?.name || '').trim(),
          type: String(col?.type || '').trim(),
          nullable: String(col?.nullable || ''),
          key: String(col?.key || ''),
          default: col?.default,
          hasDefault: col?.hasDefault,
          extra: String(col?.extra || ''),
          comment: String(col?.comment || '').trim(),
          charset: col?.charset,
          collation: col?.collation,
        })).filter((col) => Boolean(col.name))
        : [];
      const foreignKeys = normalizeForeignKeyDefinitions(rec.foreignKeys);
      const uniqueKeyGroups = Array.isArray(rec.uniqueKeyGroups)
        ? (rec.uniqueKeyGroups as unknown[])
          .filter(Array.isArray)
          .map((group) => (group as unknown[]).map((col) => String(col || '').trim()).filter(Boolean))
          .filter((group) => group.length > 0)
        : [];
      return {
        tableName,
        comment: String(rec.comment || '').trim(),
        columns,
        foreignKeys,
        uniqueKeyGroups,
      };
    })
    .filter((item): item is DatabaseErTableSnapshot => item !== null);

  return {
    database: String(obj.database || fallbackDbName || '').trim(),
    schema: String(obj.schema || fallbackSchemaName || '').trim(),
    tables,
    totalTableCount: Number(obj.totalTableCount) || tables.length,
    partial: Boolean(obj.partial),
    warnings: Array.isArray(obj.warnings) ? obj.warnings.map((item) => String(item || '')).filter(Boolean) : [],
  };
};

export const collectPhysicalRelationsFromSnapshot = (
  tables: DatabaseErTableSnapshot[],
): DatabaseErRelation[] => {
  const candidateNames = tables.map((table) => table.tableName);
  const knownKeys = new Set(candidateNames.map((name) => normalizeErQualifiedName(name)));
  const seen = new Set<string>();
  const relations: DatabaseErRelation[] = [];

  tables.forEach((table) => {
    const sourceKey = normalizeErQualifiedName(table.tableName);
    table.foreignKeys.forEach((fk) => {
      const resolvedTarget = resolveErActualTableName(fk.refTableName, candidateNames);
      const targetKey = normalizeErQualifiedName(resolvedTarget);
      if (!targetKey || !knownKeys.has(targetKey)) {
        return;
      }
      const dedupeKey = [
        sourceKey,
        targetKey,
        normalizeCol(fk.columnName),
        normalizeCol(fk.refColumnName),
        normalizeCol(fk.constraintName || fk.name),
      ].join('|');
      if (seen.has(dedupeKey)) {
        return;
      }
      seen.add(dedupeKey);
      relations.push({
        sourceTableName: table.tableName,
        targetTableName: resolvedTarget,
        columnName: fk.columnName,
        refColumnName: fk.refColumnName,
        constraintName: fk.constraintName || fk.name || '',
        direction: sourceKey === targetKey ? 'self' : 'outgoing',
        relationSource: 'physical',
      });
    });
  });

  return relations;
};

export const computeInitialSelectedTableKeys = (
  tables: DatabaseErTableSnapshot[],
  physicalRelations: DatabaseErRelation[],
  initialTableNames?: string[],
  threshold = DATABASE_ER_LARGE_DB_THRESHOLD,
): { selectedKeys: string[]; truncatedByLargeDbGuard: boolean } => {
  const candidateNames = tables.map((table) => table.tableName);
  if (initialTableNames && initialTableNames.length > 0) {
    const selected = new Set<string>();
    initialTableNames.forEach((raw) => {
      const resolved = resolveErActualTableName(raw, candidateNames);
      const key = normalizeErQualifiedName(resolved);
      if (key && tables.some((table) => normalizeErQualifiedName(table.tableName) === key)) {
        selected.add(key);
      }
    });
    if (selected.size > 0) {
      return { selectedKeys: Array.from(selected), truncatedByLargeDbGuard: false };
    }
  }

  if (tables.length <= threshold) {
    return {
      selectedKeys: tables.map((table) => normalizeErQualifiedName(table.tableName)),
      truncatedByLargeDbGuard: false,
    };
  }

  const connectedKeys = new Set<string>();
  physicalRelations.forEach((rel) => {
    connectedKeys.add(normalizeErQualifiedName(rel.sourceTableName));
    connectedKeys.add(normalizeErQualifiedName(rel.targetTableName));
  });
  if (connectedKeys.size > 0 && connectedKeys.size <= threshold) {
    return {
      selectedKeys: tables
        .map((table) => normalizeErQualifiedName(table.tableName))
        .filter((key) => connectedKeys.has(key)),
      truncatedByLargeDbGuard: true,
    };
  }

  return {
    selectedKeys: tables.slice(0, threshold).map((table) => normalizeErQualifiedName(table.tableName)),
    truncatedByLargeDbGuard: true,
  };
};

const buildEdgeLabel = (relations: DatabaseErRelation[]): string => {
  const parts = relations.map((rel) => `${rel.columnName} -> ${rel.refColumnName || '?'}`);
  if (parts.length <= 2) {
    return parts.join(', ');
  }
  return `${parts.slice(0, 2).join(', ')} +${parts.length - 2}`;
};

export const buildDatabaseErGraph = (params: {
  tables: DatabaseErTableSnapshot[];
  selectedTableKeys: Set<string>;
  includeInferredRelations: boolean;
  hideIsolatedTables: boolean;
  fieldDisplayMode?: DatabaseErFieldDisplayMode;
  maxPreviewColumns?: number;
}): DatabaseErGraphResult => {
  const {
    tables,
    selectedTableKeys,
    includeInferredRelations,
    hideIsolatedTables,
    fieldDisplayMode = 'preview',
    maxPreviewColumns = DEFAULT_PREVIEW_COLUMNS,
  } = params;

  const allPhysicalRelations = collectPhysicalRelationsFromSnapshot(tables);
  const allInferredRelations = inferImplicitErRelations(tables, allPhysicalRelations);
  const activeAllRelations: DatabaseErRelation[] = includeInferredRelations
    ? [...allPhysicalRelations, ...allInferredRelations]
    : allPhysicalRelations;

  const selectedTables = tables.filter((table) => selectedTableKeys.has(normalizeErQualifiedName(table.tableName)));
  const selectedKeySet = new Set(selectedTables.map((table) => normalizeErQualifiedName(table.tableName)));

  const visibleRelations: DatabaseErRelation[] = [];
  const externalCountByTable = new Map<string, number>();

  activeAllRelations.forEach((rel) => {
    const sourceKey = normalizeErQualifiedName(rel.sourceTableName);
    const targetKey = normalizeErQualifiedName(rel.targetTableName);
    const sourceSelected = selectedKeySet.has(sourceKey);
    const targetSelected = selectedKeySet.has(targetKey);
    if (sourceSelected && targetSelected) {
      visibleRelations.push(rel);
      return;
    }
    if (sourceSelected) {
      externalCountByTable.set(sourceKey, (externalCountByTable.get(sourceKey) || 0) + 1);
    } else if (targetSelected) {
      externalCountByTable.set(targetKey, (externalCountByTable.get(targetKey) || 0) + 1);
    }
  });

  const incomingCountByTable = new Map<string, number>();
  const outgoingCountByTable = new Map<string, number>();
  const physicalFkColsByTable = new Map<string, Set<string>>();
  const inferredFkColsByTable = new Map<string, Set<string>>();
  const relationColsByTable = new Map<string, Set<string>>();

  const addToSetMap = (map: Map<string, Set<string>>, tableKey: string, columnName: string) => {
    const normalized = normalizeCol(columnName);
    if (!tableKey || !normalized) {
      return;
    }
    const existing = map.get(tableKey) || new Set<string>();
    existing.add(normalized);
    map.set(tableKey, existing);
  };

  visibleRelations.forEach((rel) => {
    const sourceKey = normalizeErQualifiedName(rel.sourceTableName);
    const targetKey = normalizeErQualifiedName(rel.targetTableName);
    outgoingCountByTable.set(sourceKey, (outgoingCountByTable.get(sourceKey) || 0) + 1);
    incomingCountByTable.set(targetKey, (incomingCountByTable.get(targetKey) || 0) + 1);
    addToSetMap(relationColsByTable, sourceKey, rel.columnName);
    addToSetMap(relationColsByTable, targetKey, rel.refColumnName);
    if (rel.relationSource === 'physical') {
      addToSetMap(physicalFkColsByTable, sourceKey, rel.columnName);
    } else {
      addToSetMap(inferredFkColsByTable, sourceKey, rel.columnName);
    }
  });

  const allSelectedNodes: DatabaseErNode[] = selectedTables.map((table) => {
    const key = normalizeErQualifiedName(table.tableName);
    const { schemaName, shortName } = splitDatabaseErTableName(table.tableName);
    const incomingCount = incomingCountByTable.get(key) || 0;
    const outgoingCount = outgoingCountByTable.get(key) || 0;
    const relationCount = incomingCount + outgoingCount;
    const physicalFkCols = physicalFkColsByTable.get(key) || new Set<string>();
    const inferredFkCols = inferredFkColsByTable.get(key) || new Set<string>();
    const relationCols = relationColsByTable.get(key) || new Set<string>();

    // 也纳入单表自身定义的外键列，确保目标表未勾选时 FK 徽标仍准确显示。
    table.foreignKeys.forEach((fk) => physicalFkCols.add(normalizeCol(fk.columnName)));

    const mappedColumns: DatabaseErNodeField[] = table.columns.map((col) => {
      const normalized = normalizeCol(col.name);
      const isPrimary = isPrimaryColumn(col, table.uniqueKeyGroups);
      const isForeign = physicalFkCols.has(normalized);
      const isInferredForeign = !isForeign && inferredFkCols.has(normalized);
      const isRelationField = relationCols.has(normalized);
      return {
        name: col.name,
        type: col.type || '',
        comment: col.comment || '',
        nullable: String(col.nullable || '').toUpperCase() !== 'NO',
        isPrimary,
        isForeign,
        isInferredForeign,
        isRelationField,
      };
    });

    const prioritized = mappedColumns.filter((col) => col.isPrimary || col.isForeign || col.isInferredForeign || col.isRelationField);
    const remainder = mappedColumns.filter((col) => !(col.isPrimary || col.isForeign || col.isInferredForeign || col.isRelationField));
    const ordered = [...prioritized, ...remainder];

    let previewColumnCount = Math.min(ordered.length, maxPreviewColumns);
    if (fieldDisplayMode === 'all') {
      previewColumnCount = ordered.length;
    } else if (fieldDisplayMode === 'keys') {
      previewColumnCount = prioritized.length > 0 ? prioritized.length : Math.min(ordered.length, 3);
    }

    return {
      id: getDatabaseErNodeId(table.tableName),
      tableName: table.tableName,
      schemaName,
      shortName: shortName || table.tableName,
      comment: table.comment,
      incomingCount,
      outgoingCount,
      relationCount,
      externalRelationCount: externalCountByTable.get(key) || 0,
      isIsolated: relationCount === 0,
      columns: ordered,
      previewColumnCount,
      hiddenColumnCount: Math.max(0, ordered.length - previewColumnCount),
    };
  });

  const isolatedTableCount = allSelectedNodes.filter((node) => node.isIsolated).length;
  const visibleNodes = hideIsolatedTables
    ? allSelectedNodes.filter((node) => !node.isIsolated)
    : allSelectedNodes;
  const hiddenIsolatedCount = allSelectedNodes.length - visibleNodes.length;

  const edgeBuckets = new Map<string, DatabaseErRelation[]>();
  visibleRelations.forEach((rel) => {
    const source = getDatabaseErNodeId(rel.sourceTableName);
    const target = getDatabaseErNodeId(rel.targetTableName);
    const bucketKey = `${source}|${target}|${rel.direction}|${rel.relationSource}`;
    const bucket = edgeBuckets.get(bucketKey) || [];
    bucket.push(rel);
    edgeBuckets.set(bucketKey, bucket);
  });

  const edges: DatabaseErEdge[] = Array.from(edgeBuckets.entries()).map(([bucketKey, bucketRelations]) => {
    const [source, target, direction, relationSource] = bucketKey.split('|');
    return {
      id: `${bucketKey}|${bucketRelations.length}`,
      source,
      target,
      label: buildEdgeLabel(bucketRelations),
      direction: direction as 'outgoing' | 'self',
      relationSource: relationSource as DatabaseErRelationSource,
      relations: bucketRelations,
    };
  });

  return {
    nodes: visibleNodes,
    edges,
    totalTableCount: tables.length,
    selectedTableCount: selectedTables.length,
    visibleTableCount: visibleNodes.length,
    physicalRelationCount: visibleRelations.filter((rel) => rel.relationSource === 'physical').length,
    inferredRelationCount: visibleRelations.filter((rel) => rel.relationSource === 'inferred').length,
    isolatedTableCount,
    hiddenIsolatedCount,
    allPhysicalRelations,
    allInferredRelations,
  };
};
