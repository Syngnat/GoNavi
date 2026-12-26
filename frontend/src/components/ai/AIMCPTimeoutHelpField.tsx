import React from 'react';
import { Input } from 'antd';

import type { AIMCPServerConfig } from '../../types';
import type { OverlayWorkbenchTheme } from '../../utils/overlayWorkbenchTheme';
import AIMCPHelpBlock from './AIMCPHelpBlock';

export interface AIMCPTimeoutFieldCopy {
  title: string;
  description: string;
  placeholder: string;
  presetDefault: string;
  presetRelaxed: string;
  presetSlow: string;
}

export interface AIMCPTimeoutHelpFieldProps {
  server: AIMCPServerConfig;
  cardBorder: string;
  inputBg: string;
  darkMode: boolean;
  overlayTheme: OverlayWorkbenchTheme;
  timeoutCopy: AIMCPTimeoutFieldCopy;
  onChange: (patch: Partial<AIMCPServerConfig>) => void;
}

const AIMCPTimeoutHelpField: React.FC<AIMCPTimeoutHelpFieldProps> = ({
  server,
  cardBorder,
  inputBg,
  darkMode,
  overlayTheme,
  timeoutCopy,
  onChange,
}) => (
  <AIMCPHelpBlock
    title={timeoutCopy.title}
    description={timeoutCopy.description}
    overlayTheme={overlayTheme}
    darkMode={darkMode}
    fieldState="optional"
    example="20"
  >
    <Input
      type="number"
      min={3}
      max={120}
      value={server.timeoutSeconds}
      onChange={(event) => onChange({ timeoutSeconds: Number(event.target.value) || 20 })}
      placeholder={timeoutCopy.placeholder}
      style={{ borderRadius: 10, background: inputBg, border: `1px solid ${cardBorder}` }}
    />
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      {[
        { label: timeoutCopy.presetDefault, value: 20 },
        { label: timeoutCopy.presetRelaxed, value: 45 },
        { label: timeoutCopy.presetSlow, value: 60 },
      ].map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => onChange({ timeoutSeconds: option.value })}
          style={{
            padding: '4px 10px',
            borderRadius: 999,
            border: `1px solid ${cardBorder}`,
            background: server.timeoutSeconds === option.value
              ? (darkMode ? 'rgba(59,130,246,0.18)' : 'rgba(59,130,246,0.12)')
              : (darkMode ? 'rgba(255,255,255,0.03)' : 'rgba(255,255,255,0.75)'),
            color: server.timeoutSeconds === option.value ? '#2563eb' : overlayTheme.mutedText,
            fontSize: 12,
            cursor: 'pointer',
          }}
        >
          {option.label}
        </button>
      ))}
    </div>
  </AIMCPHelpBlock>
);

export default AIMCPTimeoutHelpField;
