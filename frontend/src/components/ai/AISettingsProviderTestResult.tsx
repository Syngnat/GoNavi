import React from 'react';
import { CheckOutlined, InfoCircleOutlined, LoadingOutlined } from '@ant-design/icons';

import type { ProviderCheckResult } from '../../utils/aiProviderManagement';

export const PROVIDER_TEST_ERROR_DETAILS_ID = 'gonavi-ai-provider-test-error-details';

export const copyProviderTestError = async (text: string): Promise<boolean> => {
  const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard;
  if (typeof clipboard?.writeText !== 'function') return false;
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
};

interface AISettingsProviderTestResultProps {
  testStatus: 'idle' | 'success' | 'error';
  testResult?: ProviderCheckResult | null;
  testing?: boolean;
  variant?: 'footer' | 'inspector';
  copy: (key: string, params?: Record<string, string | number>) => string;
  testAction: React.ReactNode;
  saveAction: React.ReactNode;
}

const AISettingsProviderTestResult: React.FC<AISettingsProviderTestResultProps> = ({
  testStatus,
  testResult,
  testing = false,
  variant = 'footer',
  copy,
  testAction,
  saveAction,
}) => {
  const errorMessage = testStatus === 'error' && testResult && !testResult.success
    ? String(testResult.message || '')
    : '';
  const canInspectError = errorMessage.length > 0;
  const [detailsOpen, setDetailsOpen] = React.useState(false);
  const [copyState, setCopyState] = React.useState<'idle' | 'copied' | 'failed'>('idle');

  React.useEffect(() => {
    setDetailsOpen(false);
    setCopyState('idle');
  }, [errorMessage, testStatus]);

  const handleCopy = async () => {
    setCopyState((await copyProviderTestError(errorMessage)) ? 'copied' : 'failed');
  };

  const summary = testResult
    ? (testResult.success
      ? <><CheckOutlined /> {copy(`ai_settings.test.${testResult.checkKind}`)}</>
      : testResult.message)
    : null;

  if (variant === 'inspector') {
    const stateClass = testing
      ? 'is-testing'
      : testStatus === 'success'
        ? 'is-success'
        : testStatus === 'error'
          ? 'is-error'
          : 'is-idle';

    return (
      <div className="gonavi-ai-editor-diag-result">
        {testAction}
        <div
          className={`gonavi-ai-editor-diag-callout ${stateClass}`}
          role={testStatus === 'error' ? 'alert' : 'status'}
          data-error={testStatus === 'error'}
        >
          {testing ? (
            <span className="gonavi-ai-editor-diag-callout-text">
              <LoadingOutlined aria-hidden="true" />
              <span>{copy('ai_settings.provider.editor.diagnostics_testing')}</span>
            </span>
          ) : summary ? (
            <span className="gonavi-ai-provider-test-result-summary">{summary}</span>
          ) : (
            <span className="gonavi-ai-editor-diag-callout-text">
              <InfoCircleOutlined aria-hidden="true" />
              <span>{copy('ai_settings.provider.editor.diagnostics_ready')}</span>
            </span>
          )}
        </div>
        {canInspectError && (
          <div className="gonavi-ai-provider-test-error-disclosure">
            <button
              type="button"
              className="gonavi-ai-provider-test-result-toggle"
              aria-expanded={detailsOpen}
              aria-controls={PROVIDER_TEST_ERROR_DETAILS_ID}
              onClick={() => setDetailsOpen((open) => !open)}
            >
              {copy(detailsOpen ? 'ai_settings.test.error.hide' : 'ai_settings.test.error.details')}
            </button>
          </div>
        )}
        {canInspectError && detailsOpen && (
          <div id={PROVIDER_TEST_ERROR_DETAILS_ID} className="gonavi-ai-provider-test-error-details">
            <pre className="gonavi-ai-provider-test-error-body">{errorMessage}</pre>
            <div className="gonavi-ai-provider-test-error-toolbar">
              <button
                type="button"
                className="gonavi-ai-provider-test-error-copy"
                onClick={() => { void handleCopy(); }}
              >
                {copy(copyState === 'copied' ? 'ai_settings.test.error.copied' : 'ai_settings.test.error.copy')}
              </button>
              {copyState === 'failed' && (
                <span className="gonavi-ai-provider-test-error-copy-failed" role="status">
                  {copy('ai_settings.clipboard.error.unsupported')}
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="gonavi-ai-provider-footer">
      <div className="gonavi-ai-provider-actions">
        {testAction}
        <div
          className="gonavi-ai-provider-test-result"
          role={testStatus === 'error' ? 'alert' : 'status'}
          data-error={testStatus === 'error'}
        >
          {summary && <span className="gonavi-ai-provider-test-result-summary">{summary}</span>}
        </div>
        {saveAction}
      </div>
      {canInspectError && (
        <div className="gonavi-ai-provider-test-error-disclosure">
          <button
            type="button"
            className="gonavi-ai-provider-test-result-toggle"
            aria-expanded={detailsOpen}
            aria-controls={PROVIDER_TEST_ERROR_DETAILS_ID}
            onClick={() => setDetailsOpen((open) => !open)}
          >
            {copy(detailsOpen ? 'ai_settings.test.error.hide' : 'ai_settings.test.error.details')}
          </button>
        </div>
      )}
      {canInspectError && detailsOpen && (
        <div id={PROVIDER_TEST_ERROR_DETAILS_ID} className="gonavi-ai-provider-test-error-details">
          <pre className="gonavi-ai-provider-test-error-body">{errorMessage}</pre>
          <div className="gonavi-ai-provider-test-error-toolbar">
            <button
              type="button"
              className="gonavi-ai-provider-test-error-copy"
              onClick={() => { void handleCopy(); }}
            >
              {copy(copyState === 'copied' ? 'ai_settings.test.error.copied' : 'ai_settings.test.error.copy')}
            </button>
            {copyState === 'failed' && (
              <span className="gonavi-ai-provider-test-error-copy-failed" role="status">
                {copy('ai_settings.clipboard.error.unsupported')}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default AISettingsProviderTestResult;
