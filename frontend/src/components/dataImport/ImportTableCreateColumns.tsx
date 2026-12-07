import React from 'react';
import { AutoComplete, Checkbox, Input, Select, Switch } from 'antd';
import type {
  ImportTableColumnDraft,
  ImportTableColumnIndexKind,
} from './importTableTypeMapping';

type Translator = (key: string, params?: Record<string, string | number | boolean | null | undefined>) => string;

interface ImportTableCreateColumnRowProps {
  column: ImportTableColumnDraft;
  typeOptions: Array<{ value: string }>;
  commentsSupported: boolean;
  indexesSupported: boolean;
  indexOptions: Array<{ value: ImportTableColumnIndexKind; label: string }>;
  t: Translator;
  onNameChange: (key: string, value: string) => void;
  onTypeChange: (key: string, value: string) => void;
  onNullableChange: (key: string, value: boolean) => void;
  onPrimaryKeyChange: (key: string, checked: boolean) => void;
  onIndexKindChange: (key: string, value: ImportTableColumnIndexKind) => void;
  onCommentChange: (key: string, value: string) => void;
}

const ImportTableCreateColumnRow: React.FC<ImportTableCreateColumnRowProps> = ({
  column,
  typeOptions,
  commentsSupported,
  indexesSupported,
  indexOptions,
  t,
  onNameChange,
  onTypeChange,
  onNullableChange,
  onPrimaryKeyChange,
  onIndexKindChange,
  onCommentChange,
}) => (
  <tr
    data-import-create-table-column={column.name}
    style={{ borderTop: '1px solid var(--gn-br-1)' }}
  >
    <td style={{ padding: '6px 8px' }}>
      <Input
        data-import-create-table-column-name={column.sourceName}
        title={column.sourceName}
        value={column.name}
        maxLength={512}
        onChange={(event) => onNameChange(column.key, event.target.value)}
        style={{ fontFamily: 'var(--gn-font-mono)' }}
      />
      {column.sourceName !== column.name ? (
        <div style={{ color: 'var(--gn-fg-3)', fontSize: 11 }}>
          {t('data_import.create_table.column.source_name', { name: column.sourceName })}
        </div>
      ) : null}
    </td>
    <td style={{ padding: '6px 8px' }}>
      <AutoComplete
        data-import-create-table-column-type={column.name}
        value={column.type}
        options={typeOptions}
        disabled={column.timestampRequired === true}
        style={{ width: '100%' }}
        onChange={(value) => onTypeChange(column.key, String(value || ''))}
      />
    </td>
    <td style={{ padding: '6px 8px' }}>
      <Switch
        data-import-create-table-column-nullable={column.name}
        checked={column.nullable}
        disabled={column.primaryKey}
        onChange={(checked) => onNullableChange(column.key, checked)}
      />
    </td>
    <td style={{ padding: '6px 8px' }}>
      <Checkbox
        data-import-create-table-column-primary-key={column.name}
        checked={column.primaryKey}
        onChange={(event) => onPrimaryKeyChange(column.key, event.target.checked)}
      />
    </td>
    <td style={{ padding: '6px 8px' }}>
      <Select
        data-import-create-table-column-index={column.name}
        value={column.primaryKey || !indexesSupported ? '' : column.indexKind}
        options={indexOptions}
        disabled={column.primaryKey || !indexesSupported}
        title={!indexesSupported
          ? t('data_import.create_table.column.index_unsupported')
          : column.primaryKey
            ? t('data_import.create_table.column.index_pk_covered')
            : undefined}
        style={{ width: '100%' }}
        onChange={(value) => onIndexKindChange(column.key, (value || '') as ImportTableColumnIndexKind)}
      />
    </td>
    <td style={{ padding: '6px 8px' }}>
      <Input
        data-import-create-table-column-comment={column.name}
        value={column.comment}
        maxLength={1024}
        disabled={!commentsSupported}
        placeholder={commentsSupported
          ? undefined
          : t('data_import.create_table.column.comment_inline_only')}
        onChange={(event) => onCommentChange(column.key, event.target.value)}
      />
    </td>
  </tr>
);

export interface ImportTableCreateColumnsProps {
  columns: ImportTableColumnDraft[];
  typeOptions: Array<{ value: string }>;
  commentsSupported: boolean;
  indexesSupported: boolean;
  t: Translator;
  onNameChange: (key: string, value: string) => void;
  onTypeChange: (key: string, value: string) => void;
  onNullableChange: (key: string, value: boolean) => void;
  onPrimaryKeyChange: (key: string, checked: boolean) => void;
  onIndexKindChange: (key: string, value: ImportTableColumnIndexKind) => void;
  onCommentChange: (key: string, value: string) => void;
}

export const ImportTableCreateColumns: React.FC<ImportTableCreateColumnsProps> = ({
  columns,
  typeOptions,
  commentsSupported,
  indexesSupported,
  t,
  onNameChange,
  onTypeChange,
  onNullableChange,
  onPrimaryKeyChange,
  onIndexKindChange,
  onCommentChange,
}) => {
  const indexOptions: Array<{ value: ImportTableColumnIndexKind; label: string }> = [
    { value: '', label: t('data_import.create_table.index.none') },
    { value: 'normal', label: t('data_import.create_table.index.normal') },
    { value: 'unique', label: t('data_import.create_table.index.unique') },
  ];

  return (
    <div>
      <div style={{ marginBottom: 8, fontWeight: 600 }}>
        {t('data_import.create_table.label.columns')}
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table
          data-import-create-table-columns="true"
          style={{ width: '100%', minWidth: 1020, borderCollapse: 'collapse', fontSize: 12 }}
        >
          <thead>
            <tr style={{ textAlign: 'left', color: 'var(--gn-fg-2)' }}>
              <th style={{ padding: '6px 8px' }}>{t('data_import.create_table.column.name')}</th>
              <th style={{ padding: '6px 8px', minWidth: 180 }}>{t('data_import.create_table.column.type')}</th>
              <th style={{ padding: '6px 8px', width: 90 }}>{t('data_import.create_table.column.nullable')}</th>
              <th style={{ padding: '6px 8px', width: 70 }}>{t('data_import.create_table.column.primary_key')}</th>
              <th style={{ padding: '6px 8px', width: 128 }}>{t('data_import.create_table.column.index')}</th>
              <th style={{ padding: '6px 8px', minWidth: 180 }}>{t('data_import.create_table.column.comment')}</th>
            </tr>
          </thead>
          <tbody>
            {columns.map((column) => (
              <ImportTableCreateColumnRow
                key={column.key}
                column={column}
                typeOptions={typeOptions}
                commentsSupported={commentsSupported}
                indexesSupported={indexesSupported}
                indexOptions={indexOptions}
                t={t}
                onNameChange={onNameChange}
                onTypeChange={onTypeChange}
                onNullableChange={onNullableChange}
                onPrimaryKeyChange={onPrimaryKeyChange}
                onIndexKindChange={onIndexKindChange}
                onCommentChange={onCommentChange}
              />
            ))}
          </tbody>
        </table>
      </div>
      <div style={{ marginTop: 6, color: 'var(--gn-fg-3)', fontSize: 12 }}>
        {t('data_import.create_table.help.pk_not_null')}
      </div>
    </div>
  );
};
