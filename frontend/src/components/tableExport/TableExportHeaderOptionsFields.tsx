import { Checkbox } from 'antd';
import { t } from '../../i18n';
import { supportsTableExportCommentHeaders } from './tableExportColumnMetadata';

export interface TableExportHeaderOptionsFieldsProps {
  format: string;
  disabled: boolean;
  useColumnComments: boolean;
  setUseColumnComments: (checked: boolean) => void;
  includeColumnNameWithComment: boolean;
  setIncludeColumnNameWithComment: (checked: boolean) => void;
  includeColumnTypeInHeader: boolean;
  setIncludeColumnTypeInHeader: (checked: boolean) => void;
}

export const TableExportHeaderOptionsFields = ({
  format,
  disabled,
  useColumnComments,
  setUseColumnComments,
  includeColumnNameWithComment,
  setIncludeColumnNameWithComment,
  includeColumnTypeInHeader,
  setIncludeColumnTypeInHeader,
}: TableExportHeaderOptionsFieldsProps) => {
  if (!supportsTableExportCommentHeaders(format)) {
    return null;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <Checkbox
        checked={useColumnComments}
        disabled={disabled}
        data-export-use-column-comments="true"
        onChange={(event) => {
          const checked = event.target.checked;
          setUseColumnComments(checked);
          if (!checked) {
            setIncludeColumnNameWithComment(false);
          }
        }}
      >
        {t('data_export.dialog.field.comment_headers')}
      </Checkbox>
      <Checkbox
        checked={useColumnComments && includeColumnNameWithComment}
        disabled={disabled}
        data-export-comment-with-name="true"
        onChange={(event) => {
          const checked = event.target.checked;
          if (checked && !useColumnComments) {
            setUseColumnComments(true);
          }
          setIncludeColumnNameWithComment(checked);
        }}
      >
        {t('data_export.dialog.field.comment_headers_with_name')}
      </Checkbox>
      <Checkbox
        checked={includeColumnTypeInHeader}
        disabled={disabled}
        data-export-include-column-type="true"
        onChange={(event) => setIncludeColumnTypeInHeader(event.target.checked)}
      >
        {t('data_export.dialog.field.type_headers')}
      </Checkbox>
    </div>
  );
};
