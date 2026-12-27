import React, { useRef, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { GonaviSlidingActivePill } from './SlidingActivePill';

export interface GonaviSegmentOption<T extends string = string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  badge?: ReactNode;
  disabled?: boolean;
  title?: string;
}

export interface GonaviSegmentedSwitchProps<T extends string = string> {
  options: ReadonlyArray<GonaviSegmentOption<T>>;
  value: T;
  onChange: (value: T) => void;
  size?: 'sm' | 'md';
  fullWidth?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
  style?: CSSProperties;
}

function findNextEnabledIndex<T extends { disabled?: boolean }>(
  items: ReadonlyArray<T>,
  startIndex: number,
  step: 1 | -1,
): number {
  const count = items.length;
  if (count === 0) return -1;
  for (let offset = 1; offset <= count; offset += 1) {
    const candidate = (startIndex + offset * step + count) % count;
    if (!items[candidate]?.disabled) {
      return candidate;
    }
  }
  return -1;
}

function findBoundaryEnabledIndex<T extends { disabled?: boolean }>(
  items: ReadonlyArray<T>,
  fromEnd: boolean,
): number {
  if (fromEnd) {
    for (let index = items.length - 1; index >= 0; index -= 1) {
      if (!items[index]?.disabled) return index;
    }
    return -1;
  }
  return items.findIndex((item) => !item.disabled);
}

export function GonaviSegmentedSwitch<T extends string = string>({
  options,
  value,
  onChange,
  size = 'md',
  fullWidth = false,
  disabled = false,
  ariaLabel,
  className,
  style,
}: GonaviSegmentedSwitchProps<T>) {
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const activeIndex = options.findIndex((option) => option.value === value);
  const firstEnabledIndex = findBoundaryEnabledIndex(options, false);
  const focusableIndex = activeIndex >= 0 && !options[activeIndex]?.disabled
    ? activeIndex
    : firstEnabledIndex;

  const commitIndex = (targetIndex: number) => {
    if (targetIndex < 0 || targetIndex >= options.length) return;
    const next = options[targetIndex];
    if (!next || next.disabled) return;
    buttonRefs.current[targetIndex]?.focus();
    if (next.value !== value) {
      onChange(next.value);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    if (disabled) return;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      commitIndex(findNextEnabledIndex(options, currentIndex, 1));
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      commitIndex(findNextEnabledIndex(options, currentIndex, -1));
    } else if (event.key === 'Home') {
      event.preventDefault();
      commitIndex(findBoundaryEnabledIndex(options, false));
    } else if (event.key === 'End') {
      event.preventDefault();
      commitIndex(findBoundaryEnabledIndex(options, true));
    }
  };

  const trackStyle: CSSProperties = {
    ...style,
    ['--gn-seg-count' as string]: Math.max(options.length, 1),
    ['--gn-seg-index' as string]: Math.max(activeIndex, 0),
  };

  return (
    <div
      className={[
        'gn-segmented-switch',
        size === 'sm' ? 'gn-segmented-switch--sm' : '',
        fullWidth ? 'gn-segmented-switch--full' : '',
        className,
      ].filter(Boolean).join(' ')}
      role="radiogroup"
      aria-label={ariaLabel}
      style={trackStyle}
    >
      {activeIndex >= 0 && <span className="gn-segmented-indicator" aria-hidden="true" />}
      {options.map((option, index) => {
        const isActive = option.value === value;
        const isDisabled = disabled || Boolean(option.disabled);
        const tabIndex = isDisabled ? -1 : index === focusableIndex ? 0 : -1;
        return (
          <button
            key={option.value}
            ref={(el) => {
              buttonRefs.current[index] = el;
            }}
            type="button"
            role="radio"
            aria-checked={isActive}
            tabIndex={tabIndex}
            disabled={isDisabled}
            title={option.title}
            className="gn-segmented-item"
            onClick={() => {
              if (!isDisabled && option.value !== value) {
                onChange(option.value);
              }
            }}
            onKeyDown={(event) => handleKeyDown(event, index)}
          >
            {option.icon}
            <span>{option.label}</span>
            {option.badge !== undefined && option.badge !== null && (
              <span className="gn-segmented-badge">{option.badge}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export interface GonaviFilterPillOption<T extends string = string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  count?: number;
  disabled?: boolean;
}

export interface GonaviFilterPillBarProps<T extends string = string> {
  options: ReadonlyArray<GonaviFilterPillOption<T>>;
  value: T;
  onChange: (value: T) => void;
  size?: 'sm' | 'md';
  ariaLabel?: string;
  className?: string;
  style?: CSSProperties;
}

export function GonaviFilterPillBar<T extends string = string>({
  options,
  value,
  onChange,
  size = 'md',
  ariaLabel,
  className,
  style,
}: GonaviFilterPillBarProps<T>) {
  const barRef = useRef<HTMLDivElement>(null);

  return (
    <div
      ref={barRef}
      className={[
        'gn-filter-pill-bar',
        size === 'sm' ? 'gn-filter-pill-bar--sm' : '',
        className,
      ].filter(Boolean).join(' ')}
      role="group"
      aria-label={ariaLabel}
      style={style}
    >
      <GonaviSlidingActivePill
        containerRef={barRef}
        activeSelector='.gn-filter-pill[aria-pressed="true"]'
        deps={[value, options.length]}
        className="gn-filter-pill-active-pill"
      />
      {options.map((option) => {
        const isActive = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            className="gn-filter-pill gn-ui-pressable"
            aria-pressed={isActive}
            disabled={option.disabled}
            onClick={() => {
              if (!option.disabled && option.value !== value) {
                onChange(option.value);
              }
            }}
          >
            {option.icon}
            <span>{option.label}</span>
            {typeof option.count === 'number' && (
              <span className="gn-filter-pill-count">{option.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
