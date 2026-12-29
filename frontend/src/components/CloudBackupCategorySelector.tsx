import React from 'react';
import { Button, Checkbox, Space, Typography } from 'antd';
import AiSparkOutlined from './icons/AiSparkOutlined';
import {
  GnDatabaseIcon,
  GnGlobeIcon,
  GnKeyIcon,
  GnRefreshIcon,
  GnSqlDocIcon,
} from './icons/gnIcons';
import type { I18nParams } from '../i18n';

export const CLOUD_BACKUP_CATEGORY_IDS = [
  'connections',
  'saved_queries',
  'ai_settings',
  'proxy_settings',
  'daily_secrets',
  'update_settings',
] as const;

export type CloudBackupCategoryID = typeof CLOUD_BACKUP_CATEGORY_IDS[number];

export type CloudBackupCategoryOption = {
  id: string;
  itemCount?: number;
};

type Translate = (key: string, params?: I18nParams) => string;

type Props = {
  categories: CloudBackupCategoryOption[];
  selected: string[];
  title: string;
  t: Translate;
  disabled?: boolean;
  showCounts?: boolean;
  variant?: 'default' | 'bento';
  hideTitle?: boolean;
  onChange: (selected: string[]) => void;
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

export default function CloudBackupCategorySelector({
  categories,
  selected,
  title,
  t,
  disabled = false,
  showCounts = false,
  variant = 'default',
  hideTitle = false,
  onChange,
}: Props) {
  const allCategoryIDs = categories.map((category) => category.id);
  const allSelected = allCategoryIDs.length > 0 && allCategoryIDs.every((category) => selected.includes(category));
  const isBento = variant === 'bento';

  return (
    <div className={isBento ? 'gn-v2-cb-category-selector is-bento' : 'gn-v2-cb-category-selector'}>
      <div className="gn-v2-cb-category-toolbar">
        {!hideTitle ? <Typography.Text strong>{title}</Typography.Text> : (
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
        {categories.map((category) => {
          const isChecked = selected.includes(category.id);
          const countLabel = getCloudBackupCategoryCountLabel(t, category);
          const description = isBento ? getCloudBackupCategoryDescription(t, category.id) : '';
          return (
            <Checkbox
              key={category.id}
              value={category.id}
              className={isBento ? `gn-v2-cb-cat-tile${isChecked ? ' is-selected' : ''}` : undefined}
            >
              {isBento ? (
                <span className="gn-v2-cb-cat-tile-body">
                  <span className="gn-v2-cb-cat-tile-icon" aria-hidden="true">
                    {renderCategoryIcon(category.id)}
                  </span>
                  <span className="gn-v2-cb-cat-tile-copy">
                    <span className="gn-v2-cb-cat-tile-title">
                      {getCloudBackupCategoryLabel(t, category.id)}
                    </span>
                    {description ? (
                      <span className="gn-v2-cb-cat-tile-desc">{description}</span>
                    ) : null}
                  </span>
                </span>
              ) : (
                <>
                  <span>{getCloudBackupCategoryLabel(t, category.id)}</span>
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
