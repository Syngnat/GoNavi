import React, { useEffect, useState } from 'react';

import Modal from '../../common/ResizableDraggableModal';
import { formatDataSyncCdcReason } from '../dataSyncCdcDiagnostics';
import { buildDataSyncCdcFixSnippet } from '../dataSyncCdcFixSnippets';
import type {
  DataSyncApprovalChallenge,
  DataSyncPreflightSnapshot,
  DataSyncTaskDefinition,
  DataSyncValidationIssue,
} from '../model';
import {
  dataSyncValidationIssueText,
  type DataSyncWorkbenchTranslate,
} from '../text';
import type { DataSyncStudioTextKey } from '../textStudio';

const GUARD_ISSUE_HINT_KEYS: Partial<Record<string, DataSyncStudioTextKey>> = {
  schema_unsupported_difference: 'studio.guard.hint.schema_unsupported_difference',
  target_column_missing: 'studio.guard.hint.target_column_missing',
  key_columns_required: 'studio.guard.hint.key_columns_required',
  target_table_missing: 'studio.guard.hint.target_table_missing',
  cdc_adapter_not_ready: 'studio.guard.hint.cdc_adapter_not_ready',
  cdc_existing_target_required: 'studio.guard.hint.cdc_existing_target_required',
  cdc_authoritative_columns_required: 'studio.guard.hint.cdc_authoritative_columns_required',
  cdc_target_non_atomic: 'studio.guard.hint.cdc_target_non_atomic',
  cdc_checkpoint_incompatible: 'studio.guard.hint.cdc_checkpoint_incompatible',
};

const CDC_LOCALIZED_ISSUE_CODES = new Set([
  'cdc_adapter_not_ready',
  'cdc_adapter_unavailable',
  'cdc_probe_failed',
]);

export interface DataSyncStudioGuardState {
  kind: 'blockers' | 'approval';
  issues: DataSyncValidationIssue[];
  snapshot?: DataSyncPreflightSnapshot | null;
  task?: DataSyncTaskDefinition;
  sourceTaskEditEpoch?: number;
}

export interface DataSyncStudioApprovalModalProps {
  guard: DataSyncStudioGuardState | null;
  challenge: DataSyncApprovalChallenge | null;
  approving: boolean;
  approvalError: string;
  t: DataSyncWorkbenchTranslate;
  onClose: () => void;
  onApproveAndRun: () => void;
}

// Inline blocker / production approval guard shown ONLY when direct sync needs user action.
export const DataSyncStudioApprovalModal: React.FC<DataSyncStudioApprovalModalProps> = ({
  guard,
  challenge,
  approving,
  approvalError,
  t,
  onClose,
  onApproveAndRun,
}) => {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const notBeforeMs = challenge?.notBefore ? Date.parse(challenge.notBefore) : NaN;
  const remainingSeconds =
    guard?.kind === 'approval' && Number.isFinite(notBeforeMs)
      ? Math.max(0, Math.ceil((notBeforeMs - nowMs) / 1_000))
      : 0;

  useEffect(() => {
    if (guard?.kind !== 'approval' || !Number.isFinite(notBeforeMs)) return undefined;
    setNowMs(Date.now());
    if (notBeforeMs <= Date.now()) return undefined;
    const timer = globalThis.setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (current >= notBeforeMs) {
        globalThis.clearInterval(timer);
      }
    }, 250);
    return () => globalThis.clearInterval(timer);
  }, [guard?.kind, notBeforeMs]);

  if (!guard) return null;
  const isApproval = guard.kind === 'approval';
  const sortedIssues = [...guard.issues].sort((a, b) => {
    if (a.severity === b.severity) return 0;
    return a.severity === 'blocker' ? -1 : 1;
  });
  const blockerCount = sortedIssues.filter((issue) => issue.severity === 'blocker').length;
  const warningCount = sortedIssues.length - blockerCount;
  const uniqueHintKeys = Array.from(
    new Set(
      sortedIssues
        .filter((issue) => issue.severity === 'blocker')
        .map((issue) => GUARD_ISSUE_HINT_KEYS[issue.code])
        .filter((key): key is DataSyncStudioTextKey => Boolean(key)),
    ),
  );

  return (
    <Modal
      open
      title={t(isApproval ? 'studio.guard.approval_title' : 'studio.guard.blocker_title')}
      width={660}
      footer={null}
      centered
      destroyOnHidden
      onCancel={onClose}
      className="gn-ds-guard-modal"
    >
      <div className="gn-ds-guard-body" data-studio-guard={guard.kind}>
        {isApproval ? (
          <p className="gn-ds-guard-desc">
            {t('studio.guard.approval_desc')}
          </p>
        ) : sortedIssues.length > 0 ? (
          <p className="gn-ds-guard-desc">
            {t('studio.guard.summary_counts', { blockers: blockerCount, warnings: warningCount })}
          </p>
        ) : null}

        {uniqueHintKeys.length > 0 ? (
          <div className="gn-ds-guard-hints" data-studio-guard-hints="true">
            {uniqueHintKeys.map((hintKey) => (
              <p key={hintKey} className="gn-ds-guard-hint">
                {t(hintKey)}
              </p>
            ))}
          </div>
        ) : null}

        {sortedIssues.length > 0 ? (
          <ul className="gn-ds-guard-issues">
            {sortedIssues.map((issue, index) => {
              const localizedText = dataSyncValidationIssueText(issue, t);
              const rawDetail = String(issue.message || '').trim();
              const sourceType = guard.task?.source.type || guard.task?.source.connectionName || '';
              const displayDetail =
                rawDetail && CDC_LOCALIZED_ISSUE_CODES.has(issue.code)
                  ? formatDataSyncCdcReason(rawDetail, sourceType, t)
                  : rawDetail;
              const fixSnippet =
                rawDetail && CDC_LOCALIZED_ISSUE_CODES.has(issue.code)
                  ? buildDataSyncCdcFixSnippet(rawDetail, sourceType, {
                      database: guard.task?.source.database,
                      table: issue.mappingId || guard.task?.mappings[0]?.sourceObject,
                    })
                  : null;
              const showDetail = Boolean(
                displayDetail &&
                  displayDetail !== localizedText &&
                  !localizedText.includes(displayDetail),
              );
              return (
                <li key={`${issue.code}-${issue.mappingId || index}-${index}`} data-severity={issue.severity}>
                  <span className={`gn-ds-badge gn-ds-badge--${issue.severity === 'blocker' ? 'danger' : 'warning'}`}>
                    {issue.severity === 'blocker' ? t('preflight.severity.blocker') : t('preflight.severity.warning')}
                  </span>
                  <div className="gn-ds-guard-issue-content">
                    <div className="gn-ds-guard-issue-head">
                      {issue.mappingId ? (
                        <span className="gn-ds-badge gn-ds-badge--neutral gn-ds-mono" data-guard-issue-table="true">
                          {issue.mappingId}
                        </span>
                      ) : null}
                      <span>{localizedText}</span>
                    </div>
                    {showDetail ? (
                      <code className="gn-ds-guard-issue-detail gn-ds-mono" data-guard-issue-detail="true">
                        {displayDetail}
                      </code>
                    ) : null}
                    {fixSnippet ? (
                      <pre className="gn-ds-cdc-banner__code gn-ds-mono" data-guard-issue-fix="true">
                        <code>{fixSnippet.code}</code>
                      </pre>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : null}

        {approvalError ? (
          <p className="gn-ds-guard-error" role="alert">
            {approvalError}
          </p>
        ) : null}

        <div className="gn-ds-guard-actions">
          <button type="button" className="gn-ds-btn gn-ds-btn--ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          {isApproval ? (
            <button
              type="button"
              className="gn-ds-btn gn-ds-btn--primary"
              data-studio-approve-confirm="true"
              disabled={approving || remainingSeconds > 0}
              onClick={onApproveAndRun}
            >
              {approving
                ? t('studio.action.syncing')
                : remainingSeconds > 0
                  ? t('studio.guard.wait_seconds', { seconds: remainingSeconds })
                  : t('studio.guard.approve_and_run')}
            </button>
          ) : null}
        </div>
      </div>
    </Modal>
  );
};
