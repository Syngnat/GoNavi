import React, { useState } from 'react';

import type { I18nParams } from '../../../i18n/types';
import {
  executeWorkbenchActionProposal,
  type AIWorkbenchActionProposal,
} from '../../../utils/aiWorkbenchActions';

interface AIToolWorkbenchActionCardProps {
  proposal: AIWorkbenchActionProposal;
  darkMode: boolean;
  copy: (key: string, params?: I18nParams) => string;
}

export const AIToolWorkbenchActionCard: React.FC<AIToolWorkbenchActionCardProps> = ({
  proposal,
  darkMode,
  copy,
}) => {
  const [launched, setLaunched] = useState(false);

  const handleLaunch = () => {
    executeWorkbenchActionProposal(proposal);
    setLaunched(true);
  };

  return (
    <div
      data-testid="ai-workbench-action-card"
      style={{
        margin: '8px 0',
        padding: '10px 12px',
        borderRadius: 8,
        border: `1px solid ${darkMode ? 'rgba(56,189,248,0.28)' : 'rgba(2,132,199,0.24)'}`,
        background: darkMode ? 'rgba(14,165,233,0.09)' : 'rgba(240,249,255,0.85)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        flexWrap: 'wrap',
      }}
    >
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ fontSize: 13, fontWeight: 700 }}>{proposal.title}</div>
        {proposal.reason && (
          <div style={{ fontSize: 12, opacity: 0.82, marginTop: 2 }}>{proposal.reason}</div>
        )}
      </div>
      <button
        type="button"
        onClick={handleLaunch}
        style={{
          padding: '5px 12px',
          borderRadius: 6,
          border: 'none',
          background: '#0284c7',
          color: '#ffffff',
          fontSize: 12,
          fontWeight: 600,
          cursor: 'pointer',
          flexShrink: 0,
        }}
      >
        {launched
          ? copy('ai_chat.phase6.workbench_action.opened')
          : copy('ai_chat.phase6.workbench_action.open')}
      </button>
    </div>
  );
};

export default AIToolWorkbenchActionCard;
