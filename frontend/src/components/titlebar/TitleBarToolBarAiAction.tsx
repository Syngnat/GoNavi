import type React from 'react';
import { TitlebarSparkColorIcon } from './gonaviTitlebarIcons';

export interface TitleBarToolBarAiActionProps {
  label: string;
  // Full name used for accessible label and hover tooltip.
  title: string;
  active: boolean;
  onClick: () => void;
  style?: React.CSSProperties;
}

// AI action button in the top toolbar (icon + label).
export default function TitleBarToolBarAiAction({ label, title, active, onClick, style }: TitleBarToolBarAiActionProps) {
  return (
    <button
      type="button"
      className="gn-v2-titlebar-quick-action"
      data-gonavi-ai-toolbar-action="true"
      data-titlebar-toolbar-item-active={active ? 'true' : undefined}
      data-no-titlebar-toggle="true"
      aria-label={title}
      aria-pressed={active}
      title={title}
      style={style}
      onClick={onClick}
    >
      <span className="gn-titlebar-toolbar-item-icon" data-titlebar-toolbar-icon="ai" aria-hidden="true">
        <TitlebarSparkColorIcon size="100%" />
      </span>
      <span className="gn-titlebar-toolbar-item-label">{label}</span>
    </button>
  );
}
