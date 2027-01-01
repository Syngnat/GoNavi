import React from 'react';
import { Button } from 'antd';
import { CheckOutlined, CloseOutlined, PlusOutlined } from '@ant-design/icons';

import { parseExtraBodyJson, prettifyExtraBodyJson } from '../../utils/aiProviderExtraBody';
import './AIProviderEditorControls.css';

export interface AIProviderExtraBodyEditorProps {
  id?: string;
  value?: string;
  onChange?: (value: string) => void;
  addLabel: string;
  formatLabel: string;
  clearLabel: string;
  validLabel: string;
  placeholder: string;
  ariaLabel: string;
}

const AIProviderExtraBodyEditor: React.FC<AIProviderExtraBodyEditorProps> = ({
  id,
  value = '',
  onChange,
  addLabel,
  formatLabel,
  clearLabel,
  validLabel,
  placeholder,
  ariaLabel,
}) => {
  const hasContent = value.trim().length > 0;
  const [opened, setOpened] = React.useState(hasContent);

  React.useEffect(() => {
    if (hasContent) setOpened(true);
  }, [hasContent]);

  const parsed = React.useMemo(() => parseExtraBodyJson(value), [value]);

  const handleFormat = () => {
    const formatted = prettifyExtraBodyJson(value);
    if (formatted.ok) {
      onChange?.(formatted.formatted);
    }
  };

  const handleClear = () => {
    onChange?.('');
    setOpened(false);
  };

  if (!opened && !hasContent) {
    return (
      <div className="gonavi-ai-extra-body-collapsed">
        <Button
          className="gonavi-ai-provider-kv-add"
          type="dashed"
          size="middle"
          icon={<PlusOutlined />}
          onClick={() => setOpened(true)}
        >
          {addLabel}
        </Button>
      </div>
    );
  }

  return (
    <div
      className={`gonavi-ai-extra-body-editor${hasContent && !parsed.ok ? ' is-invalid' : ''}`}
      data-testid="ai-provider-extra-body-editor"
    >
      <div className="gonavi-ai-extra-body-toolbar">
        <span className="gonavi-ai-extra-body-badge">JSON</span>
        {hasContent && parsed.ok ? (
          <span className="gonavi-ai-extra-body-status is-valid">
            <CheckOutlined aria-hidden="true" />
            <span>{validLabel}</span>
          </span>
        ) : null}
        <div className="gonavi-ai-extra-body-actions">
          <button
            type="button"
            className="gonavi-ai-extra-body-tool-btn"
            disabled={!hasContent || !parsed.ok}
            onClick={handleFormat}
          >
            {formatLabel}
          </button>
          <button
            type="button"
            className="gonavi-ai-extra-body-tool-btn is-clear"
            aria-label={clearLabel}
            onClick={handleClear}
          >
            <CloseOutlined aria-hidden="true" />
            <span>{clearLabel}</span>
          </button>
        </div>
      </div>
      <textarea
        id={id}
        className="gonavi-ai-extra-body-textarea"
        aria-label={ariaLabel}
        rows={4}
        spellCheck={false}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange?.(event.target.value)}
      />
    </div>
  );
};

export default AIProviderExtraBodyEditor;
