import React from 'react';
import {
  AppstoreOutlined,
  CheckSquareFilled,
  CloudSyncOutlined,
  CompassOutlined,
  DatabaseOutlined,
  HolderOutlined,
  LockOutlined,
  PlayCircleFilled,
  SearchOutlined,
  SettingOutlined,
  SwapOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import { useOptionalI18n } from '../../i18n/provider';
import { t as defaultTranslate } from '../../i18n';
import type { OnboardingGuideVisualKind } from '../../utils/onboardingGuideCatalog';

export interface OnboardingStepVisualProps {
  visual: OnboardingGuideVisualKind;
}

export const OnboardingStepVisual: React.FC<OnboardingStepVisualProps> = ({ visual }) => {
  const t = useOptionalI18n()?.t ?? defaultTranslate;

  if (visual === 'top-toolbar') {
    return (
      <div className="gn-onboarding-visual" data-visual="top-toolbar" aria-hidden="true">
        <div className="gn-onboarding-visual-bar">
          <span className="gn-onboarding-chip is-checked">
            <CheckSquareFilled />
            <span>{t('connection.new')}</span>
          </span>
          <span className="gn-onboarding-chip is-checked">
            <CheckSquareFilled />
            <span>{t('query.new')}</span>
          </span>
          <span className="gn-onboarding-chip is-drag">
            <HolderOutlined />
            <span>{t('app.titlebar.toolbar.ai')}</span>
          </span>
          <span className="gn-onboarding-chip is-muted">
            <SettingOutlined />
            <span>{t('workbench.toolbar.more')}</span>
          </span>
        </div>
      </div>
    );
  }

  if (visual === 'query-toolbar') {
    return (
      <div className="gn-onboarding-visual" data-visual="query-toolbar" aria-hidden="true">
        <div className="gn-onboarding-visual-bar">
          <span className="gn-onboarding-chip is-primary">
            <PlayCircleFilled />
            <span>{t('query_editor.action.run')}</span>
            <LockOutlined />
          </span>
          <span className="gn-onboarding-chip is-checked">
            <CheckSquareFilled />
            <span>{t('query_editor.action.save')}</span>
          </span>
          <span className="gn-onboarding-chip is-drag">
            <HolderOutlined />
            <span>{t('query_editor.action.format_sql')}</span>
          </span>
          <span className="gn-onboarding-chip">
            <SettingOutlined />
            <span>{t('settings.toolbar_customization.query_item.editor_settings')}</span>
          </span>
        </div>
      </div>
    );
  }

  if (visual === 'connection-profiles') {
    return (
      <div className="gn-onboarding-visual" data-visual="connection-profiles" aria-hidden="true">
        <div className="gn-onboarding-visual-stack">
          <div className="gn-onboarding-conn-row is-active">
            <DatabaseOutlined />
            <strong>Prod-MySQL</strong>
            <span className="gn-onboarding-profile-pill">A_user1</span>
          </div>
          <div className="gn-onboarding-conn-row">
            <SwapOutlined />
            <span>A_user1</span>
            <span>·</span>
            <span>A_user2</span>
            <span>·</span>
            <span>{t('connection.profile.default_name')}</span>
          </div>
        </div>
      </div>
    );
  }

  const badgeIconMap: Record<OnboardingGuideVisualKind, React.ReactNode> = {
    welcome: <CompassOutlined />,
    'top-toolbar': <SettingOutlined />,
    'query-toolbar': <PlayCircleFilled />,
    'connection-profiles': <SwapOutlined />,
    'sidebar-search': <SearchOutlined />,
    'ai-assistant': <ThunderboltOutlined />,
    'data-workflows': <CloudSyncOutlined />,
    'plugins-appearance': <AppstoreOutlined />,
    'shortcuts-replay': <SettingOutlined />,
  };

  const visualLabelMap: Partial<Record<OnboardingGuideVisualKind, string>> = {
    welcome: 'MySQL · PostgreSQL · Oracle · Redis · MongoDB · Doris',
    'sidebar-search': t('sidebar.command_search.label'),
    'ai-assistant': t('app.titlebar.toolbar.ai'),
    'data-workflows': t('app.tools.group.workflow.title'),
    'plugins-appearance': t('app.theme.appearance_settings_title'),
    'shortcuts-replay': t('onboarding.guide.visual.replay_hint'),
  };

  return (
    <div className="gn-onboarding-visual" data-visual={visual} aria-hidden="true">
      <div className="gn-onboarding-visual-banner">
        <span className="gn-onboarding-visual-badge">{badgeIconMap[visual]}</span>
        <span className="gn-onboarding-visual-text">{visualLabelMap[visual]}</span>
      </div>
    </div>
  );
};

export default OnboardingStepVisual;
