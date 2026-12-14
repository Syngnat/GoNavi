import React, { useMemo } from 'react';
import { Button } from 'antd';
import { CopyOutlined } from '@ant-design/icons';

import { useI18n } from '../../i18n/provider';
import type { SavedConnection } from '../../types';
import MonacoEditor from '../MonacoEditor';
import { resolveQueryEditorMonacoLanguage } from '../queryEditor/queryEditorEditorState';

export interface SavedQuerySqlHoverPreviewProps {
  queryId: string;
  title: string;
  targetLabel?: string;
  sql: string;
  connection?: SavedConnection;
  onCopy: () => void;
}

const MAX_HOVER_SQL_CHARS = 4000;
const LINE_HEIGHT_PX = 19;
const VERTICAL_PADDING_PX = 16;
const MIN_EDITOR_HEIGHT_PX = 68;
const MAX_EDITOR_HEIGHT_PX = 260;

const normalizePreviewSql = (sql: string): string => {
  const trimmed = String(sql || '').trim();
  if (trimmed.length <= MAX_HOVER_SQL_CHARS) return trimmed;
  return `${trimmed.slice(0, MAX_HOVER_SQL_CHARS)}\n-- ...`;
};

const estimatePreviewHeight = (sql: string): number => {
  const rawLines = sql.split(/\r?\n/);
  const visualLines = rawLines.reduce(
    (sum, line) => sum + Math.max(1, Math.ceil(line.length / 64)),
    0,
  );
  const rawHeight = visualLines * LINE_HEIGHT_PX + VERTICAL_PADDING_PX;
  return Math.max(MIN_EDITOR_HEIGHT_PX, Math.min(MAX_EDITOR_HEIGHT_PX, rawHeight));
};

// 已存查询悬停预览浮层：使用只读 MonacoEditor 渲染方言高亮 SQL，随亮暗主题自动切换。
const SavedQuerySqlHoverPreview: React.FC<SavedQuerySqlHoverPreviewProps> = ({
  queryId,
  title,
  targetLabel,
  sql,
  connection,
  onCopy,
}) => {
  const { t } = useI18n();
  const previewSql = useMemo(() => normalizePreviewSql(sql), [sql]);
  const language = useMemo(() => resolveQueryEditorMonacoLanguage(connection), [connection]);
  const editorHeight = useMemo(() => estimatePreviewHeight(previewSql), [previewSql]);

  const editorOptions = useMemo(() => ({
    readOnly: true,
    domReadOnly: true,
    minimap: { enabled: false },
    lineNumbers: 'off' as const,
    glyphMargin: false,
    folding: false,
    lineDecorationsWidth: 10,
    lineNumbersMinChars: 0,
    scrollBeyondLastLine: false,
    wordWrap: 'on' as const,
    renderLineHighlight: 'none' as const,
    overviewRulerLanes: 0,
    hideCursorInOverviewRuler: true,
    scrollbar: {
      vertical: 'auto' as const,
      horizontal: 'hidden' as const,
      verticalScrollbarSize: 6,
    },
    padding: { top: 8, bottom: 8 },
    contextmenu: false,
    automaticLayout: true,
    fontSize: 12,
    lineHeight: LINE_HEIGHT_PX,
  }), []);

  return (
    <div
      className="gn-saved-queries-sql-popover"
      data-saved-query-sql-preview={queryId}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <div className="gn-saved-queries-sql-popover-head">
        <span className="gn-saved-queries-sql-popover-title">{title}</span>
        {targetLabel && (
          <span className="gn-saved-queries-sql-popover-target">{targetLabel}</span>
        )}
        <Button
          type="text"
          size="small"
          icon={<CopyOutlined />}
          aria-label={t('object_overview.saved_queries.action_copy_sql')}
          onClick={onCopy}
        />
      </div>
      <div className="gn-saved-queries-sql-popover-editor" style={{ height: editorHeight }}>
        <MonacoEditor
          height={editorHeight}
          language={language}
          value={previewSql}
          gonaviTypography="sql"
          options={editorOptions}
          loading={<pre className="gn-saved-queries-sql-popover-fallback">{previewSql}</pre>}
        />
      </div>
    </div>
  );
};

export default SavedQuerySqlHoverPreview;
