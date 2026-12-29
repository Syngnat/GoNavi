import React, { useRef } from 'react';
import { GonaviSlidingActivePill } from '../../ui-kit/primitives/SlidingActivePill';

export interface CloudBackupSwitchOption<T extends string> {
  value: T;
  label: string;
  icon?: React.ReactNode;
}

interface CloudBackupSlidingSwitchProps<T extends string> {
  value: T;
  options: ReadonlyArray<CloudBackupSwitchOption<T>>;
  onChange: (value: T) => void;
  className: string;
  ariaLabel: string;
  disabled?: boolean;
  size?: 'sm' | 'md';
}

export function CloudBackupSlidingSwitch<T extends string>({
  value,
  options,
  onChange,
  className,
  ariaLabel,
  disabled = false,
  size = 'md',
}: CloudBackupSlidingSwitchProps<T>) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  return (
    <div
      ref={containerRef}
      role="radiogroup"
      aria-label={ariaLabel}
      className={`gn-v2-cloud-backup-switch ${className} is-${size}${disabled ? ' is-disabled' : ''}`}
    >
      <GonaviSlidingActivePill
        containerRef={containerRef}
        activeSelector=".gn-v2-cloud-backup-switch-btn.is-active"
        deps={[value, options.length, size]}
        insetX={2}
        insetY={2}
      />
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={disabled}
            className={`gn-v2-cloud-backup-switch-btn${active ? ' is-active' : ''}`}
            onClick={() => {
              if (!disabled && option.value !== value) {
                onChange(option.value);
              }
            }}
          >
            {option.icon ? (
              <span className="gn-v2-cloud-backup-switch-icon" aria-hidden="true">
                {option.icon}
              </span>
            ) : null}
            <span>{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}
