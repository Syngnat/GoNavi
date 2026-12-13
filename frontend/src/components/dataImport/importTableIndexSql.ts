import {
  quoteSqlIdentifierPart,
  quoteSqlIdentifierPath,
  resolveSqlDialect,
  unquoteSqlIdentifierPart,
} from '../../utils/sqlDialect';
import { splitQualifiedNameLast } from '../../utils/qualifiedName';
import type {
  ImportTableColumnDraft,
  ImportTableColumnIndexKind,
} from './importTableTypeMapping.types';

const MAX_IMPORT_INDEX_NAME_LENGTH = 60;

const sanitizeIndexNameSegment = (raw: string, fallback: string): string => {
  const unquoted = unquoteSqlIdentifierPart(String(raw || '').trim());
  const cleaned = unquoted
    .replace(/[^\p{L}\p{N}_]+/gu, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || fallback;
};

const buildUniqueIndexName = (
  kind: Exclude<ImportTableColumnIndexKind, ''>,
  tableName: string,
  columnName: string,
  usedNames: Set<string>,
): string => {
  const prefix = kind === 'unique' ? 'uk' : 'idx';
  const unqualifiedTable = splitQualifiedNameLast(tableName).objectName || tableName;
  const tableSlug = sanitizeIndexNameSegment(unqualifiedTable, 'table');
  const columnSlug = sanitizeIndexNameSegment(columnName, 'col');
  const baseName = `${prefix}_${tableSlug}_${columnSlug}`.slice(0, MAX_IMPORT_INDEX_NAME_LENGTH);

  let candidate = baseName;
  let suffix = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    const suffixText = `_${suffix}`;
    candidate = `${baseName.slice(0, Math.max(1, MAX_IMPORT_INDEX_NAME_LENGTH - suffixText.length))}${suffixText}`;
    suffix += 1;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
};

export interface BuildImportTableIndexStatementsInput {
  dbType: string;
  tableName: string;
  columns: ImportTableColumnDraft[];
}

export const buildImportTableIndexStatements = ({
  dbType,
  tableName,
  columns,
}: BuildImportTableIndexStatementsInput): string[] => {
  const trimmedTableName = String(tableName || '').trim();
  if (!trimmedTableName) return [];

  const dialect = resolveSqlDialect(dbType);
  const tableRef = quoteSqlIdentifierPath(dialect, trimmedTableName);
  const usedNames = new Set<string>();

  return columns
    .filter((column) => (
      !column.primaryKey
      && (column.indexKind === 'normal' || column.indexKind === 'unique')
      && Boolean(column.name.trim())
    ))
    .map((column) => {
      const kind = column.indexKind as Exclude<ImportTableColumnIndexKind, ''>;
      const indexName = buildUniqueIndexName(kind, trimmedTableName, column.name.trim(), usedNames);
      const indexRef = quoteSqlIdentifierPart(dialect, indexName);
      const columnRef = quoteSqlIdentifierPart(dialect, column.name.trim());
      const uniquePrefix = kind === 'unique' ? 'UNIQUE ' : '';
      return `CREATE ${uniquePrefix}INDEX ${indexRef} ON ${tableRef} (${columnRef});`;
    });
};
