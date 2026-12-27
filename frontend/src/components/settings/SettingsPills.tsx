import { useRef } from 'react';
import { GonaviSlidingActivePill } from '../../ui-kit/primitives/SlidingActivePill';

export interface PillOption<T extends string> {
  value: T;
  label: string;
}

interface SettingsPillsProps<T extends string> {
  ariaLabel: string;
  // Optional data-* attribute written on each option button for selectors/tests.
  dataAttribute?: string;
  options: PillOption<T>[];
  value: T;
  onChange: (value: T) => void;
}

// Segmented pill group with a gliding active highlight indicator.
export default function SettingsPills<T extends string>({
  ariaLabel,
  dataAttribute,
  options,
  value,
  onChange,
}: SettingsPillsProps<T>) {
  const containerRef = useRef<HTMLDivElement>(null);

  return (
    <div
      ref={containerRef}
      className="gonavi-settings-pills"
      role="group"
      aria-label={ariaLabel}
    >
      <GonaviSlidingActivePill
        containerRef={containerRef}
        activeSelector=".gonavi-settings-pill.is-active"
        deps={[value, options.length]}
        className="gn-settings-pills-active-pill"
      />
      {options.map((option) => {
        const active = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            className={`gonavi-settings-pill${active ? ' is-active' : ''}`}
            aria-pressed={active}
            {...(dataAttribute ? { [dataAttribute]: option.value } : {})}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
