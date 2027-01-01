import React, { useState } from 'react';

import type { DataSyncProgrammableObjectDiffSummary } from './model';
import type { DataSyncWorkbenchTranslate } from './text';

export interface DataSyncCompareProgrammableSectionProps {
  items: DataSyncProgrammableObjectDiffSummary[];
  copyText?: (text: string) => Promise<boolean>;
  t: DataSyncWorkbenchTranslate;
}

const KIND_LABEL_KEY: Record<DataSyncProgrammableObjectDiffSummary['kind'], string> = {
  view: 'studio.programmable.kind_view',
  materialized_view: 'studio.programmable.kind_mview',
  function: 'studio.programmable.kind_function',
  procedure: 'studio.programmable.kind_procedure',
  trigger: 'studio.programmable.kind_trigger',
};

const STATUS_LABEL_KEY: Record<DataSyncProgrammableObjectDiffSummary['status'], string> = {
  missing_in_target: 'studio.programmable.status_missing',
  changed: 'studio.programmable.status_changed',
  identical: 'studio.programmable.status_identical',
  unsupported: 'studio.programmable.status_unsupported',
  error: 'studio.programmable.status_error',
};

const STATUS_TONE: Record<DataSyncProgrammableObjectDiffSummary['status'], string> = {
  missing_in_target: 'warning',
  changed: 'accent',
  identical: 'success',
  unsupported: 'neutral',
  error: 'danger',
};

export const DataSyncCompareProgrammableSection: React.FC<
  DataSyncCompareProgrammableSectionProps
> = ({ items, copyText, t }) => {
  const [expandedKey, setExpandedKey] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string>('');

  if (items.length === 0) return null;

  const diffCount = items.filter(
    (item) => item.status === 'missing_in_target' || item.status === 'changed',
  ).length;

  return (
    <section
      className="gn-ds-prog-compare"
      data-compare-programmable-section="true"
    >
      <div className="gn-ds-prog-compare__head">
        <h3>{t('studio.programmable.compare_title')}</h3>
        <span className="gn-ds-badge gn-ds-badge--neutral">
          {t('studio.programmable.compare_summary', {
            total: items.length,
            diffs: diffCount,
          })}
        </span>
      </div>
      <div className="gn-ds-prog-compare__list">
        {items.map((item, idx) => {
          const rowKey = `${item.kind}:${item.name}:${idx}`;
          const sql = (item.statements || [])
            .map((stmt) => String(stmt || '').trim())
            .filter(Boolean)
            .map((stmt) => (stmt.endsWith(';') ? stmt : `${stmt};`))
            .join('\n\n');
          const expanded = expandedKey === rowKey;
          const kindLabel = t(KIND_LABEL_KEY[item.kind] as Parameters<typeof t>[0]);
          const statusLabel = t(STATUS_LABEL_KEY[item.status] as Parameters<typeof t>[0]);
          return (
            <div key={rowKey} className="gn-ds-prog-compare__item">
              <div className="gn-ds-prog-compare__row">
                <span className="gn-ds-badge gn-ds-badge--neutral">{kindLabel}</span>
                <span
                  className="gn-ds-prog-compare__name gn-ds-mono"
                  title={item.targetObject || item.name}
                >
                  {item.name}
                </span>
                {item.tableName ? (
                  <span className="gn-ds-prog-compare__table gn-ds-mono">
                    ON {item.tableName}
                  </span>
                ) : null}
                <span
                  className={`gn-ds-badge gn-ds-badge--${STATUS_TONE[item.status]}`}
                  data-programmable-status={item.status}
                >
                  {statusLabel}
                </span>
                <span className="gn-ds-prog-compare__spacer" />
                {sql ? (
                  <button
                    type="button"
                    className="gn-ds-link-btn"
                    onClick={() => setExpandedKey(expanded ? '' : rowKey)}
                  >
                    {expanded
                      ? t('studio.programmable.hide_ddl')
                      : t('studio.programmable.show_ddl')}
                  </button>
                ) : null}
                {sql && copyText ? (
                  <button
                    type="button"
                    className="gn-ds-link-btn"
                    onClick={() => {
                      void copyText(sql).then((ok) => {
                        if (ok) {
                          setCopiedKey(rowKey);
                          window.setTimeout(() => {
                            setCopiedKey((current) => (current === rowKey ? '' : current));
                          }, 1800);
                        }
                      });
                    }}
                  >
                    {copiedKey === rowKey
                      ? t('studio.programmable.copied')
                      : t('studio.programmable.copy_ddl')}
                  </button>
                ) : null}
              </div>
              {item.message ? (
                <p className="gn-ds-prog-compare__msg">{item.message}</p>
              ) : null}
              {item.warnings && item.warnings.length > 0 ? (
                <p className="gn-ds-prog-compare__warn">{item.warnings.join(' · ')}</p>
              ) : null}
              {expanded && sql ? (
                <pre className="gn-ds-prog-compare__sql gn-ds-mono">{sql}</pre>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
};
