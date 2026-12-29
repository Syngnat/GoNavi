import React, { useId } from 'react';
import { Select } from 'antd';
import {
  GnAllObjectsIcon,
  GnClockIcon,
} from '../icons/gnIcons';
import CloudBackupCategorySelector, {
  CLOUD_BACKUP_CATEGORY_IDS,
} from '../CloudBackupCategorySelector';
import {
  fallbackText,
  type CloudBackupConfig,
  type CloudBackupTranslate,
} from './cloudBackupTypes';

interface CloudBackupScopeCardProps {
  config: CloudBackupConfig;
  unavailable: boolean;
  t: CloudBackupTranslate;
  onChangeCategories: (categories: string[]) => void;
  onChangeSchedule: (schedule: string) => void;
}

export const CloudBackupScopeCard: React.FC<CloudBackupScopeCardProps> = ({
  config,
  unavailable,
  t,
  onChangeCategories,
  onChangeSchedule,
}) => {
  const idPrefix = useId();
  const scheduleOptions = [
    { value: 'manual', label: fallbackText(t, 'app.cloud_backup.schedule.manual', 'Manual only') },
    { value: 'immediate', label: fallbackText(t, 'app.cloud_backup.schedule.immediate', 'After changes') },
    { value: '10m', label: fallbackText(t, 'app.cloud_backup.schedule.10m', 'Every 10 minutes') },
    { value: '30m', label: fallbackText(t, 'app.cloud_backup.schedule.30m', 'Every 30 minutes') },
    { value: '1h', label: fallbackText(t, 'app.cloud_backup.schedule.1h', 'Every hour') },
    { value: 'on_exit', label: fallbackText(t, 'app.cloud_backup.schedule.on_exit', 'Before exit') },
  ];

  return (
    <section
      className="gn-v2-cb-card gn-v2-cb-scope-card gn-v2-cb-stagger"
      style={{ '--gn-stagger-idx': 3 } as React.CSSProperties}
      aria-labelledby={`${idPrefix}-title`}
    >
      <header className="gn-v2-cb-card-header">
        <div className="gn-v2-cb-card-heading">
          <span className="gn-v2-cb-card-icon" aria-hidden="true">
            <GnAllObjectsIcon />
          </span>
          <h3 id={`${idPrefix}-title`} className="gn-v2-cb-card-title">
            {fallbackText(t, 'app.cloud_backup.backup_scope', 'Backup content')}
          </h3>
        </div>

        <label className="gn-v2-cb-schedule-control">
          <span className="gn-v2-cb-schedule-label">
            <GnClockIcon aria-hidden="true" />
            <span>{fallbackText(t, 'app.cloud_backup.schedule', 'Automatic sync')}</span>
          </span>
          <Select
            size="small"
            className="gn-v2-cb-schedule-select"
            value={config.schedule}
            disabled={unavailable}
            options={scheduleOptions}
            onChange={onChangeSchedule}
          />
        </label>
      </header>

      <div className="gn-v2-cb-scope-body">
        <CloudBackupCategorySelector
          categories={CLOUD_BACKUP_CATEGORY_IDS.map((id) => ({ id }))}
          selected={config.backupCategories}
          title={fallbackText(t, 'app.cloud_backup.backup_scope', 'Backup content')}
          t={t}
          disabled={unavailable}
          variant="bento"
          hideTitle
          onChange={onChangeCategories}
        />
      </div>
    </section>
  );
};
