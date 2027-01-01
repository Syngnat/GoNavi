import React, { useRef } from 'react';

import { GonaviSlidingActivePill } from '../../ui-kit/primitives/SlidingActivePill';
import type { OverlayWorkbenchTheme } from '../../utils/overlayWorkbenchTheme';

export type AIMCPSettingsViewKey = 'external-clients' | 'tool-sources';

export interface AISettingsMCPTabsProps {
  activeView: AIMCPSettingsViewKey;
  navAriaLabel: string;
  externalClientsLabel: string;
  toolSourcesLabel: string;
  externalClientsBadge?: string;
  toolSourcesBadge?: string;
  overlayTheme: OverlayWorkbenchTheme;
  onSelectView: (view: AIMCPSettingsViewKey) => void;
}

const AISettingsMCPTabs: React.FC<AISettingsMCPTabsProps> = ({
  activeView,
  navAriaLabel,
  externalClientsLabel,
  toolSourcesLabel,
  externalClientsBadge,
  toolSourcesBadge,
  overlayTheme,
  onSelectView,
}) => {
  const tabsRef = useRef<HTMLDivElement>(null);
  const tabs = [
    { key: 'external-clients' as const, source: externalClientsLabel, target: 'GoNavi', badge: externalClientsBadge },
    { key: 'tool-sources' as const, source: 'GoNavi', target: toolSourcesLabel, badge: toolSourcesBadge },
  ];

  return (
    <div
      ref={tabsRef}
      className="gonavi-ai-mcp-tabs"
      role="tablist"
      aria-label={navAriaLabel}
    >
      <GonaviSlidingActivePill
        containerRef={tabsRef}
        activeSelector=".gonavi-ai-mcp-tab.is-active"
        deps={[activeView, externalClientsBadge, toolSourcesBadge]}
        className="gn-mcp-tabs-active-pill"
      />
      {tabs.map((tab, tabIndex) => {
        const active = activeView === tab.key;
        return (
          <button
            key={tab.key}
            id={`gonavi-ai-mcp-tab-${tab.key}`}
            type="button"
            role="tab"
            aria-label={`${tab.source} → ${tab.target}`}
            aria-selected={active}
            aria-controls={`gonavi-ai-mcp-panel-${tab.key}`}
            tabIndex={active ? 0 : -1}
            className={`gonavi-ai-mcp-tab${active ? ' is-active' : ''}`}
            onClick={() => onSelectView(tab.key)}
            onKeyDown={(event) => {
              if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) {
                return;
              }
              event.preventDefault();
              const nextIndex = event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? tabs.length - 1
                  : event.key === 'ArrowRight'
                    ? (tabIndex + 1) % tabs.length
                    : (tabIndex - 1 + tabs.length) % tabs.length;
              onSelectView(tabs[nextIndex].key);
              const tabButtons = event.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role="tab"]');
              tabButtons?.[nextIndex]?.focus();
            }}
            style={{ color: active ? overlayTheme.selectedText : overlayTheme.mutedText }}
          >
            <span>{tab.source}</span>
            <span className="gonavi-ai-mcp-route-arrow" aria-hidden>→</span>
            <span>{tab.target}</span>
            {tab.badge && <span className="gonavi-ai-mcp-tab-badge">{tab.badge}</span>}
          </button>
        );
      })}
    </div>
  );
};

export default AISettingsMCPTabs;
