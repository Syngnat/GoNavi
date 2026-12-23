import React, { useEffect, useRef, useState } from 'react';

import {
  buildDataSyncCdcFixSnippet,
  isRelationalCdcSourceType,
} from '../dataSyncCdcFixSnippets';
import { formatDataSyncCdcReason } from '../dataSyncCdcDiagnostics';
import type { DataSyncRouteCapability, DataSyncTaskDefinition } from '../model';
import type { DataSyncWorkbenchTranslate } from '../text';

export interface DataSyncCdcReadinessBannerProps {
  task: DataSyncTaskDefinition;
  capability: DataSyncRouteCapability;
  missingTargetCount: number;
  probing?: boolean;
  t: DataSyncWorkbenchTranslate;
  onReprobe?: () => void;
  onCopySql?: (sql: string) => Promise<boolean> | void;
  onSwitchToReconcile?: () => void;
  onCreateHistorySync?: () => void;
}

interface ReadyBannerProps {
  task: DataSyncTaskDefinition;
  capability: DataSyncRouteCapability;
  missingTargetCount: number;
  sourceType: string;
  relational: boolean;
  t: DataSyncWorkbenchTranslate;
  onReprobe?: () => void;
  onCreateHistorySync?: () => void;
}

const DataSyncCdcReadyBanner: React.FC<ReadyBannerProps> = ({
  task,
  capability,
  missingTargetCount,
  sourceType,
  relational,
  t,
  onReprobe,
  onCreateHistorySync,
}) => {
  const adapterLabel = capability.cdcAdapter || sourceType;
  const autoCreateNote =
    missingTargetCount > 0 && relational && capability.supportsAutoCreate
      ? t('studio.cdc.readiness.auto_create_targets', { count: missingTargetCount })
      : '';
  return (
    <div
      className="gn-ds-cdc-banner gn-ds-cdc-banner--ready"
      data-studio-cdc-banner="true"
      data-state="ready"
      role="status"
    >
      <div className="gn-ds-cdc-banner__row">
        <span className="gn-ds-badge gn-ds-badge--success">
          {t('studio.cdc.readiness.ready_badge', { adapter: adapterLabel })}
        </span>
        <span className="gn-ds-cdc-banner__text">
          {autoCreateNote ? `${autoCreateNote} ` : ''}
          {t('studio.cdc.readiness.latest_hint')}
        </span>
        <div className="gn-ds-cdc-banner__actions">
          {onCreateHistorySync && task.target.connectionId.trim() && task.mappings.length > 0 ? (
            <button
              type="button"
              className="gn-ds-btn gn-ds-btn--ghost gn-ds-btn--xs"
              data-cdc-action="create-history-sync"
              onClick={onCreateHistorySync}
            >
              {t('studio.cdc.readiness.sync_history_first')}
            </button>
          ) : null}
          {onReprobe ? (
            <button
              type="button"
              className="gn-ds-btn gn-ds-btn--ghost gn-ds-btn--xs"
              data-cdc-action="reprobe"
              onClick={onReprobe}
            >
              {t('studio.cdc.readiness.reprobe')}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
};

interface FixSnippetCardProps {
  code: string;
  copied: boolean;
  t: DataSyncWorkbenchTranslate;
  onCopy: () => void;
}

const DataSyncCdcFixSnippetCard: React.FC<FixSnippetCardProps> = ({ code, copied, t, onCopy }) => (
  <div className="gn-ds-cdc-banner__fix" data-cdc-fix-snippet="true">
    <div className="gn-ds-cdc-banner__fix-head">
      <span>{t('studio.cdc.readiness.fix_snippet_title')}</span>
      <button
        type="button"
        className="gn-ds-btn gn-ds-btn--ghost gn-ds-btn--xs"
        data-cdc-action="copy-fix-snippet"
        onClick={onCopy}
      >
        {copied ? t('studio.action.copied') : t('studio.cdc.readiness.copy_fix')}
      </button>
    </div>
    <pre className="gn-ds-cdc-banner__code gn-ds-mono">
      <code>{code}</code>
    </pre>
  </div>
);

// Inline CDC readiness & actionable repair bar shown below the pipeline bar for CDC tasks.
export const DataSyncCdcReadinessBanner: React.FC<DataSyncCdcReadinessBannerProps> = ({
  task,
  capability,
  missingTargetCount,
  probing = false,
  t,
  onReprobe,
  onCopySql,
  onSwitchToReconcile,
  onCreateHistorySync,
}) => {
  const [copied, setCopied] = useState(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  if (task.kind !== 'cdc' || !task.source.connectionId.trim()) {
    return null;
  }

  const sourceType = task.source.type || task.source.connectionName;
  const relational = isRelationalCdcSourceType(task.source.type);
  const firstTable = task.mappings[0]?.sourceObject || '';

  const handleCopySnippet = async (code: string) => {
    let ok = false;
    if (onCopySql) {
      const result = await onCopySql(code);
      ok = result !== false;
    } else if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(code);
        ok = true;
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopied(true);
      if (copiedTimerRef.current !== null) {
        clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = globalThis.setTimeout(() => {
        copiedTimerRef.current = null;
        setCopied(false);
      }, 1800);
    }
  };

  if (capability.level === 'unknown' || probing) {
    return (
      <div
        className="gn-ds-cdc-banner gn-ds-cdc-banner--probing"
        data-studio-cdc-banner="true"
        data-state="probing"
        role="status"
      >
        <span className="gn-ds-badge gn-ds-badge--neutral">
          {t('studio.cdc.readiness.probing_badge')}
        </span>
        <span className="gn-ds-cdc-banner__text">{t('studio.cdc.readiness.probing_desc')}</span>
      </div>
    );
  }

  if (capability.supportsCdc && capability.cdcProbeReady) {
    return (
      <DataSyncCdcReadyBanner
        task={task}
        capability={capability}
        missingTargetCount={missingTargetCount}
        sourceType={sourceType}
        relational={relational}
        t={t}
        onReprobe={onReprobe}
        onCreateHistorySync={onCreateHistorySync}
      />
    );
  }

  const isUnsupported = !capability.supportsCdc;
  const rawReason = capability.cdcProbeReason || '';
  const localizedReason =
    formatDataSyncCdcReason(rawReason, sourceType, t) ||
    (isUnsupported
      ? t('cdc.reason.unsupported_source', { sourceType: sourceType || 'unknown' })
      : t('validation.cdc_adapter_not_ready'));
  const fixSnippet = !isUnsupported
    ? buildDataSyncCdcFixSnippet(rawReason, task.source.type, {
        database: task.source.database,
        table: firstTable,
      })
    : null;

  return (
    <div
      className="gn-ds-cdc-banner"
      data-studio-cdc-banner="true"
      data-state={isUnsupported ? 'unsupported' : 'not-ready'}
      role="alert"
    >
      <div className="gn-ds-cdc-banner__row">
        <span className="gn-ds-badge gn-ds-badge--warning">
          {isUnsupported ? t('cdc.status.unsupported') : t('validation.cdc_adapter_not_ready')}
        </span>
        <span className="gn-ds-cdc-banner__text">{localizedReason}</span>
        <div className="gn-ds-cdc-banner__actions">
          {isUnsupported && onSwitchToReconcile ? (
            <button
              type="button"
              className="gn-ds-btn gn-ds-btn--primary gn-ds-btn--xs"
              data-cdc-action="switch-to-reconcile"
              onClick={onSwitchToReconcile}
            >
              {t('studio.cdc.readiness.switch_reconcile')}
            </button>
          ) : null}
          {!isUnsupported && onReprobe ? (
            <button
              type="button"
              className="gn-ds-btn gn-ds-btn--ghost gn-ds-btn--xs"
              data-cdc-action="reprobe"
              onClick={onReprobe}
            >
              {t('studio.cdc.readiness.reprobe')}
            </button>
          ) : null}
        </div>
      </div>
      {fixSnippet ? (
        <DataSyncCdcFixSnippetCard
          code={fixSnippet.code}
          copied={copied}
          t={t}
          onCopy={() => void handleCopySnippet(fixSnippet.code)}
        />
      ) : null}
    </div>
  );
};
