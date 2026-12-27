import React, { useState } from 'react';
import { Button, Input, message } from 'antd';
import { CheckOutlined, CloseOutlined, PlayCircleOutlined, SendOutlined } from '@ant-design/icons';

import AiSparkOutlined from '../../icons/AiSparkOutlined';
import { requestDataGridNaturalLanguageWhere } from './dataGridNlFilter';

export interface DataGridNLFilterBarProps {
  open: boolean;
  darkMode: boolean;
  panelFrameColor: string;
  panelRadius: number;
  dbType: string;
  columns: string[];
  currentWhere: string;
  translate: (key: string, params?: Record<string, string | number>) => string;
  onFillDraft: (whereExpr: string) => void;
  onFillAndApply: (whereExpr: string) => void;
  onClose: () => void;
}

export const DataGridNLFilterBar: React.FC<DataGridNLFilterBarProps> = ({
  open,
  darkMode,
  panelFrameColor,
  panelRadius,
  dbType,
  columns,
  currentWhere,
  translate,
  onFillDraft,
  onFillAndApply,
  onClose,
}) => {
  const [prompt, setPrompt] = useState('');
  const [generating, setGenerating] = useState(false);
  const [previewWhere, setPreviewWhere] = useState('');

  if (!open) return null;

  const handleGenerate = async () => {
    const trimmed = prompt.trim();
    if (!trimmed) return;
    setGenerating(true);
    try {
      const generated = await requestDataGridNaturalLanguageWhere({
        prompt: trimmed,
        dbType,
        columns,
        currentWhere,
      });
      if (!generated) {
        void message.warning(translate('data_grid.nl_filter.empty_result'));
        return;
      }
      setPreviewWhere(generated);
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div
      data-testid="data-grid-nl-filter-bar"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        padding: '8px 12px',
        marginBottom: 10,
        borderRadius: Math.max(8, panelRadius - 2),
        border: `1px solid ${panelFrameColor}`,
        background: darkMode ? 'rgba(37, 99, 235, 0.08)' : 'rgba(37, 99, 235, 0.04)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <AiSparkOutlined style={{ color: '#2563eb', fontSize: 14 }} />
        <Input
          size="small"
          value={prompt}
          disabled={generating}
          onChange={(e) => setPrompt(e.target.value)}
          onPressEnter={() => { void handleGenerate(); }}
          placeholder={translate('data_grid.nl_filter.placeholder')}
          style={{ flex: '1 1 240px', minWidth: 180 }}
        />
        <Button size="small" type="primary" icon={<SendOutlined />} loading={generating} disabled={!prompt.trim()} onClick={() => { void handleGenerate(); }}>
          {translate('data_grid.nl_filter.generate')}
        </Button>
        <Button size="small" type="text" icon={<CloseOutlined />} aria-label={translate('common.cancel')} onClick={onClose} />
      </div>

      {previewWhere ? (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <code
            data-testid="data-grid-nl-filter-preview"
            style={{
              flex: '1 1 220px',
              padding: '3px 8px',
              borderRadius: 6,
              background: darkMode ? 'rgba(0,0,0,0.28)' : 'rgba(255,255,255,0.9)',
              fontFamily: 'var(--gn-font-mono)',
              fontSize: 12,
              overflowWrap: 'anywhere',
            }}
          >
            {previewWhere}
          </code>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Button size="small" icon={<CheckOutlined />} onClick={() => onFillDraft(previewWhere)}>
              {translate('data_grid.nl_filter.fill_only')}
            </Button>
            <Button
              size="small"
              type="primary"
              icon={<PlayCircleOutlined />}
              onClick={() => {
                onFillAndApply(previewWhere);
                onClose();
              }}
            >
              {translate('data_grid.nl_filter.fill_and_apply')}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
};
