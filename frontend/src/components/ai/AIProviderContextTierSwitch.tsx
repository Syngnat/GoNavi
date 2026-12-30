import React, { useRef } from 'react';
import { formatContextSize } from '../../utils/aiChatRuntime';
import { GonaviSlidingActivePill } from '../../ui-kit/primitives/SlidingActivePill';
import './AIProviderEditorControls.css';

export interface AIProviderContextTierSwitchProps {
  id?: string;
  value?: number;
  options: readonly number[];
  defaultWindow?: number;
  ariaLabel: string;
  defaultTagLabel: string;
  disabled?: boolean;
  onChange?: (value: number) => void;
}

const AIProviderContextTierSwitch: React.FC<AIProviderContextTierSwitchProps> = ({
  id,
  value = 0,
  options,
  defaultWindow,
  ariaLabel,
  defaultTagLabel,
  disabled = false,
  onChange,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const resolvedDefault = defaultWindow && options.includes(defaultWindow)
    ? defaultWindow
    : options[0] || 0;
  const activeTier = value && options.includes(value) ? value : resolvedDefault;

  return (
    <div
      id={id}
      ref={containerRef}
      className="gonavi-ai-context-tier-switch"
      role="radiogroup"
      aria-label={ariaLabel}
      data-testid="ai-provider-context-tier-switch"
    >
      <GonaviSlidingActivePill
        containerRef={containerRef}
        activeSelector=".gonavi-ai-context-tier-btn.is-active"
        deps={[activeTier, options.join(',')]}
        className="gonavi-ai-context-tier-pill"
      />
      {options.map((tier) => {
        const active = tier === activeTier;
        const isDefault = tier === resolvedDefault;
        return (
          <button
            key={tier}
            type="button"
            role="radio"
            aria-checked={active}
            data-tier={tier}
            disabled={disabled}
            className={`gonavi-ai-context-tier-btn${active ? ' is-active' : ''}`}
            onClick={() => {
              if (!disabled && tier !== activeTier) {
                onChange?.(isDefault ? 0 : tier);
              }
            }}
          >
            <span className="gonavi-ai-context-tier-size">{formatContextSize(tier)}</span>
            {isDefault ? (
              <span className="gonavi-ai-context-tier-default">{defaultTagLabel}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
};

export default AIProviderContextTierSwitch;
