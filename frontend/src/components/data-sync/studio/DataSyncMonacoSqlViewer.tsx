import React, { useMemo, useState } from 'react';

import MonacoEditor from '../../MonacoEditor';
import { DataSyncSqlBlock } from '../DataSyncSqlBlock';
import type { DataSyncWorkbenchTranslate } from '../text';
import { formatEngineBadge, resolveStudioMonacoLanguage } from './studioDialectHelpers';

export interface DataSyncMonacoSqlViewerProps {
  sql: string;
  dialect?: string;
  height?: number | string;
  title?: string;
  emptyText?: string;
  t: DataSyncWorkbenchTranslate;
  onCopy?: (sql: string) => Promise<boolean | void> | void;
}

// Read-only Monaco SQL previewer with theme synchronization and safe SSR/test fallback.
export const DataSyncMonacoSqlViewer: React.FC<DataSyncMonacoSqlViewerProps> = ({
  sql,
  dialect,
  height = 300,
  title,
  emptyText,
  t,
  onCopy,
}) => {
  const [copied, setCopied] = useState(false);
  const language = useMemo(() => resolveStudioMonacoLanguage(dialect), [dialect]);
  const displaySql = sql.trim() || emptyText || t('studio.inspector.ddl_empty');
  const dialectBadge = formatEngineBadge(dialect);
  const hasBrowserDom = typeof window !== 'undefined' && typeof document !== 'undefined';

  const editorOptions = useMemo(
    () => ({
      readOnly: true,
      domReadOnly: true,
      minimap: { enabled: false },
      lineNumbers: 'on' as const,
      glyphMargin: false,
      folding: true,
      scrollBeyondLastLine: false,
      wordWrap: 'on' as const,
      renderLineHighlight: 'none' as const,
      overviewRulerLanes: 0,
      hideCursorInOverviewRuler: true,
      scrollbar: {
        vertical: 'auto' as const,
        horizontal: 'auto' as const,
        verticalScrollbarSize: 8,
        horizontalScrollbarSize: 8,
      },
      padding: { top: 10, bottom: 10 },
      contextmenu: false,
      automaticLayout: true,
      fontSize: 12,
      lineHeight: 20,
    }),
    [],
  );

  const handleCopy = async () => {
    if (!sql.trim()) return;
    if (onCopy) {
      await onCopy(sql);
    } else if (typeof navigator !== 'undefined' && navigator.clipboard) {
      await navigator.clipboard.writeText(sql).catch(() => undefined);
    }
    setCopied(true);
    globalThis.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="gn-ds-sql-viewer" data-studio-sql-viewer="true" data-dialect={language}>
      <div className="gn-ds-sql-viewer__bar">
        <div className="gn-ds-sql-viewer__meta">
          {title ? <strong className="gn-ds-sql-viewer__title">{title}</strong> : null}
          {dialectBadge ? (
            <span className="gn-ds-badge gn-ds-badge--neutral">
              {t('studio.inspector.ddl_dialect', { dialect: dialectBadge })}
            </span>
          ) : null}
        </div>
        <button
          type="button"
          className="gn-ds-btn gn-ds-btn--ghost gn-ds-btn--sm"
          disabled={!sql.trim()}
          onClick={() => void handleCopy()}
        >
          {copied ? t('studio.action.copied') : t('studio.action.copy_sql')}
        </button>
      </div>
      <div className="gn-ds-sql-viewer__editor" style={{ height }}>
        {hasBrowserDom ? (
          <MonacoEditor
            height={height}
            language={language}
            value={displaySql}
            gonaviTypography="sql"
            options={editorOptions}
            loading={<DataSyncSqlBlock sql={displaySql} />}
          />
        ) : (
          <DataSyncSqlBlock sql={displaySql} />
        )}
      </div>
    </div>
  );
};
