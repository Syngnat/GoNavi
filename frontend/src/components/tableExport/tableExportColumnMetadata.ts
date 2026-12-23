import { useState } from 'react';
import type { ColumnDefinition } from '../../types';
import { normalizeColumnDefinitions } from '../../utils/columnDefinition';
import type { DataExportColumnHeaderMode } from '../dataExportOptions';

const COMMENT_HEADER_EXPORT_FORMATS = new Set(['xlsx', 'csv', 'md', 'html']);

export const supportsTableExportCommentHeaders = (format: string): boolean => (
  COMMENT_HEADER_EXPORT_FORMATS.has(String(format || '').trim().toLowerCase())
);

export const useTableExportHeaderOptions = () => {
  const [useColumnComments, setUseColumnComments] = useState(false);
  const [includeColumnNameWithComment, setIncludeColumnNameWithComment] = useState(false);
  const [includeColumnTypeInHeader, setIncludeColumnTypeInHeader] = useState(false);
  return {
    useColumnComments,
    setUseColumnComments,
    includeColumnNameWithComment,
    setIncludeColumnNameWithComment,
    includeColumnTypeInHeader,
    setIncludeColumnTypeInHeader,
  };
};

export const normalizeUniqueTableExportColumnDefinitions = (raw: unknown): ColumnDefinition[] => {
  const seen = new Set<string>();
  return normalizeColumnDefinitions(raw).filter((definition) => {
    const name = String(definition.name || '').trim();
    if (!name || seen.has(name)) return false;
    seen.add(name);
    return true;
  });
};

const indexColumnDefinitions = (definitions: ColumnDefinition[] | undefined) => {
  const exact = new Map<string, ColumnDefinition>();
  const lower = new Map<string, ColumnDefinition>();
  for (const definition of definitions || []) {
    const name = String(definition?.name || '').trim();
    if (!name) continue;
    if (!exact.has(name)) exact.set(name, definition);
    const key = name.toLowerCase();
    if (!lower.has(key)) lower.set(key, definition);
  }
  return { exact, lower };
};

export const buildTableExportColumnComments = (
  definitions: ColumnDefinition[] | undefined,
  selectedColumns: string[],
): Record<string, string> | undefined => {
  if (!definitions || definitions.length === 0) return undefined;
  const targets = selectedColumns.length > 0
    ? selectedColumns
    : definitions.map((item) => item.name);
  const { exact, lower } = indexColumnDefinitions(definitions);
  const comments: Record<string, string> = {};
  for (const column of targets) {
    const def = exact.get(column) || lower.get(String(column || '').trim().toLowerCase());
    const comment = String(def?.comment || '').trim();
    if (comment) {
      comments[column] = comment;
    }
  }
  return Object.keys(comments).length > 0 ? comments : undefined;
};

export const buildTableExportColumnTypes = (
  definitions: ColumnDefinition[] | undefined,
  selectedColumns: string[],
): Record<string, string> | undefined => {
  if (!definitions || definitions.length === 0) return undefined;
  const targets = selectedColumns.length > 0
    ? selectedColumns
    : definitions.map((item) => item.name);
  const { exact, lower } = indexColumnDefinitions(definitions);
  const types: Record<string, string> = {};
  for (const column of targets) {
    const def = exact.get(column) || lower.get(String(column || '').trim().toLowerCase());
    const typeName = String(def?.type || '').trim();
    if (typeName) {
      types[column] = typeName;
    }
  }
  return Object.keys(types).length > 0 ? types : undefined;
};

export const buildTableExportHeaderPayload = ({
  format,
  definitions,
  selectedColumns,
  useColumnComments,
  includeColumnNameWithComment,
  includeColumnTypeInHeader,
}: {
  format: string;
  definitions: ColumnDefinition[] | undefined;
  selectedColumns: string[];
  useColumnComments: boolean;
  includeColumnNameWithComment: boolean;
  includeColumnTypeInHeader: boolean;
}): {
  columnComments?: Record<string, string>;
  columnTypes?: Record<string, string>;
  columnHeaderMode?: DataExportColumnHeaderMode;
  includeColumnTypeInHeader?: boolean;
} => {
  const supportsHeaders = supportsTableExportCommentHeaders(format);
  const needsColumnTypes = format === 'xlsx' || (supportsHeaders && includeColumnTypeInHeader);
  const columnTypes = needsColumnTypes
    ? buildTableExportColumnTypes(definitions, selectedColumns)
    : undefined;
  if (!supportsHeaders) {
    return columnTypes ? { columnTypes } : {};
  }
  const columnComments = useColumnComments
    ? buildTableExportColumnComments(definitions, selectedColumns)
    : undefined;
  const columnHeaderMode: DataExportColumnHeaderMode | undefined = useColumnComments && includeColumnNameWithComment
    ? 'comment_name'
    : undefined;
  return {
    ...(columnComments ? { columnComments } : {}),
    ...(columnTypes ? { columnTypes } : {}),
    ...(columnHeaderMode ? { columnHeaderMode } : {}),
    ...(includeColumnTypeInHeader ? { includeColumnTypeInHeader: true } : {}),
  };
};
