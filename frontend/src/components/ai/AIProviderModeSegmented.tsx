import React, { useRef } from 'react';
import { GonaviSlidingActivePill } from '../../ui-kit/primitives/SlidingActivePill';

export interface AIProviderModeOption {
  value: string;
  label: string;
}

interface AIProviderModeSegmentedProps {
  value?: string;
  options: readonly AIProviderModeOption[];
  ariaLabel: string;
  disabled?: boolean;
  onChange?: (value: string) => void;
}

const AIProviderModeSegmented: React.FC<AIProviderModeSegmentedProps> = ({
  value,
  options,
  ariaLabel,
  disabled = false,
  onChange,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const activeValue = value || options[0]?.value || '';

  return (
    <div
      ref={containerRef}
      className="gonavi-ai-editor-mode-switch"
      role="radiogroup"
      aria-label={ariaLabel}
    >
      <GonaviSlidingActivePill
        containerRef={containerRef}
        activeSelector=".gonavi-ai-editor-mode-btn.is-active"
        deps={[activeValue, options.length]}
        className="gonavi-ai-editor-mode-pill"
      />
      {options.map((option) => {
        const active = option.value === activeValue;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            data-value={option.value}
            disabled={disabled}
            className={`gonavi-ai-editor-mode-btn${active ? ' is-active' : ''}`}
            onClick={() => {
              if (!disabled && option.value !== activeValue) {
                onChange?.(option.value);
              }
            }}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
};

export default AIProviderModeSegmented;
