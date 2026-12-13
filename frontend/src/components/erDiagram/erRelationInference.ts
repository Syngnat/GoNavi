import type { ColumnDefinition, ForeignKeyDefinition } from '../../types';
import { normalizeErQualifiedName } from '../dataGridErDiagramModel';

export interface ErInferenceTableInput {
  tableName: string;
  columns: ColumnDefinition[];
  foreignKeys: ForeignKeyDefinition[];
  uniqueKeyGroups?: string[][];
}

export interface InferredErRelation {
  sourceTableName: string;
  targetTableName: string;
  columnName: string;
  refColumnName: string;
  constraintName: string;
  direction: 'outgoing' | 'self';
  relationSource: 'inferred';
}

const COMMON_TABLE_PREFIXES = ['t_', 'tb_', 'tbl_', 'sys_', 'biz_', 'app_', 'dim_', 'fact_'];

const normalizeIdentifier = (value: string): string => String(value || '')
  .trim()
  .replace(/^[`"'[]+|[`"'[\]]+$/g, '')
  .toLowerCase();

const extractShortTableName = (tableName: string): string => {
  const normalized = normalizeErQualifiedName(tableName);
  const dot = normalized.lastIndexOf('.');
  return dot >= 0 ? normalized.slice(dot + 1) : normalized;
};

const extractSchemaName = (tableName: string): string => {
  const normalized = normalizeErQualifiedName(tableName);
  const dot = normalized.lastIndexOf('.');
  return dot > 0 ? normalized.slice(0, dot) : '';
};

const resolveBaseTypeFamily = (rawType: string): 'integer' | 'string' | 'other' => {
  const lower = String(rawType || '').trim().toLowerCase();
  if (!lower) {
    return 'other';
  }
  const base = lower.split('(')[0].split(/\s+/)[0];
  if (
    base.includes('int')
    || base === 'serial'
    || base === 'bigserial'
    || base === 'smallserial'
    || base === 'number'
    || base === 'numeric'
    || base === 'decimal'
  ) {
    return 'integer';
  }
  if (
    base.includes('char')
    || base.includes('text')
    || base.includes('uuid')
    || base === 'string'
    || base === 'uniqueidentifier'
    || base === 'clob'
  ) {
    return 'string';
  }
  return 'other';
};

const areColumnTypesCompatible = (sourceType: string, targetType: string): boolean => {
  const left = resolveBaseTypeFamily(sourceType);
  const right = resolveBaseTypeFamily(targetType);
  if (left === 'other' || right === 'other') {
    return true;
  }
  return left === right;
};

const getPrimaryKeyColumns = (table: ErInferenceTableInput): ColumnDefinition[] => {
  const primary = table.columns.filter((col) => String(col.key || '').trim().toUpperCase() === 'PRI');
  if (primary.length > 0) {
    return primary;
  }
  const singleUniqueNames = new Set(
    (table.uniqueKeyGroups || [])
      .filter((group) => group.length === 1)
      .map((group) => normalizeIdentifier(group[0])),
  );
  if (singleUniqueNames.size === 0) {
    return [];
  }
  return table.columns.filter((col) => singleUniqueNames.has(normalizeIdentifier(col.name)));
};

const buildStemVariants = (rawStem: string): string[] => {
  const stem = normalizeIdentifier(rawStem);
  if (!stem || stem.length < 2) {
    return [];
  }
  const variants = new Set<string>([stem]);
  if (stem.endsWith('y') && stem.length > 2) {
    variants.add(`${stem.slice(0, -1)}ies`);
  }
  if (stem.endsWith('s') || stem.endsWith('x') || stem.endsWith('ch') || stem.endsWith('sh')) {
    variants.add(`${stem}es`);
  }
  variants.add(`${stem}s`);
  if (stem.endsWith('ies') && stem.length > 3) {
    variants.add(`${stem.slice(0, -3)}y`);
  }
  if (stem.endsWith('es') && stem.length > 3) {
    variants.add(stem.slice(0, -2));
  }
  if (stem.endsWith('s') && stem.length > 2) {
    variants.add(stem.slice(0, -1));
  }
  return Array.from(variants);
};

const extractForeignKeyStem = (columnName: string): string | null => {
  const raw = String(columnName || '').trim();
  const lower = normalizeIdentifier(raw);
  if (!lower || lower === 'id') {
    return null;
  }
  if (lower.endsWith('_id') && lower.length > 3) {
    return lower.slice(0, -3);
  }
  if (raw.length > 2 && /Id$/.test(raw) && !raw.endsWith('_Id')) {
    const prefix = raw.slice(0, -2);
    const snake = prefix.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
    return snake.length >= 2 ? snake : null;
  }
  return null;
};

const stripCommonTablePrefix = (shortTableName: string): string => {
  for (const prefix of COMMON_TABLE_PREFIXES) {
    if (shortTableName.startsWith(prefix) && shortTableName.length > prefix.length + 1) {
      return shortTableName.slice(prefix.length);
    }
  }
  return shortTableName;
};

type TargetCandidate = {
  tableName: string;
  schemaName: string;
  shortName: string;
  pkColumn: ColumnDefinition;
};

const buildTargetIndex = (tables: ErInferenceTableInput[]): Map<string, TargetCandidate[]> => {
  const index = new Map<string, TargetCandidate[]>();
  const register = (key: string, candidate: TargetCandidate) => {
    if (!key) {
      return;
    }
    const list = index.get(key) || [];
    if (!list.some((item) => normalizeErQualifiedName(item.tableName) === normalizeErQualifiedName(candidate.tableName))) {
      list.push(candidate);
      index.set(key, list);
    }
  };

  tables.forEach((table) => {
    const pkColumns = getPrimaryKeyColumns(table);
    if (pkColumns.length !== 1) {
      return;
    }
    const shortName = extractShortTableName(table.tableName);
    if (!shortName) {
      return;
    }
    const candidate: TargetCandidate = {
      tableName: table.tableName,
      schemaName: extractSchemaName(table.tableName),
      shortName,
      pkColumn: pkColumns[0],
    };
    const stripped = stripCommonTablePrefix(shortName);
    buildStemVariants(shortName).forEach((variant) => register(variant, candidate));
    if (stripped !== shortName) {
      buildStemVariants(stripped).forEach((variant) => register(variant, candidate));
    }
  });

  return index;
};

const resolveUniqueTarget = (
  stem: string,
  sourceSchema: string,
  targetIndex: Map<string, TargetCandidate[]>,
): TargetCandidate | null => {
  const pickUnique = (candidates: TargetCandidate[] | undefined): TargetCandidate | null => {
    if (!candidates || candidates.length === 0) {
      return null;
    }
    if (candidates.length === 1) {
      return candidates[0];
    }
    if (sourceSchema) {
      const sameSchema = candidates.filter((item) => item.schemaName === sourceSchema);
      if (sameSchema.length === 1) {
        return sameSchema[0];
      }
    }
    return null;
  };

  for (const variant of buildStemVariants(stem)) {
    const matched = pickUnique(targetIndex.get(variant));
    if (matched) {
      return matched;
    }
  }

  // 支持前缀修饰列名，如 author_user_id -> user（仅当尾段唯一命中时成立）。
  const parts = stem.split('_').filter(Boolean);
  if (parts.length >= 2) {
    const tail = parts[parts.length - 1];
    if (tail.length >= 3) {
      for (const variant of buildStemVariants(tail)) {
        const matched = pickUnique(targetIndex.get(variant));
        if (matched) {
          return matched;
        }
      }
    }
  }
  return null;
};

// 基于列命名约定（xxx_id / xxxId / parent_id）与主键类型兼容性推断隐式关联。
// 所有推断关系均带有 relationSource='inferred'，不会覆盖或重复已有的物理外键。
export const inferImplicitErRelations = (
  tables: ErInferenceTableInput[],
  physicalRelations: Array<{
    sourceTableName: string;
    targetTableName: string;
    columnName: string;
  }>,
): InferredErRelation[] => {
  if (tables.length === 0) {
    return [];
  }

  const physicalColumnSet = new Set(
    physicalRelations.map((rel) => `${normalizeErQualifiedName(rel.sourceTableName)}|${normalizeIdentifier(rel.columnName)}`),
  );
  const targetIndex = buildTargetIndex(tables);
  const inferred: InferredErRelation[] = [];
  const seen = new Set<string>();

  tables.forEach((table) => {
    const sourceKey = normalizeErQualifiedName(table.tableName);
    const sourceSchema = extractSchemaName(table.tableName);
    const sourcePKs = getPrimaryKeyColumns(table);
    const singlePKName = sourcePKs.length === 1 ? normalizeIdentifier(sourcePKs[0].name) : '';

    table.columns.forEach((column) => {
      const colName = normalizeIdentifier(column.name);
      if (!colName || colName === singlePKName) {
        return;
      }
      if (physicalColumnSet.has(`${sourceKey}|${colName}`)) {
        return;
      }

      const stem = extractForeignKeyStem(column.name);
      if (!stem) {
        return;
      }

      // 常见树形自引用列：parent_id / pid -> 当前表主键
      if ((stem === 'parent' || stem === 'parent_node') && sourcePKs.length === 1) {
        const pk = sourcePKs[0];
        if (areColumnTypesCompatible(column.type, pk.type)) {
          const dedupeKey = `${sourceKey}|${sourceKey}|${colName}|${normalizeIdentifier(pk.name)}`;
          if (!seen.has(dedupeKey)) {
            seen.add(dedupeKey);
            inferred.push({
              sourceTableName: table.tableName,
              targetTableName: table.tableName,
              columnName: column.name,
              refColumnName: pk.name,
              constraintName: `inferred:${table.tableName}.${column.name}`,
              direction: 'self',
              relationSource: 'inferred',
            });
          }
        }
        return;
      }

      const target = resolveUniqueTarget(stem, sourceSchema, targetIndex);
      if (!target) {
        return;
      }
      const targetKey = normalizeErQualifiedName(target.tableName);
      if (targetKey === sourceKey) {
        return;
      }
      if (!areColumnTypesCompatible(column.type, target.pkColumn.type)) {
        return;
      }

      const dedupeKey = `${sourceKey}|${targetKey}|${colName}|${normalizeIdentifier(target.pkColumn.name)}`;
      if (seen.has(dedupeKey)) {
        return;
      }
      seen.add(dedupeKey);
      inferred.push({
        sourceTableName: table.tableName,
        targetTableName: target.tableName,
        columnName: column.name,
        refColumnName: target.pkColumn.name,
        constraintName: `inferred:${table.tableName}.${column.name}`,
        direction: 'outgoing',
        relationSource: 'inferred',
      });
    });
  });

  return inferred;
};
