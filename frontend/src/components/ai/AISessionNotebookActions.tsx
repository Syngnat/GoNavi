import React, { useEffect, useRef, useState } from 'react';

import type { I18nParams } from '../../i18n/types';
import {
  downloadNotebookMarkdown,
  openNotebookSQLInQueryTab,
} from '../../utils/aiWorkbenchActions';
import { buildSessionNotebook } from './aiPhase6Client';

interface AISessionNotebookActionsProps {
  sessionId?: string;
  title?: string;
  copy: (key: string, params?: I18nParams) => string;
}

export const AISessionNotebookActions: React.FC<AISessionNotebookActionsProps> = ({
  sessionId = '',
  title = '',
  copy,
}) => {
  const [busyMode, setBusyMode] = useState<'none' | 'export' | 'open_sql'>('none');
  const mountedRef = useRef(true);
  const activeSessionRef = useRef(sessionId.trim());
  activeSessionRef.current = sessionId.trim();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const trimmedId = sessionId.trim();
  const disabled = !trimmedId || busyMode !== 'none';

  const handleAction = async (mode: 'export' | 'open_sql') => {
    if (disabled) return;
    const requestedSessionId = trimmedId;
    setBusyMode(mode);
    try {
      const nb = await buildSessionNotebook(requestedSessionId, title);
      if (!mountedRef.current || activeSessionRef.current !== requestedSessionId) return;
      if (mode === 'export') {
        downloadNotebookMarkdown(nb);
      } else {
        openNotebookSQLInQueryTab(nb);
      }
    } catch {
      // Errors stay non-fatal inside lightweight popover controls.
    } finally {
      if (mountedRef.current) setBusyMode('none');
    }
  };

  const btnStyle: React.CSSProperties = {
    padding: '4px 8px',
    borderRadius: 6,
    border: '1px solid rgba(128, 128, 128, 0.3)',
    background: 'transparent',
    color: 'inherit',
    fontSize: 11,
    cursor: disabled ? 'not-allowed' : 'pointer',
    opacity: disabled ? 0.55 : 1,
  };

  return (
    <div
      data-testid="ai-session-notebook-actions"
      style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 6 }}
    >
      <button type="button" disabled={disabled} onClick={() => { void handleAction('export'); }} style={btnStyle}>
        {copy('ai_chat.phase6.notebook.export_md')}
      </button>
      <button type="button" disabled={disabled} onClick={() => { void handleAction('open_sql'); }} style={btnStyle}>
        {copy('ai_chat.phase6.notebook.open_sql_tab')}
      </button>
    </div>
  );
};

export default AISessionNotebookActions;
