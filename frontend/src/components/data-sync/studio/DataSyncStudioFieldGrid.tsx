import React from 'react';

import type { DataSyncFieldMapping } from '../model';
import type { DataSyncWorkbenchTranslate } from '../text';

const TRANSFORMS = [
  '',
  'trim',
  'lower',
  'upper',
  'string',
  'int64',
  'bool',
  'date',
  'timestamp',
  'json',
] as const;

export interface StudioEffectiveFieldRow {
  key: string;
  sourceName: string;
  sourceType: string;
  targetName: string;
  targetType: string;
  transform: string;
  enabled: boolean;
  isKey: boolean;
  statusTone: 'success' | 'accent' | 'warning' | 'neutral';
  statusLabel: string;
}

export interface DataSyncStudioFieldGridProps {
  rows: StudioEffectiveFieldRow[];
  t: DataSyncWorkbenchTranslate;
  onToggleFieldIncluded: (sourceName: string, included: boolean) => void;
  onUpdateFieldProp: (sourceName: string, patch: Partial<DataSyncFieldMapping>) => void;
  onToggleKeyColumn: (columnName: string) => void;
}

// Inline column mapping table rendered inside Page 1 Table Inspector.
export const DataSyncStudioFieldGrid: React.FC<DataSyncStudioFieldGridProps> = ({
  rows,
  t,
  onToggleFieldIncluded,
  onUpdateFieldProp,
  onToggleKeyColumn,
}) => (
  <div className="gn-ds-field-grid-wrap">
    <table className="gn-ds-field-table">
      <thead>
        <tr>
          <th className="gn-ds-col-check" />
          <th>{t('studio.inspector.col_source')}</th>
          <th>{t('studio.inspector.col_status')}</th>
          <th>{t('studio.inspector.col_target')}</th>
          <th className="gn-ds-col-pk">{t('studio.inspector.col_pk')}</th>
          <th>{t('studio.inspector.col_transform')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.key} data-field-disabled={row.enabled ? 'false' : 'true'}>
            <td className="gn-ds-col-check">
              <input
                type="checkbox"
                checked={row.enabled}
                aria-label={row.sourceName}
                onChange={(event) => onToggleFieldIncluded(row.sourceName, event.target.checked)}
              />
            </td>
            <td>
              <div className="gn-ds-field-cell">
                <strong className="gn-ds-mono">{row.sourceName}</strong>
                <small className="gn-ds-mono">{row.sourceType || '—'}</small>
              </div>
            </td>
            <td>
              <span className={`gn-ds-badge gn-ds-badge--${row.statusTone}`}>
                {row.statusLabel}
              </span>
            </td>
            <td>
              <div className="gn-ds-field-target-edit">
                <input
                  type="text"
                  className="gn-ds-input gn-ds-mono"
                  disabled={!row.enabled}
                  value={row.targetName}
                  onChange={(event) =>
                    onUpdateFieldProp(row.sourceName, { targetField: event.target.value })
                  }
                />
                <small className="gn-ds-mono">{row.targetType || '—'}</small>
              </div>
            </td>
            <td className="gn-ds-col-pk">
              <button
                type="button"
                className="gn-ds-pk-btn"
                data-pk-column={row.sourceName}
                data-active={row.isKey ? 'true' : 'false'}
                aria-pressed={row.isKey}
                onClick={() => onToggleKeyColumn(row.sourceName)}
              >
                PK
              </button>
            </td>
            <td>
              <select
                className="gn-ds-select gn-ds-mono"
                disabled={!row.enabled}
                value={row.transform}
                onChange={(event) =>
                  onUpdateFieldProp(row.sourceName, { transform: event.target.value })
                }
              >
                {TRANSFORMS.map((tr) => (
                  <option key={tr || 'none'} value={tr}>
                    {tr || t('field_mapping.transform_identity')}
                  </option>
                ))}
              </select>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);
