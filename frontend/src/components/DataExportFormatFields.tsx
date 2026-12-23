import { Checkbox, Form, InputNumber, Select } from 'antd';
import { t } from '../i18n';
import {
  DEFAULT_DATA_EXPORT_CSV_ENCODING,
  MAX_XLSX_ROWS_PER_SHEET,
  type DataExportCSVEncoding,
  type DataExportDialogValues,
} from './dataExportOptions';
import { resolveDataExportPopupContainer } from './dataExportPopupContainer';

const csvEncodingOptions = (): Array<{ value: DataExportCSVEncoding; label: string }> => [
  { value: 'utf-8', label: t('data_export.dialog.csv_encoding.utf8') },
  { value: 'utf-8-bom', label: t('data_export.dialog.csv_encoding.utf8_bom') },
  { value: 'gbk', label: t('data_export.dialog.csv_encoding.gbk') },
  { value: 'gb18030', label: t('data_export.dialog.csv_encoding.gb18030') },
  { value: 'utf-16le', label: t('data_export.dialog.csv_encoding.utf16le') },
];

type DataExportFormatFieldsProps = {
  values: DataExportDialogValues;
  onChange: (patch: Partial<DataExportDialogValues>) => void;
  allowColumnCommentHeaders: boolean;
};

export default function DataExportFormatFields({
  values, onChange, allowColumnCommentHeaders,
}: DataExportFormatFieldsProps) {
  const supportsTabularHeaders = ['xlsx', 'csv', 'md', 'html'].includes(values.format);
  return (
    <>
      {supportsTabularHeaders && (
        <Form.Item style={{ marginBottom: 16 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {allowColumnCommentHeaders && (
              <>
                <Checkbox
                  checked={values.useColumnComments === true}
                  data-export-use-column-comments="true"
                  onChange={(event) => {
                    const checked = event.target.checked;
                    onChange({
                      useColumnComments: checked,
                      columnHeaderMode: checked
                        ? (values.columnHeaderMode === 'comment_name' ? 'comment_name' : 'comment')
                        : 'name',
                    });
                  }}
                >
                  {t('data_export.dialog.field.comment_headers')}
                </Checkbox>
                <Checkbox
                  checked={values.useColumnComments === true && values.columnHeaderMode === 'comment_name'}
                  data-export-comment-with-name="true"
                  onChange={(event) => {
                    const checked = event.target.checked;
                    onChange({
                      ...(checked ? { useColumnComments: true } : {}),
                      columnHeaderMode: checked ? 'comment_name' : 'comment',
                    });
                  }}
                >
                  {t('data_export.dialog.field.comment_headers_with_name')}
                </Checkbox>
              </>
            )}
            <Checkbox
              checked={values.includeColumnTypeInHeader === true}
              data-export-include-column-type="true"
              onChange={(event) => onChange({ includeColumnTypeInHeader: event.target.checked })}
            >
              {t('data_export.dialog.field.type_headers')}
            </Checkbox>
          </div>
        </Form.Item>
      )}
      {values.format === 'csv' && (
        <Form.Item label={t('data_export.dialog.field.csv_encoding')} style={{ marginBottom: 0 }}>
          <Select<DataExportCSVEncoding>
            aria-label={t('data_export.dialog.field.csv_encoding')}
            getPopupContainer={resolveDataExportPopupContainer}
            value={values.csvEncoding || DEFAULT_DATA_EXPORT_CSV_ENCODING}
            options={csvEncodingOptions()}
            onChange={(csvEncoding) => onChange({ csvEncoding })}
          />
        </Form.Item>
      )}
      {values.format === 'xlsx' && (
        <Form.Item
          label={t('data_export.dialog.field.xlsx_max_rows')}
          extra={t('data_export.dialog.field.xlsx_max_rows_help', {
            maxRows: MAX_XLSX_ROWS_PER_SHEET.toLocaleString(),
          })}
          style={{ marginBottom: 0 }}
        >
          <InputNumber
            min={1}
            max={MAX_XLSX_ROWS_PER_SHEET}
            step={100000}
            style={{ width: '100%' }}
            value={values.xlsxMaxRowsPerSheet}
            onChange={(nextValue) => onChange({
              xlsxMaxRowsPerSheet: Number(nextValue) > 0
                ? Math.min(MAX_XLSX_ROWS_PER_SHEET, Math.trunc(Number(nextValue)))
                : 0,
            })}
          />
        </Form.Item>
      )}
    </>
  );
}
