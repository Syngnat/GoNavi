import React, { useEffect, useRef } from 'react';
import { Modal, message } from 'antd';

import { ExportQueryWithOptions } from '../../../wailsjs/go/app/App';
import { app as wailsAppModels } from '../../../wailsjs/go/models';
import { t as defaultTranslate } from '../../i18n';
import { useOptionalI18n } from '../../i18n/provider';
import { useStore } from '../../store';
import { isHiveConnectionType } from '../../utils/hiveConnection';
import { showDataExportDialog } from '../DataExportDialog';
import {
  DEFAULT_DATA_EXPORT_FORMAT,
  DEFAULT_XLSX_ROWS_PER_SHEET,
} from '../dataExportOptions';
import { useExportProgressDialog } from '../ExportProgressModal';
import {
  type QueryEditorStreamingExportRequest,
  buildQueryEditorStreamingExportConnectionConfig,
  buildQueryEditorStreamingExportFileOptions,
  resolveStreamingExportDialect,
} from './queryEditorStreamingExport';

export interface QueryEditorStreamingExportRunnerProps {
  request: QueryEditorStreamingExportRequest | null;
  onDone?: () => void;
}

const QueryEditorStreamingExportRunner: React.FC<QueryEditorStreamingExportRunnerProps> = ({
  request,
  onDone,
}) => {
  const i18n = useOptionalI18n();
  const t = i18n?.t ?? defaultTranslate;
  const connections = useStore((state) => state.connections);
  const [modal, modalContextHolder] = Modal.useModal();
  const { exportProgressModal, runExportWithProgress } = useExportProgressDialog();
  const mountedRef = useRef(true);
  const handledRequestIdRef = useRef('');
  const connectionsRef = useRef(connections);
  connectionsRef.current = connections;
  const modalRef = useRef(modal);
  modalRef.current = modal;
  const runExportRef = useRef(runExportWithProgress);
  runExportRef.current = runExportWithProgress;
  const translateRef = useRef(t);
  translateRef.current = t;
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!request || !request.requestId || handledRequestIdRef.current === request.requestId) {
      return;
    }
    handledRequestIdRef.current = request.requestId;

    const run = async () => {
      const translate = translateRef.current;
      try {
        const conn = connectionsRef.current.find((item) => item.id === request.connectionId);
        if (!conn) {
          void message.error(translate('query_editor.message.connection_not_found'));
          return;
        }

        const dialect = resolveStreamingExportDialect(conn.config);
        const targetTable = String(request.tableName || '').trim();
        const defaultName = String(request.defaultName || targetTable || 'query_result').trim() || 'query_result';
        const availableColumns = Array.isArray(request.availableColumns) && request.availableColumns.length > 0
          ? request.availableColumns
          : undefined;
        const hasColumnComments = Boolean(
          request.columnMetaMap
          && Object.values(request.columnMetaMap).some((meta) => String(meta?.comment || '').trim()),
        );
        const allowInsertSql = dialect !== 'mongodb' && (!isHiveConnectionType(dialect) || Boolean(targetTable));

        const values = await showDataExportDialog(modalRef.current, {
          title: translate('file.backend.dialog.export_query_result'),
          scopeOptions: [
            {
              value: 'all',
              label: translate('query_editor.export.scope.streaming_all'),
              description: translate('query_editor.export.scope.streaming_all_description'),
            },
          ],
          availableColumns,
          allowInsertSql,
          allowColumnCommentHeaders: Boolean(targetTable || hasColumnComments),
          initialValues: {
            format: DEFAULT_DATA_EXPORT_FORMAT,
            scope: 'all',
            xlsxMaxRowsPerSheet: DEFAULT_XLSX_ROWS_PER_SHEET,
          },
        });
        if (!mountedRef.current || !values) {
          return;
        }

        const rpcConfig = buildQueryEditorStreamingExportConnectionConfig(
          conn.config,
          request.dbName,
          request.schemaName,
          request.connectionParamsOverride,
        );
        const fileOptions = buildQueryEditorStreamingExportFileOptions(
          values,
          dialect,
          targetTable,
          availableColumns,
          request.columnMetaMap,
        );

        await runExportRef.current({
          title: translate('file.backend.dialog.export_query_result'),
          targetName: defaultName,
          format: fileOptions.format,
          run: (jobId: string) => {
            const payload = wailsAppModels.ExportFileOptions.createFrom({
              ...fileOptions,
              jobId,
              totalRowsHint: 0,
              totalRowsKnown: false,
            });
            // Keep newly added Go ExportFileOptions fields until wailsjs/go/models.ts is regenerated.
            const extraHeaderFields: Record<string, unknown> = {};
            if (fileOptions.columnTypes) extraHeaderFields.columnTypes = fileOptions.columnTypes;
            if (fileOptions.columnHeaderMode) extraHeaderFields.columnHeaderMode = fileOptions.columnHeaderMode;
            if (fileOptions.includeColumnTypeInHeader) extraHeaderFields.includeColumnTypeInHeader = true;
            const exportOptions = Object.keys(extraHeaderFields).length > 0
              ? ({ ...payload, ...extraHeaderFields } as any)
              : payload;
            return ExportQueryWithOptions(
              rpcConfig,
              request.dbName || '',
              request.sql,
              defaultName,
              exportOptions,
            );
          },
        });
      } finally {
        onDoneRef.current?.();
      }
    };

    void run();
  }, [request]);

  return (
    <>
      {modalContextHolder}
      {exportProgressModal}
    </>
  );
};

QueryEditorStreamingExportRunner.displayName = 'QueryEditorStreamingExportRunner';

export default QueryEditorStreamingExportRunner;
