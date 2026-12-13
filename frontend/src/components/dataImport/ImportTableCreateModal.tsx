import React, { useEffect, useRef } from 'react';
import { Alert, Button, Space } from 'antd';
import Modal from '../common/ResizableDraggableModal';
import { useImportTableCreateForm } from './ImportTableCreateForm';
import { ImportTableCreateIdentityFields } from './ImportTableCreateIdentityFields';
import { ImportTableCreateHeaderRows } from './ImportTableCreateHeaderRows';
import { ImportTableCreateColumns } from './ImportTableCreateColumns';
import { ImportTableCreateSqlPreview } from './ImportTableCreateSqlPreview';
import './ImportTableCreateModal.css';
import type {
  ImportTableCreatePayload,
  ImportTableSchemaInference,
} from './importTableTypeMapping';

export interface ImportTableCreateModalProps {
  open: boolean;
  inference: ImportTableSchemaInference | null;
  dialect: string;
  fileName?: string;
  typeRow?: number;
  commentRow?: number;
  reinferring?: boolean;
  t: (key: string, params?: Record<string, string | number | boolean | null | undefined>) => string;
  onApplyRows?: (typeRow: number, commentRow: number) => void;
  onCancel: () => void;
  onConfirm: (payload: ImportTableCreatePayload) => void;
}

export const ImportTableCreateModal: React.FC<ImportTableCreateModalProps> = ({
  open,
  inference,
  dialect,
  fileName,
  typeRow = 0,
  commentRow = 0,
  reinferring = false,
  t,
  onApplyRows = () => undefined,
  onCancel,
  onConfirm,
}) => {
  const form = useImportTableCreateForm({ open, inference, dialect });
  const confirmingRef = useRef(false);
  useEffect(() => {
    confirmingRef.current = false;
  }, [open, inference]);
  const handleConfirm = () => {
    if (confirmingRef.current) return;
    const payload = form.buildPayload();
    if (!payload) return;
    confirmingRef.current = true;
    onConfirm(payload);
  };

  return (
    <Modal
      className="gn-import-table-create-modal"
      title={t('data_import.create_table.title')}
      open={open}
      onCancel={onCancel}
      width={1180}
      footer={(
        <Space>
          <Button data-import-create-table-cancel="true" onClick={onCancel}>
            {t('data_import.create_table.action.cancel')}
          </Button>
          <Button
            data-import-create-table-confirm="true"
            type="primary"
            disabled={form.confirmDisabled}
            onClick={handleConfirm}
          >
            {t('data_import.create_table.action.confirm')}
          </Button>
        </Space>
      )}
    >
      <div data-import-create-table-modal="true" style={{ display: 'grid', gap: 16 }}>
        <div style={{ color: 'var(--gn-fg-3)', fontSize: 12 }}>
          {fileName
            ? t('data_import.create_table.description_with_file', { file: fileName })
            : t('data_import.create_table.description')}
        </div>

        {inference ? (
          <div data-import-create-table-sample="true" style={{ fontSize: 12 }}>
            {t('data_import.create_table.sample_summary', {
              sampled: inference.sampledRows,
              limit: inference.sampleLimit,
            })}
          </div>
        ) : null}

        {inference && inference.warnings.length > 0 ? (
          <Alert
            data-import-create-table-warnings="true"
            type="warning"
            showIcon
            message={t('data_import.create_table.warning.title')}
            description={(
              <ul style={{ margin: 0, paddingInlineStart: 18 }}>
                {inference.warnings.map((warning, index) => (
                  <li key={`${index}-${warning}`}>{warning}</li>
                ))}
              </ul>
            )}
          />
        ) : null}

        {form.timeIndexIssue ? (
          <Alert
            data-import-create-table-time-index-error="true"
            type="error"
            showIcon
            message={form.timeIndexIssue === 'greptimedb'
              ? t('data_import.create_table.error.greptimedb_timestamp')
              : t('data_import.create_table.error.tdengine_timestamp')}
          />
        ) : null}

        {form.hasEmptyType ? (
          <Alert
            type="error"
            showIcon
            message={t('data_import.create_table.error.type_required')}
          />
        ) : null}
        {form.hasEmptyName ? (
          <Alert
            type="error"
            showIcon
            message={t('data_import.create_table.error.name_required')}
          />
        ) : null}
        {form.hasDuplicateNames ? (
          <Alert
            type="error"
            showIcon
            message={t('data_import.create_table.error.duplicate_names')}
          />
        ) : null}

        <ImportTableCreateHeaderRows
          typeRow={typeRow}
          commentRow={commentRow}
          reinferring={reinferring}
          t={t}
          onApply={onApplyRows}
        />

        <ImportTableCreateIdentityFields form={form} t={t} />
        <ImportTableCreateColumns
          columns={form.columns}
          typeOptions={form.typeOptions}
          commentsSupported={form.commentsSupported}
          indexesSupported={form.indexesSupported}
          t={t}
          onNameChange={form.updateName}
          onTypeChange={form.updateType}
          onNullableChange={form.updateNullable}
          onPrimaryKeyChange={form.updatePrimaryKey}
          onIndexKindChange={form.updateIndexKind}
          onCommentChange={form.updateComment}
        />
        <ImportTableCreateSqlPreview sql={form.previewSql} t={t} />
      </div>
    </Modal>
  );
};

export default ImportTableCreateModal;
