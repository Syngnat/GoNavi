import React, { useLayoutEffect, useRef, useState } from 'react';

export type SettingsPaneTransitionDirection = 'down' | 'up' | 'none';

export interface SettingsCenterAnimatedPaneProps {
  paneKey: string;
  orderKey: string;
  orderedKeys: ReadonlyArray<string>;
  style?: React.CSSProperties;
  children: React.ReactNode;
}

/**
 * Wraps the active Settings Center detail body and updates vertical transition
 * direction inside useLayoutEffect (before browser paint) while keeping render pure.
 */
export const SettingsCenterAnimatedPane: React.FC<SettingsCenterAnimatedPaneProps> = ({
  paneKey,
  orderKey,
  orderedKeys,
  style,
  children,
}) => {
  const prevRef = useRef<{ paneKey: string; orderKey: string }>({ paneKey, orderKey });
  const [direction, setDirection] = useState<SettingsPaneTransitionDirection>('none');

  useLayoutEffect(() => {
    const prev = prevRef.current;
    if (prev.orderKey === orderKey && prev.paneKey === paneKey) {
      return;
    }
    if (prev.orderKey !== orderKey) {
      const prevIdx = orderedKeys.indexOf(prev.orderKey);
      const nextIdx = orderedKeys.indexOf(orderKey);
      const nextDir: SettingsPaneTransitionDirection = prevIdx >= 0 && nextIdx >= 0 && prevIdx !== nextIdx
        ? (nextIdx > prevIdx ? 'down' : 'up')
        : 'down';
      prevRef.current = { paneKey, orderKey };
      setDirection(nextDir);
      return;
    }
    prevRef.current = { paneKey, orderKey };
    setDirection('none');
  }, [orderKey, orderedKeys, paneKey]);

  return (
    <div
      key={paneKey}
      className="gn-settings-pane-stage"
      data-pane-transition-dir={direction}
      style={style}
    >
      {children}
    </div>
  );
};

export default SettingsCenterAnimatedPane;
