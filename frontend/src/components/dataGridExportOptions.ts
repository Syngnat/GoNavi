import {
  type DataExportFileOptions,
  resolveDataExportColumns,
  resolveDataExportFileOptions,
} from './dataExportOptions';
import { isHiveConnectionType } from '../utils/hiveConnection';

type ColumnCommentMetadata = { comment?: string };

type DataGridExportMetadata = {
  columnMetaMap: Record<string, ColumnCommentMetadata>;
  columnMetaMapByLowerName: Record<string, ColumnCommentMetadata>;
  displayOutputColumnNames: string[];
  dbType: string;
  hasResolvedInsertSQLTarget: boolean;
  tableName?: string;
  insertSQLColumnTypes: Record<string, string>;
  insertSQLTargetColumns: Record<string, string>;
};

export function buildDataGridBackendExportOptions(
  input: DataExportFileOptions,
  metadata: DataGridExportMetadata,
): DataExportFileOptions {
  const options = resolveDataExportFileOptions(input);
  // Hive exports need explicit NULL/text fidelity in every built-in format.
  // Plugin exporters own their own encoding, so they must not inherit it.
  const hiveLossless =
    !String(options.format).startsWith('plugin:') && isHiveConnectionType(metadata.dbType)
      ? { losslessHive: true }
      : {};
  const {
    columnHeaderMode: requestedHeaderMode,
    includeColumnTypeInHeader: requestedIncludeType,
    ...baseOptions
  } = options;
  if (options.format === 'sql') {
    return {
      ...baseOptions,
      ...hiveLossless,
      insertSQLDialect: metadata.dbType,
      insertSQLTargetTable: metadata.hasResolvedInsertSQLTarget ? String(metadata.tableName || '').trim() : '',
      insertSQLColumnTypes: metadata.insertSQLColumnTypes,
      insertSQLTargetColumns: metadata.hasResolvedInsertSQLTarget ? metadata.insertSQLTargetColumns : {},
      insertSQLAllowEmptyTargetTable: !metadata.hasResolvedInsertSQLTarget,
    };
  }
  const supportsTabularHeaders = ['xlsx', 'csv', 'md', 'html'].includes(options.format);
  const includeColumnTypeInHeader = supportsTabularHeaders && requestedIncludeType === true;
  const targetColumns = resolveDataExportColumns(options.columns, metadata.displayOutputColumnNames) || [];

  let columnTypes: Record<string, string> | undefined;
  if ((options.format === 'xlsx' || includeColumnTypeInHeader) && metadata.insertSQLColumnTypes) {
    const lowerTypes: Record<string, string> = {};
    for (const [key, value] of Object.entries(metadata.insertSQLColumnTypes)) {
      const normalizedKey = key.trim().toLowerCase();
      const trimmedValue = String(value || '').trim();
      if (normalizedKey && trimmedValue && !(normalizedKey in lowerTypes)) {
        lowerTypes[normalizedKey] = trimmedValue;
      }
    }
    const resolvedTypes: Record<string, string> = {};
    for (const column of targetColumns) {
      const typeName = String(
        metadata.insertSQLColumnTypes[column]
        || lowerTypes[column.trim().toLowerCase()]
        || '',
      ).trim();
      if (typeName) resolvedTypes[column] = typeName;
    }
    if (Object.keys(resolvedTypes).length > 0) {
      columnTypes = resolvedTypes;
    }
  }
  if (!supportsTabularHeaders) {
    return {
      ...baseOptions,
      ...hiveLossless,
    };
  }
  const typeHeaderPatch = includeColumnTypeInHeader ? { includeColumnTypeInHeader: true } : {};
  if (!options.useColumnComments) {
    return {
      ...baseOptions,
      ...hiveLossless,
      ...typeHeaderPatch,
      ...(columnTypes ? { columnTypes } : {}),
    };
  }
  const columnComments: Record<string, string> = {};
  for (const column of targetColumns) {
    const meta = metadata.columnMetaMap[column] || metadata.columnMetaMapByLowerName[column.toLowerCase()];
    const comment = String(meta?.comment || '').trim();
    if (comment) columnComments[column] = comment;
  }
  const headerModePatch = requestedHeaderMode === 'comment_name'
    ? { columnHeaderMode: 'comment_name' as const }
    : {};
  return {
    ...baseOptions,
    ...hiveLossless,
    ...typeHeaderPatch,
    ...headerModePatch,
    ...(columnTypes ? { columnTypes } : {}),
    columnComments,
  };
}
