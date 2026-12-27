import React, { useState } from 'react';

export type SettingsPaneTransitionDirection = 'down' | 'up' | 'none';

export interface SettingsCenterAnimatedPaneProps {
  paneKey: string;
  orderKey: string;
  orderedKeys: ReadonlyArray<string>;
  style?: React.CSSProperties;
  children: React.ReactNode;
}

/**
 * Wraps the active Settings Center detail body and tracks vertical navigation
 * direction synchronously on prop change so the newly mounted pane starts
 * gliding from the matching edge on its very first frame.
 */
export const SettingsCenterAnimatedPane: React.FC<SettingsCenterAnimatedPaneProps> = ({
  paneKey,
  orderKey,
  orderedKeys,
  style,
  children,
}) => {
  const [navState, setNavState] = useState<{
    lastOrderKey: string;
    direction: SettingsPaneTransitionDirection;
  }>({
    lastOrderKey: orderKey,
    direction: 'none',
  });

  let activeDirection = navState.direction;
  if (navState.lastOrderKey !== orderKey) {
    const prevIdx = orderedKeys.indexOf(navState.lastOrderKey);
    const nextIdx = orderedKeys.indexOf(orderKey);
    activeDirection = prevIdx >= 0 && nextIdx >= 0 && prevIdx !== nextIdx
      ? (nextIdx > prevIdx ? 'down' : 'up')
      : 'down';
    setNavState({
      lastOrderKey: orderKey,
      direction: activeDirection,
    });
  }

  return (
    <div
      key={paneKey}
      className="gn-settings-pane-stage"
      data-pane-transition-dir={activeDirection}
      style={style}
    >
      {children}
    </div>
  );
};

export default SettingsCenterAnimatedPane;
