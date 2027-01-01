import React, {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from 'react';

export type GonaviActionFeedbackPhase = 'idle' | 'pending' | 'success';

export interface GonaviActionFeedbackButtonProps {
  onAction: (event: MouseEvent<HTMLButtonElement>) => unknown | Promise<unknown>;
  children: ReactNode;
  /** Optional confirmation label shown during the `✓` state (defaults to `children`). */
  successLabel?: ReactNode;
  /** Optional screen-reader live announcement text emitted on success. */
  successAnnouncement?: string;
  /** Optional label shown while an async `onAction` promise is pending. */
  pendingLabel?: ReactNode;
  icon?: ReactNode;
  successIcon?: ReactNode;
  /** Duration in ms to hold the `✓` confirmation state after success (defaults to 1400). */
  feedbackDurationMs?: number;
  variant?: 'default' | 'primary' | 'subtle' | 'danger';
  size?: 'sm' | 'md';
  disabled?: boolean;
  title?: string;
  ariaLabel?: string;
  className?: string;
  style?: CSSProperties;
  onError?: (error: unknown) => void;
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === 'object'
    && value !== null
    && 'then' in value
    && typeof (value as { then?: unknown }).then === 'function'
  );
}

function useActionFeedbackController(
  onAction: (event: MouseEvent<HTMLButtonElement>) => unknown | Promise<unknown>,
  feedbackDurationMs: number,
  disabled: boolean,
  onError?: (error: unknown) => void,
) {
  const [phase, setPhase] = useState<GonaviActionFeedbackPhase>('idle');
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mountedRef = useRef(true);
  const callSeqRef = useRef(0);

  const clearFeedbackTimer = () => {
    if (timerRef.current !== undefined) {
      clearTimeout(timerRef.current);
      timerRef.current = undefined;
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearFeedbackTimer();
    };
  }, []);

  const enterSuccessState = (seq: number) => {
    if (!mountedRef.current || callSeqRef.current !== seq) return;
    clearFeedbackTimer();
    setPhase('success');
    timerRef.current = setTimeout(() => {
      timerRef.current = undefined;
      if (mountedRef.current && callSeqRef.current === seq) setPhase('idle');
    }, Math.max(0, feedbackDurationMs));
  };

  const resetToIdle = (seq: number) => {
    clearFeedbackTimer();
    if (mountedRef.current && callSeqRef.current === seq) setPhase('idle');
  };

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (disabled || phase === 'pending') return;
    clearFeedbackTimer();
    const seq = ++callSeqRef.current;

    try {
      const outcome = onAction(event);
      if (isPromiseLike(outcome)) {
        setPhase('pending');
        outcome.then(
          (resolved) => {
            if (!mountedRef.current || callSeqRef.current !== seq) return;
            if (resolved === false) resetToIdle(seq);
            else enterSuccessState(seq);
          },
          (error: unknown) => {
            resetToIdle(seq);
            onError?.(error);
          },
        );
        return;
      }
      if (outcome !== false) enterSuccessState(seq);
      else resetToIdle(seq);
    } catch (error) {
      resetToIdle(seq);
      onError?.(error);
    }
  };

  return { phase, handleClick };
}

export const GonaviActionFeedbackButton: React.FC<GonaviActionFeedbackButtonProps> = ({
  onAction,
  children,
  successLabel,
  successAnnouncement,
  pendingLabel,
  icon,
  successIcon,
  feedbackDurationMs = 1400,
  variant = 'default',
  size = 'md',
  disabled = false,
  title,
  ariaLabel,
  className,
  style,
  onError,
}) => {
  const { phase, handleClick } = useActionFeedbackController(
    onAction,
    feedbackDurationMs,
    disabled,
    onError,
  );

  const renderedIcon = phase === 'success' ? (successIcon ?? '✓') : icon;
  const renderedLabel =
    phase === 'success'
      ? (successLabel ?? children)
      : phase === 'pending'
        ? (pendingLabel ?? children)
        : children;
  const liveMessage =
    phase === 'success'
      ? (successAnnouncement
        ?? (typeof successLabel === 'string' ? successLabel : 'Action completed'))
      : '';

  return (
    <button
      type="button"
      className={[
        'gn-action-feedback-btn',
        'gn-ui-pressable',
        variant !== 'default' ? `gn-action-feedback-btn--${variant}` : '',
        size === 'sm' ? 'gn-action-feedback-btn--sm' : '',
        className,
      ].filter(Boolean).join(' ')}
      data-feedback-state={phase}
      aria-busy={phase === 'pending' || undefined}
      aria-disabled={disabled || phase === 'pending' || undefined}
      aria-label={ariaLabel}
      disabled={disabled}
      title={title}
      onClick={handleClick}
      style={style}
    >
      <span className="gn-action-feedback-content" key={phase === 'success' ? 'ok' : 'base'}>
        {renderedIcon !== undefined && renderedIcon !== null && (
          <span className="gn-action-feedback-icon" aria-hidden="true">
            {renderedIcon}
          </span>
        )}
        <span className="gn-action-feedback-label">{renderedLabel}</span>
      </span>
      <span className="gn-sr-only" role="status" aria-live="polite">
        {liveMessage}
      </span>
    </button>
  );
};
