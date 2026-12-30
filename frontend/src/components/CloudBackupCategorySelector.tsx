import React from 'react';
import { Button, Checkbox, Space, Tooltip, Typography } from 'antd';
import AiSparkOutlined from './icons/AiSparkOutlined';
import {
  GnDatabaseIcon,
  GnGlobeIcon,
  GnKeyIcon,
  GnRefreshIcon,
  GnSqlDocIcon,
} from './icons/gnIcons';
import { RedisOverflowTooltip } from './redisViewer/RedisInspectorControls';
import { getCloudBackupCategoryRestoreStrategy } from './cloudBackup/cloudBackupRestoreSummary';
import {
  CLOUD_BACKUP_CATEGORY_IDS,
  type CloudBackupCategoryID,
} from './cloudBackup/cloudBackupTypes';
import type { I18nParams } from '../i18n';

export { CLOUD_BACKUP_CATEGORY_IDS, type CloudBackupCategoryID };

export type CloudBackupCategoryOption = {
  id: string;
  itemCount?: number;
  restartRequired?: boolean;
};

type Translate = (key: string, params?: I18nParams) => string;

type Props = {
  categories: CloudBackupCategoryOption[];
  selected: string[];
  title: string;
  t: Translate;
  disabled?: boolean;
  showCounts?: boolean;
  showRestoreBadges?: boolean;
  staggerEntrance?: boolean;
  variant?: 'default' | 'bento';
  hideTitle?: boolean;
  onChange: (selected: string[]) => void;
};

type RestoreBadgeCopy = {
  mergeLabel: string;
  mergeTip: string;
  replaceLabel: string;
  replaceTip: string;
  restartLabel: string;
  restartTip: string;
};

const fallback = (t: Translate, key: string, value: string, params?: I18nParams): string => {
  const translated = t(key, params);
  return translated === key ? value : translated;
};

const CATEGORY_LABELS: Record<string, { key: string; fallback: string; descKey: string; descFallback: string }> = {
  connections: {
    key: 'app.cloud_backup.category.connections',
    fallback: 'Saved connections',
    descKey: 'app.cloud_backup.category.connections_desc',
    descFallback: 'Database hosts & layouts',
  },
  saved_queries: {
    key: 'app.cloud_backup.category.saved_queries',
    fallback: 'Saved queries',
    descKey: 'app.cloud_backup.category.saved_queries_desc',
    descFallback: 'SQL scripts & snippets',
  },
  ai_settings: {
    key: 'app.cloud_backup.category.ai_settings',
    fallback: 'AI settings',
    descKey: 'app.cloud_backup.category.ai_settings_desc',
    descFallback: 'Models & prompt presets',
  },
  proxy_settings: {
    key: 'app.cloud_backup.category.proxy_settings',
    fallback: 'Proxy settings',
    descKey: 'app.cloud_backup.category.proxy_settings_desc',
    descFallback: 'Global proxy & routing',
  },
  daily_secrets: {
    key: 'app.cloud_backup.category.daily_secrets',
    fallback: 'Saved credentials',
    descKey: 'app.cloud_backup.category.daily_secrets_desc',
    descFallback: 'SSH & DB secrets',
  },
  update_settings: {
    key: 'app.cloud_backup.category.update_settings',
    fallback: 'Update settings',
    descKey: 'app.cloud_backup.category.update_settings_desc',
    descFallback: 'Release channel prefs',
  },
};

const renderCategoryIcon = (id: string): React.ReactNode => {
  switch (id) {
    case 'connections':
      return <GnDatabaseIcon />;
    case 'saved_queries':
      return <GnSqlDocIcon />;
    case 'ai_settings':
      return <AiSparkOutlined />;
    case 'proxy_settings':
      return <GnGlobeIcon />;
    case 'daily_secrets':
      return <GnKeyIcon />;
    case 'update_settings':
      return <GnRefreshIcon />;
    default:
      return <GnDatabaseIcon />;
  }
};

export const getCloudBackupCategoryLabel = (t: Translate, id: string): string => {
  const label = CATEGORY_LABELS[id] || { key: id, fallback: id };
  return fallback(t, label.key, label.fallback);
};

export const getCloudBackupCategoryDescription = (t: Translate, id: string): string => {
  const meta = CATEGORY_LABELS[id];
  if (!meta) return '';
  return fallback(t, meta.descKey, meta.descFallback);
};

export const getCloudBackupCategoryCountLabel = (
  t: Translate,
  category: CloudBackupCategoryOption,
): string => category.id === 'connections'
  ? fallback(t, 'app.cloud_backup.connection_count', `${category.itemCount || 0} connections`, { count: category.itemCount || 0 })
  : fallback(t, 'app.cloud_backup.file_count', `${category.itemCount || 0} files`, { count: category.itemCount || 0 });

const resolveRestoreBadgeCopy = (t: Translate): RestoreBadgeCopy => ({
  mergeLabel: fallback(t, 'app.cloud_backup.restore.badge.merge_by_id', 'Merge by ID'),
  mergeTip: fallback(
    t,
    'app.cloud_backup.restore.badge.merge_by_id_tip',
    'Cloud updates matching IDs and adds missing ones while keeping local-only items.',
  ),
  replaceLabel: fallback(t, 'app.cloud_backup.restore.badge.replace_local', 'Replace local'),
  replaceTip: fallback(
    t,
    'app.cloud_backup.restore.badge.replace_local_tip',
    'Replaces the local configuration file with the version stored in this cloud snapshot.',
  ),
  restartLabel: fallback(t, 'app.cloud_backup.preview.restart_required', 'Restart required'),
  restartTip: fallback(
    t,
    'app.cloud_backup.preview.restart_tooltip',
    'Restoring this category writes config files that are loaded on startup. Restart GoNavi after restore to take full effect (connections and queries apply immediately).',
  ),
});

type BentoTileContentProps = {
  category: CloudBackupCategoryOption;
  labelText: string;
  subtitleText: string;
  showCounts: boolean;
  showRestoreBadges: boolean;
  badgeCopy: RestoreBadgeCopy;
};

const BentoCategoryTileContent: React.FC<BentoTileContentProps> = ({
  category,
  labelText,
  subtitleText,
  showCounts,
  showRestoreBadges,
  badgeCopy,
}) => {
  const isMerge = getCloudBackupCategoryRestoreStrategy(category.id) === 'merge';
  return (
    <span className="gn-v2-cb-cat-tile-content">
      <span className="gn-v2-cb-cat-tile-body">
        <span className="gn-v2-cb-cat-tile-icon" aria-hidden="true">
          {renderCategoryIcon(category.id)}
        </span>
        <span className="gn-v2-cb-cat-tile-copy">
          <RedisOverflowTooltip text={labelText}>
            <span className="gn-v2-cb-cat-tile-title">{labelText}</span>
          </RedisOverflowTooltip>
          {subtitleText ? (
            <RedisOverflowTooltip text={subtitleText} monospace={showCounts}>
              <span className={`gn-v2-cb-cat-tile-desc${showCounts ? ' is-mono' : ''}`}>
                {subtitleText}
              </span>
            </RedisOverflowTooltip>
          ) : null}
        </span>
      </span>
      {showRestoreBadges ? (
        <span className="gn-v2-cb-cat-tile-badges">
          <Tooltip title={isMerge ? badgeCopy.mergeTip : badgeCopy.replaceTip} mouseEnterDelay={0.3}>
            <span className={`gn-v2-cb-restore-badge ${isMerge ? 'is-merge' : 'is-replace'}`}>
              {isMerge ? badgeCopy.mergeLabel : badgeCopy.replaceLabel}
            </span>
          </Tooltip>
          {category.restartRequired ? (
            <Tooltip title={badgeCopy.restartTip} mouseEnterDelay={0.3}>
              <span className="gn-v2-cb-restore-badge is-restart">
                <GnRefreshIcon aria-hidden="true" />
                <span>{badgeCopy.restartLabel}</span>
              </span>
            </Tooltip>
          ) : null}
        </span>
      ) : null}
    </span>
  );
};

export default function CloudBackupCategorySelector({
  categories,
  selected,
  title,
  t,
  disabled = false,
  showCounts = false,
  showRestoreBadges = false,
  staggerEntrance = false,
  variant = 'default',
  hideTitle = false,
  onChange,
}: Props) {
  const allCategoryIDs = categories.map((category) => category.id);
  const allSelected = allCategoryIDs.length > 0 && allCategoryIDs.every((category) => selected.includes(category));
  const isBento = variant === 'bento';
  const badgeCopy = resolveRestoreBadgeCopy(t);

  return (
    <div className={isBento ? 'gn-v2-cb-category-selector is-bento' : 'gn-v2-cb-category-selector'}>
      <div className="gn-v2-cb-category-toolbar">
        {!hideTitle ? (
          <span className="gn-v2-cb-category-toolbar-heading">
            <Typography.Text strong>{title}</Typography.Text>
            {isBento ? (
              <span className="gn-v2-cb-category-counter is-mono">
                {selected.length}/{categories.length}
              </span>
            ) : null}
          </span>
        ) : (
          <span className="gn-v2-cb-category-counter is-mono">
            {selected.length}/{categories.length}
          </span>
        )}
        <Space size={4}>
          <Button type="link" size="small" disabled={disabled || allSelected} onClick={() => onChange(allCategoryIDs)}>
            {fallback(t, 'app.cloud_backup.selection.select_all', 'Select all')}
          </Button>
          <Button type="link" size="small" disabled={disabled || selected.length === 0} onClick={() => onChange([])}>
            {fallback(t, 'app.cloud_backup.selection.select_none', 'Select none')}
          </Button>
        </Space>
      </div>
      <Checkbox.Group
        value={selected}
        disabled={disabled}
        onChange={(values) => onChange(values.map(String))}
        className={isBento ? 'gn-v2-cb-category-grid is-bento' : 'gn-v2-cb-category-grid'}
      >
        {categories.map((category, index) => {
          const isChecked = selected.includes(category.id);
          const labelText = getCloudBackupCategoryLabel(t, category.id);
          const countLabel = getCloudBackupCategoryCountLabel(t, category);
          const subtitleText = showCounts ? countLabel : (isBento ? getCloudBackupCategoryDescription(t, category.id) : '');
          const tileClassName = isBento
            ? [
              'gn-v2-cb-cat-tile',
              isChecked ? 'is-selected' : '',
              showRestoreBadges ? 'is-restore-tile' : '',
              staggerEntrance ? 'gn-v2-cb-stagger' : '',
            ].filter(Boolean).join(' ')
            : undefined;
          return (
            <Checkbox
              key={category.id}
              value={category.id}
              className={tileClassName}
              style={isBento && staggerEntrance ? ({ '--gn-stagger-idx': index } as React.CSSProperties) : undefined}
            >
              {isBento ? (
                <BentoCategoryTileContent
                  category={category}
                  labelText={labelText}
                  subtitleText={subtitleText}
                  showCounts={showCounts}
                  showRestoreBadges={showRestoreBadges}
                  badgeCopy={badgeCopy}
                />
              ) : (
                <>
                  <span>{labelText}</span>
                  {showCounts ? <Typography.Text type="secondary"> · {countLabel}</Typography.Text> : null}
                </>
              )}
            </Checkbox>
          );
        })}
      </Checkbox.Group>
    </div>
  );
}
