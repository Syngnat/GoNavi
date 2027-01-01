import React, { useRef, useState } from 'react';
import { Button, Dropdown, Modal, Tag, Tooltip, type MenuProps } from 'antd';
import { ApiOutlined, CheckOutlined, CopyOutlined } from '@ant-design/icons';
import type { t as defaultTranslate } from '../../../i18n';
import type { SavedConnection, TabData } from '../../../types';
import { useStore } from '../../../store';
import { getQueryTabDraft, setQueryTabDraft } from '../../../utils/sqlFileTabDrafts';
import { QueryToolbarButton } from '../QueryToolbarButton';
import {
  buildSqlLineDiff,
  parsePluginQueryEditorOutput,
  usePluginQueryEditorActions,
  type QueryEditorPluginBridge,
  type ResolvedPluginQueryEditorAction,
} from './usePluginQueryEditorActions';
import './pluginQueryEditorActions.css';

export interface PluginQueryEditorContextOverride {
  dialect?: string;
  sql?: string;
  selectedSql?: string;
  readOnly?: boolean;
  onReplaceSql?: (nextSql: string, mode: 'replace-selection' | 'replace-sql') => void;
}

interface PendingReplacementState {
  entry: ResolvedPluginQueryEditorAction;
  sourceTabId: string | null;
  beforeSql: string;
  afterSql: string;
  replacementSql: string;
  mode: 'replace-selection' | 'replace-sql';
  selectionMissing: boolean;
  summary: string;
}

interface DiagnosticResultState {
  entry: ResolvedPluginQueryEditorAction;
  formattedText: string;
  isError?: boolean;
}

const EMPTY_TABS: readonly TabData[] = [];
const EMPTY_CONNECTIONS: readonly SavedConnection[] = [];

export function isQueryEditorReadOnly(
  tab: TabData | undefined,
  conn: SavedConnection | undefined,
  contextReadOnly?: boolean,
): boolean {
  return Boolean(
    contextReadOnly
    || tab?.readOnly
    || conn?.config?.readOnly
    || conn?.config?.protection?.restrictScriptExecution,
  );
}

export function computeNextEditorSql(
  fullSql: string,
  selectedSql: string,
  replacementSql: string,
  mode: 'replace-selection' | 'replace-sql',
): { afterSql: string; selectionMissing: boolean } {
  if (mode === 'replace-selection') {
    if (selectedSql.length === 0) {
      return { afterSql: fullSql, selectionMissing: true };
    }
    const index = fullSql.indexOf(selectedSql);
    if (index < 0) {
      return { afterSql: fullSql, selectionMissing: true };
    }
    return {
      afterSql: fullSql.slice(0, index) + replacementSql + fullSql.slice(index + selectedSql.length),
      selectionMissing: false,
    };
  }
  return { afterSql: replacementSql, selectionMissing: false };
}

function PluginQueryEditorResultModals({
  pendingReplacement,
  diagnosticResult,
  readOnly,
  canApplyReplacement,
  t,
  onApplyReplacement,
  onCloseReplacement,
  onCloseDiagnostic,
}: {
  pendingReplacement: PendingReplacementState | null;
  diagnosticResult: DiagnosticResultState | null;
  readOnly: boolean;
  canApplyReplacement: boolean;
  t: typeof defaultTranslate;
  onApplyReplacement: () => void;
  onCloseReplacement: () => void;
  onCloseDiagnostic: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const diffLines = pendingReplacement
    ? buildSqlLineDiff(
        pendingReplacement.selectionMissing ? pendingReplacement.beforeSql : pendingReplacement.beforeSql,
        pendingReplacement.selectionMissing ? pendingReplacement.replacementSql : pendingReplacement.afterSql,
      )
    : [];

  const handleCopyDiagnostic = async () => {
    if (!diagnosticResult) return;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(diagnosticResult.formattedText);
        setCopied(true);
      }
    } catch {
      setCopied(false);
    }
  };

  return (
    <>
      <Modal
        open={pendingReplacement !== null}
        title={t('plugin.query_editor.diff_confirm_title', { defaultValue: 'Confirm Plugin SQL Replacement' })}
        width={680}
        okText={t('plugin.query_editor.apply_replacement', { defaultValue: 'Apply Replacement' })}
        cancelText={t('common.cancel')}
        okButtonProps={{ disabled: !canApplyReplacement }}
        onOk={onApplyReplacement}
        onCancel={onCloseReplacement}
      >
        {pendingReplacement && (
          <div className="plugin-qe-modal-body" data-testid="plugin-sql-diff-modal">
            <div className="plugin-qe-modal-meta">
              <span>{pendingReplacement.entry.action.title} · {pendingReplacement.entry.pluginName}</span>
              <Tag>
                {pendingReplacement.mode === 'replace-selection'
                  ? t('plugin.query_editor.mode_selection', { defaultValue: 'Replace Selection' })
                  : t('plugin.query_editor.mode_full', { defaultValue: 'Replace SQL' })}
              </Tag>
            </div>
            {pendingReplacement.summary && <div>{pendingReplacement.summary}</div>}
            {readOnly && (
              <div className="plugin-qe-readonly-notice" data-testid="plugin-sql-readonly-notice">
                {t('plugin.query_editor.readonly_blocked', {
                  defaultValue: 'Current editor or connection is read-only. SQL replacement is disabled.',
                })}
              </div>
            )}
            <div className="plugin-qe-diff-box" data-testid="plugin-sql-diff-lines">
              {diffLines.map((line, index) => (
                <div key={index} className="plugin-qe-diff-line" data-diff={line.type}>
                  <span className="plugin-qe-diff-sign">
                    {line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' '}
                  </span>
                  <code>{line.text}</code>
                </div>
              ))}
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={diagnosticResult !== null}
        title={
          diagnosticResult
            ? `${diagnosticResult.entry.action.title} · ${diagnosticResult.entry.pluginName}`
            : t('plugin.query_editor.diagnostic_title', { defaultValue: 'Plugin Output' })
        }
        width={640}
        footer={
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button icon={copied ? <CheckOutlined /> : <CopyOutlined />} onClick={() => void handleCopyDiagnostic()}>
              {copied
                ? t('plugin.query_editor.copied', { defaultValue: 'Copied' })
                : t('plugin.query_editor.copy_output', { defaultValue: 'Copy Output' })}
            </Button>
            <Button type="primary" onClick={() => { setCopied(false); onCloseDiagnostic(); }}>
              {t('common.close')}
            </Button>
          </div>
        }
        onOk={() => { setCopied(false); onCloseDiagnostic(); }}
        onCancel={() => { setCopied(false); onCloseDiagnostic(); }}
      >
        {diagnosticResult && (
          <div className="plugin-qe-modal-body" data-testid="plugin-diagnostic-modal">
            {diagnosticResult.isError ? (
              <div className="plugin-qe-error-notice">{diagnosticResult.formattedText}</div>
            ) : (
              <pre className="plugin-qe-output-pre"><code>{diagnosticResult.formattedText}</code></pre>
            )}
          </div>
        )}
      </Modal>
    </>
  );
}

function resolvePendingReplacementGuard(
  pendingReplacement: PendingReplacementState | null,
  tabs: readonly TabData[],
  connections: readonly SavedConnection[],
  activeTab: TabData | undefined,
  contextReadOnly: boolean | undefined,
  currentReadOnly: boolean,
) {
  const targetTab = pendingReplacement?.sourceTabId
    ? tabs.find((item) => item.id === pendingReplacement.sourceTabId)
    : undefined;
  const targetConn = targetTab ? connections.find((conn) => conn.id === targetTab.connectionId) : undefined;
  const targetReadOnly = isQueryEditorReadOnly(targetTab, targetConn, contextReadOnly) || currentReadOnly;
  const sameSourceTab = Boolean(pendingReplacement && (activeTab?.id ?? null) === pendingReplacement.sourceTabId);
  const canApplyReplacement = Boolean(
    pendingReplacement
    && sameSourceTab
    && !targetReadOnly
    && !pendingReplacement.selectionMissing,
  );
  return { targetTab, targetReadOnly, canApplyReplacement };
}

function readWindowSelectionText(overrideSelection: string | undefined): string {
  if (overrideSelection !== undefined) return overrideSelection;
  if (typeof window !== 'undefined' && typeof window.getSelection === 'function') {
    return window.getSelection()?.toString() ?? '';
  }
  return '';
}

interface Props {
  isElasticsearchMode: boolean;
  loading?: boolean;
  t: typeof defaultTranslate;
  context?: PluginQueryEditorContextOverride;
  bridge?: QueryEditorPluginBridge;
}

interface InnerProps {
  dialect: string;
  actions: ResolvedPluginQueryEditorAction[];
  invokeAction: ReturnType<typeof usePluginQueryEditorActions>['invokeAction'];
  loading: boolean;
  t: typeof defaultTranslate;
  context?: PluginQueryEditorContextOverride;
}

const PluginQueryEditorActionButtonInner: React.FC<InnerProps> = ({
  dialect,
  actions,
  invokeAction,
  loading,
  t,
  context,
}) => {
  const tabs = useStore((state) => state.tabs ?? EMPTY_TABS);
  const activeTabId = useStore((state) => state.activeTabId ?? '');
  const connections = useStore((state) => state.connections ?? EMPTY_CONNECTIONS);
  const updateQueryTabDraft = useStore((state) => state.updateQueryTabDraft);

  const activeTab = tabs.find((item) => item.id === activeTabId);
  const activeConn = activeTab ? connections.find((conn) => conn.id === activeTab.connectionId) : undefined;
  const readOnly = isQueryEditorReadOnly(activeTab, activeConn, context?.readOnly);

  const [invokingKey, setInvokingKey] = useState<string | null>(null);
  const [capturedSelection, setCapturedSelection] = useState('');
  const [pendingReplacement, setPendingReplacement] = useState<PendingReplacementState | null>(null);
  const [diagnosticResult, setDiagnosticResult] = useState<DiagnosticResultState | null>(null);
  const capturedSelectionRef = useRef('');

  const readCurrentSql = (): string => {
    if (context?.sql !== undefined) return context.sql;
    return activeTab ? getQueryTabDraft(activeTab.id, activeTab.query ?? '') : '';
  };

  const captureWindowSelection = () => {
    const next = readWindowSelectionText(context?.selectedSql);
    capturedSelectionRef.current = next;
    setCapturedSelection(next);
  };

  const handleRunAction = async (entry: ResolvedPluginQueryEditorAction) => {
    if (invokingKey) return;
    const sourceTabId = activeTab?.id ?? null;
    const sql = readCurrentSql();
    const selectedSql = context?.selectedSql ?? capturedSelectionRef.current;
    setInvokingKey(entry.key);
    try {
      const rawResult = await invokeAction(entry, { dialect, sql, selectedSql, readOnly });
      const parsed = parsePluginQueryEditorOutput(rawResult, entry.action.mode);
      if (parsed.kind === 'replacement') {
        const computed = computeNextEditorSql(sql, selectedSql, parsed.replacementSql, parsed.mode);
        setPendingReplacement({
          entry,
          sourceTabId,
          beforeSql: sql,
          afterSql: computed.afterSql,
          replacementSql: parsed.replacementSql,
          mode: parsed.mode,
          selectionMissing: computed.selectionMissing,
          summary: parsed.summary,
        });
      } else {
        setDiagnosticResult({ entry, formattedText: parsed.formattedText });
      }
    } catch (cause) {
      setDiagnosticResult({ entry, formattedText: cause instanceof Error ? cause.message : String(cause), isError: true });
    } finally {
      setInvokingKey(null);
    }
  };

  const { targetTab, targetReadOnly, canApplyReplacement } = resolvePendingReplacementGuard(
    pendingReplacement,
    tabs,
    connections,
    activeTab,
    context?.readOnly,
    readOnly,
  );

  const handleApplyReplacement = () => {
    if (!pendingReplacement || !canApplyReplacement) return;
    if (context?.onReplaceSql) {
      const next = pendingReplacement.mode === 'replace-selection' ? pendingReplacement.replacementSql : pendingReplacement.afterSql;
      context.onReplaceSql(next, pendingReplacement.mode);
    } else if (targetTab) {
      setQueryTabDraft(targetTab.id, pendingReplacement.afterSql);
      updateQueryTabDraft?.(targetTab.id, { query: pendingReplacement.afterSql });
    }
    setPendingReplacement(null);
  };

  const activeSelectionText = context?.selectedSql ?? capturedSelection;
  const menuItems: MenuProps['items'] = actions.map((entry) => ({
    key: entry.key,
    disabled: Boolean(invokingKey) || (entry.action.requireSelection === true && activeSelectionText.trim().length === 0),
    label: `${entry.action.title} (${entry.pluginName})`,
    onClick: () => void handleRunAction(entry),
  }));
  const triggerLabel = t('plugin.query_editor.actions_menu', { defaultValue: 'Plugin Actions' });

  return (
    <>
      <Tooltip title={triggerLabel}>
        <span className="gn-v2-query-toolbar-menu-trigger" data-testid="plugin-query-editor-actions">
          <Dropdown menu={{ items: menuItems }} placement="bottomRight" trigger={['click']} onOpenChange={(open) => { if (open) captureWindowSelection(); }}>
            <QueryToolbarButton aria-label={triggerLabel} className="gn-v2-query-toolbar-icon-action" icon={<ApiOutlined />} disabled={loading || Boolean(invokingKey)} onMouseDown={captureWindowSelection} />
          </Dropdown>
        </span>
      </Tooltip>
      <PluginQueryEditorResultModals pendingReplacement={pendingReplacement} diagnosticResult={diagnosticResult} readOnly={targetReadOnly} canApplyReplacement={canApplyReplacement} t={t} onApplyReplacement={handleApplyReplacement} onCloseReplacement={() => setPendingReplacement(null)} onCloseDiagnostic={() => setDiagnosticResult(null)} />
    </>
  );
};

export const PluginQueryEditorActionButton: React.FC<Props> = ({
  isElasticsearchMode,
  loading = false,
  t,
  context,
  bridge,
}) => {
  const storeDialect = useStore((state) => {
    if (context?.dialect !== undefined || isElasticsearchMode) return '';
    const tabList = state.tabs ?? EMPTY_TABS;
    const currentTab = tabList.find((item) => item.id === (state.activeTabId ?? ''));
    if (!currentTab) return '';
    const connList = state.connections ?? EMPTY_CONNECTIONS;
    return connList.find((conn) => conn.id === currentTab.connectionId)?.config?.type ?? '';
  });
  const dialect = context?.dialect ?? (isElasticsearchMode ? 'elasticsearch' : storeDialect);
  const { actions, invokeAction } = usePluginQueryEditorActions(dialect, bridge);

  if (actions.length === 0) return null;

  return (
    <PluginQueryEditorActionButtonInner
      dialect={dialect}
      actions={actions}
      invokeAction={invokeAction}
      loading={loading}
      t={t}
      context={context}
    />
  );
};
