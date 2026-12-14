import React from 'react';

import Modal from '../../common/ResizableDraggableModal';
import type {
  DataSyncApprovalChallenge,
  DataSyncPreflightSnapshot,
  DataSyncValidationIssue,
} from '../model';
import {
  dataSyncValidationIssueText,
  type DataSyncWorkbenchTranslate,
} from '../text';

export interface DataSyncStudioGuardState {
  kind: 'blockers' | 'approval';
  issues: DataSyncValidationIssue[];
  snapshot?: DataSyncPreflightSnapshot | null;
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
  if (!guard) return null;
  const isApproval = guard.kind === 'approval';

  return (
    <Modal
      open
      title={t(isApproval ? 'studio.guard.approval_title' : 'studio.guard.blocker_title')}
      width={560}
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
        ) : null}

        {guard.issues.length > 0 ? (
          <ul className="gn-ds-guard-issues">
            {guard.issues.map((issue, index) => (
              <li key={`${issue.code}-${index}`} data-severity={issue.severity}>
                <span className={`gn-ds-badge gn-ds-badge--${issue.severity === 'blocker' ? 'danger' : 'warning'}`}>
                  {issue.severity === 'blocker' ? t('preflight.severity.blocker') : t('preflight.severity.warning')}
                </span>
                <span>{dataSyncValidationIssueText(issue, t)}</span>
              </li>
            ))}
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
              disabled={approving}
              onClick={onApproveAndRun}
            >
              {approving ? t('studio.action.syncing') : t('studio.guard.approve_and_run')}
            </button>
          ) : null}
        </div>
      </div>
    </Modal>
  );
};
