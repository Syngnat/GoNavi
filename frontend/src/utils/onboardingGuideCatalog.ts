export type OnboardingGuideStepCategory = 'core' | 'feature';

export type OnboardingGuideMode = 'full' | 'whats-new';

export type OnboardingGuideVisualKind =
  | 'welcome'
  | 'top-toolbar'
  | 'query-toolbar'
  | 'connection-profiles'
  | 'sidebar-search'
  | 'ai-assistant'
  | 'data-workflows'
  | 'plugins-appearance'
  | 'shortcuts-replay';

export type OnboardingGuideActionKind =
  | 'open-layout-settings'
  | 'open-editor-settings'
  | 'create-query-tab'
  | 'open-connection-groups'
  | 'open-ai-panel'
  | 'open-shortcut-settings';

export type OnboardingGuidePlacement = 'bottom' | 'top' | 'right' | 'left';

export interface OnboardingGuideStepAction {
  kind: OnboardingGuideActionKind;
  labelKey: string;
  primary?: boolean;
}

export interface OnboardingGuideStepDef {
  id: string;
  category: OnboardingGuideStepCategory;
  sinceVersion: string;
  titleKey: string;
  descriptionKey: string;
  bulletKeys: readonly string[];
  visual: OnboardingGuideVisualKind;
  targetSelectors?: readonly string[];
  preferredPlacement?: OnboardingGuidePlacement;
  actions?: readonly OnboardingGuideStepAction[];
}

export const OPEN_ONBOARDING_GUIDE_EVENT = 'gonavi:open-onboarding-guide';

export interface OpenOnboardingGuideDetail {
  mode?: OnboardingGuideMode;
  startStepId?: string;
}

export const openOnboardingGuide = (options?: OpenOnboardingGuideDetail): void => {
  if (typeof window === 'undefined') {
    return;
  }
  window.dispatchEvent(
    new CustomEvent<OpenOnboardingGuideDetail>(OPEN_ONBOARDING_GUIDE_EVENT, {
      detail: options ?? {},
    }),
  );
};

// Ordered list of onboarding steps. Append future highlights with category='feature'
// so upgraded users only see unseen feature steps automatically.
export const ONBOARDING_GUIDE_STEPS: readonly OnboardingGuideStepDef[] = [
  {
    id: 'welcome',
    category: 'core',
    sinceVersion: '1.2.6',
    titleKey: 'onboarding.guide.step.welcome.title',
    descriptionKey: 'onboarding.guide.step.welcome.desc',
    bulletKeys: [
      'onboarding.guide.step.welcome.bullet1',
      'onboarding.guide.step.welcome.bullet2',
      'onboarding.guide.step.welcome.bullet3',
    ],
    visual: 'welcome',
  },
  {
    id: 'top-toolbar-customization',
    category: 'feature',
    sinceVersion: '1.2.6',
    titleKey: 'onboarding.guide.step.top_toolbar.title',
    descriptionKey: 'onboarding.guide.step.top_toolbar.desc',
    bulletKeys: [
      'onboarding.guide.step.top_toolbar.bullet1',
      'onboarding.guide.step.top_toolbar.bullet2',
      'onboarding.guide.step.top_toolbar.bullet3',
    ],
    visual: 'top-toolbar',
    targetSelectors: [
      '[data-gonavi-titlebar-toolbar="true"]',
      '[data-titlebar-primary-actions="true"]',
    ],
    preferredPlacement: 'bottom',
    actions: [
      {
        kind: 'open-layout-settings',
        labelKey: 'onboarding.guide.action.customize_top_toolbar',
      },
    ],
  },
  {
    id: 'query-toolbar-customization',
    category: 'feature',
    sinceVersion: '1.2.6',
    titleKey: 'onboarding.guide.step.query_toolbar.title',
    descriptionKey: 'onboarding.guide.step.query_toolbar.desc',
    bulletKeys: [
      'onboarding.guide.step.query_toolbar.bullet1',
      'onboarding.guide.step.query_toolbar.bullet2',
      'onboarding.guide.step.query_toolbar.bullet3',
    ],
    visual: 'query-toolbar',
    targetSelectors: ['.gn-v2-query-toolbar'],
    preferredPlacement: 'bottom',
    actions: [
      {
        kind: 'open-editor-settings',
        labelKey: 'onboarding.guide.action.customize_query_toolbar',
      },
      {
        kind: 'create-query-tab',
        labelKey: 'onboarding.guide.action.new_query',
      },
    ],
  },
  {
    id: 'connection-profiles',
    category: 'feature',
    sinceVersion: '1.2.6',
    titleKey: 'onboarding.guide.step.connection_profiles.title',
    descriptionKey: 'onboarding.guide.step.connection_profiles.desc',
    bulletKeys: [
      'onboarding.guide.step.connection_profiles.bullet1',
      'onboarding.guide.step.connection_profiles.bullet2',
      'onboarding.guide.step.connection_profiles.bullet3',
    ],
    visual: 'connection-profiles',
    targetSelectors: [
      '[data-sidebar-node-type="connection"]',
      '.gn-v2-sidebar',
    ],
    preferredPlacement: 'right',
    actions: [
      {
        kind: 'open-connection-groups',
        labelKey: 'onboarding.guide.action.manage_groups',
      },
    ],
  },
  {
    id: 'sidebar-search-filter',
    category: 'core',
    sinceVersion: '1.2.6',
    titleKey: 'onboarding.guide.step.sidebar_search.title',
    descriptionKey: 'onboarding.guide.step.sidebar_search.desc',
    bulletKeys: [
      'onboarding.guide.step.sidebar_search.bullet1',
      'onboarding.guide.step.sidebar_search.bullet2',
      'onboarding.guide.step.sidebar_search.bullet3',
    ],
    visual: 'sidebar-search',
    targetSelectors: [
      '[data-sidebar-command-search-action="true"]',
      '.gn-v2-sidebar',
    ],
    preferredPlacement: 'right',
  },
  {
    id: 'ai-assistant',
    category: 'core',
    sinceVersion: '1.2.6',
    titleKey: 'onboarding.guide.step.ai_assistant.title',
    descriptionKey: 'onboarding.guide.step.ai_assistant.desc',
    bulletKeys: [
      'onboarding.guide.step.ai_assistant.bullet1',
      'onboarding.guide.step.ai_assistant.bullet2',
      'onboarding.guide.step.ai_assistant.bullet3',
    ],
    visual: 'ai-assistant',
    targetSelectors: [
      '[data-gonavi-ai-toolbar-action="true"]',
      '[data-titlebar-quick-action="ai"]',
    ],
    preferredPlacement: 'bottom',
    actions: [
      {
        kind: 'open-ai-panel',
        labelKey: 'onboarding.guide.action.open_ai',
      },
    ],
  },
  {
    id: 'data-workflows',
    category: 'core',
    sinceVersion: '1.2.6',
    titleKey: 'onboarding.guide.step.data_workflows.title',
    descriptionKey: 'onboarding.guide.step.data_workflows.desc',
    bulletKeys: [
      'onboarding.guide.step.data_workflows.bullet1',
      'onboarding.guide.step.data_workflows.bullet2',
      'onboarding.guide.step.data_workflows.bullet3',
    ],
    visual: 'data-workflows',
    targetSelectors: [
      '[data-titlebar-quick-menu="data-workflow"]',
      '[data-titlebar-quick-menu="sql-tools"]',
      '[data-titlebar-quick-actions="true"]',
    ],
    preferredPlacement: 'bottom',
  },
  {
    id: 'plugins-and-appearance',
    category: 'core',
    sinceVersion: '1.2.6',
    titleKey: 'onboarding.guide.step.plugins_appearance.title',
    descriptionKey: 'onboarding.guide.step.plugins_appearance.desc',
    bulletKeys: [
      'onboarding.guide.step.plugins_appearance.bullet1',
      'onboarding.guide.step.plugins_appearance.bullet2',
      'onboarding.guide.step.plugins_appearance.bullet3',
    ],
    visual: 'plugins-appearance',
    targetSelectors: [
      '[data-gonavi-preferences-pill="true"]',
      '[data-titlebar-system-actions="true"]',
    ],
    preferredPlacement: 'bottom',
    actions: [
      {
        kind: 'open-layout-settings',
        labelKey: 'onboarding.guide.action.open_layout_settings',
      },
    ],
  },
  {
    id: 'shortcuts-and-replay',
    category: 'core',
    sinceVersion: '1.2.6',
    titleKey: 'onboarding.guide.step.shortcuts_replay.title',
    descriptionKey: 'onboarding.guide.step.shortcuts_replay.desc',
    bulletKeys: [
      'onboarding.guide.step.shortcuts_replay.bullet1',
      'onboarding.guide.step.shortcuts_replay.bullet2',
      'onboarding.guide.step.shortcuts_replay.bullet3',
    ],
    visual: 'shortcuts-replay',
    actions: [
      {
        kind: 'open-shortcut-settings',
        labelKey: 'onboarding.guide.action.open_shortcuts',
      },
    ],
  },
];
