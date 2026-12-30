import {
  CancelImportJob,
  PreviewImportFileWithOptions,
} from '../../../wailsjs/go/app/App';
import type { ConnectionConfig } from '../../types';
import { isHiveConnectionType } from '../../utils/hiveConnection';
import {
  type DataImportPreferences,
  DEFAULT_DATA_IMPORT_PREFERENCES,
} from '../dataImportPreferences';

export interface PreviewData {
  columns: string[];
  totalRows: number;
  totalRowsKnown: boolean;
  fileSize: number;
  sourceIdentityToken: string;
  previewRows: any[];
}

type ImportParserOptions = Omit<DataImportPreferences, "nullToken" | "sheetName" | "createRollbackSnapshot"> & {
  nullToken?: string;
  sheetName?: string;
  losslessHive?: boolean;
  // Optional metadata rows outside the header row (1-based, 0 means none).
  typeRow?: number;
  commentRow?: number;
};

export const previewImportFileWithOptions = (
  PreviewImportFileWithOptions as unknown as (
    filePath: string,
    options: ImportParserOptions,
  ) => Promise<any>
);

export const cancelImportJob = (
  CancelImportJob as unknown as (jobId: string) => Promise<any>
);

export const buildImportParserOptions = (
  importOptions: DataImportPreferences | undefined,
  continueOnError: boolean,
  connection?: Pick<ConnectionConfig, 'type' | 'driver'> | null,
): ImportParserOptions => {
  const normalized = {
    ...DEFAULT_DATA_IMPORT_PREFERENCES,
    ...importOptions,
    continueOnError,
  };
  return {
    ...(isHiveConnectionType(connection?.type) || (connection?.type === 'custom' && isHiveConnectionType(connection.driver)) ? { losslessHive: true } : {}),
    continueOnError: normalized.continueOnError,
    conflictPolicy: normalized.conflictPolicy,
    conflictKeyColumns: Array.from(new Set(
      normalized.conflictKeyColumns.map((column) => column.trim()).filter(Boolean),
    )),
    encoding: normalized.encoding,
    delimiter: normalized.delimiter,
    headerRow: normalized.headerRow,
    emptyStringAsNull: normalized.emptyStringAsNull,
    ...(normalized.nullToken !== "" ? { nullToken: normalized.nullToken } : {}),
    ...(normalized.sheetName !== "" ? { sheetName: normalized.sheetName } : {}),
  };
};

export interface ImportProgress {
  jobId?: string;
  current: number;
  total: number;
  success: number;
  errors: number;
  skipped?: number;
  totalRowsKnown?: boolean;
  bytesRead?: number;
  totalBytes?: number;
  bytesPerSecond?: number;
  etaSeconds?: number;
  stage?: string;
  stageDetail?: string;
  snapshotTable?: string;
  snapshotRows?: number;
}

export const createImportJobId = (): string => {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `import-${globalThis.crypto.randomUUID()}`;
  }
  return `import-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
};
