import React from 'react';

export interface RollingNumberProps {
    value: string | number;
    className?: string;
    dataStatisticValue?: string;
}

const DIGIT_REEL = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

/**
 * GPU-composited vertical odometer rolling number display.
 * Unchanged digits remain stationary while changed digits roll smoothly up or down
 * using motionTokens.css durations/easings (snapping cleanly in reduced/low-spec tiers).
 */
export const RollingNumber: React.FC<RollingNumberProps> = React.memo(({
    value,
    className,
    dataStatisticValue,
}) => {
    const text = String(value);
    const chars = Array.from(text);

    return (
        <span
            className={`gn-rolling-number${className ? ` ${className}` : ''}`}
            aria-label={text}
            data-rolling-value={text}
            data-statistic-value={dataStatisticValue}
        >
            {chars.map((char, idx) => {
                // Anchor digit keys from the right so growing integer lengths (e.g. 9 -> 10)
                // keep the ones/tenths columns aligned and rolling smoothly.
                const rightIndex = chars.length - 1 - idx;
                if (char >= '0' && char <= '9') {
                    const digit = Number(char);
                    return (
                        <span
                            key={`d-${rightIndex}`}
                            className="gn-rolling-number-slot"
                            aria-hidden="true"
                        >
                            <span
                                className="gn-rolling-number-reel"
                                data-digit={digit}
                                style={{ transform: `translate3d(0, ${digit * -10}%, 0)` }}
                            >
                                {DIGIT_REEL.map((n) => (
                                    <span key={n} className="gn-rolling-number-digit">
                                        {n}
                                    </span>
                                ))}
                            </span>
                        </span>
                    );
                }
                return (
                    <span
                        key={`s-${rightIndex}-${char}`}
                        className="gn-rolling-number-static"
                        aria-hidden="true"
                    >
                        {char}
                    </span>
                );
            })}
        </span>
    );
});
