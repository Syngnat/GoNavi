import React from 'react';

import type { DataSyncWorkbenchTranslate } from '../text';
import { diagnoseDataSyncError } from './dataSyncErrorGuidance';

export interface DataSyncErrorGuidanceCardProps {
  message: string;
  t: DataSyncWorkbenchTranslate;
  compact?: boolean;
  onBackToConfig?: () => void;
  onRetryRun?: () => void;
  retrying?: boolean;
}

// Guided troubleshooting banner/card translating raw sync/SQL failures into clear next steps.
export const DataSyncErrorGuidanceCard: React.FC<DataSyncErrorGuidanceCardProps> = ({
  message,
  t,
  compact = false,
  onBackToConfig,
  onRetryRun,
  retrying = false,
}) => {
  const trimmed = String(message || '').trim();
  if (!trimmed) return null;
  const diagnosis = diagnoseDataSyncError(trimmed);

  return (
    <div
      className={`gn-ds-error-guide${compact ? ' gn-ds-error-guide--compact' : ''}`}
      role="alert"
      data-studio-error-guide={diagnosis.category}
    >
      <div className="gn-ds-error-guide__head">
        <div className="gn-ds-error-guide__title-row">
          <strong className="gn-ds-error-guide__title">{t(diagnosis.titleKey)}</strong>
          {diagnosis.affectedObject ? (
            <span className="gn-ds-badge gn-ds-badge--neutral gn-ds-mono">
              {t('studio.error_guide.affected_object', { name: diagnosis.affectedObject })}
            </span>
          ) : null}
          {diagnosis.errorCode ? (
            <span className="gn-ds-badge gn-ds-badge--danger gn-ds-mono">
              {t('studio.error_guide.error_code', { code: diagnosis.errorCode })}
            </span>
          ) : null}
        </div>
        {(onBackToConfig || onRetryRun) ? (
          <div className="gn-ds-error-guide__actions">
            {onBackToConfig ? (
              <button
                type="button"
                className="gn-ds-btn gn-ds-btn--ghost gn-ds-btn--sm"
                onClick={onBackToConfig}
              >
                {t('studio.action.back_to_config')}
              </button>
            ) : null}
            {onRetryRun ? (
              <button
                type="button"
                className="gn-ds-btn gn-ds-btn--primary gn-ds-btn--sm"
                disabled={retrying}
                onClick={onRetryRun}
              >
                {t('studio.action.retry_run')}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      <p className="gn-ds-error-guide__summary">{t(diagnosis.summaryKey)}</p>

      <div className="gn-ds-error-guide__steps">
        <span className="gn-ds-error-guide__steps-label">{t('studio.error_guide.next_steps')}</span>
        <ol className="gn-ds-error-guide__list">
          {diagnosis.stepKeys.map((stepKey) => (
            <li key={stepKey}>{t(stepKey)}</li>
          ))}
        </ol>
      </div>

      <details className="gn-ds-error-guide__raw">
        <summary>{t('studio.error_guide.raw_details')}</summary>
        <p className="gn-ds-error-guide__raw-text gn-ds-mono">{trimmed}</p>
      </details>
    </div>
  );
};
