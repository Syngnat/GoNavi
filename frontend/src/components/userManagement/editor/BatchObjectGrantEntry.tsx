import { useState } from 'react';
import { Button } from 'antd';
import { useI18n } from '../../../i18n/provider';
import { GnShieldIcon } from '../userManagementIcons';
import type { UMGrant, UMServerProfile } from '../userManagementTypes';
import BatchObjectGrantModal from './BatchObjectGrantModal';
import { batchGrantAvailableScopes } from './batchObjectGrants';
import type { ObjectTreeLayout } from './objectPrivilegeTree';

interface BatchObjectGrantEntryProps {
  profile: UMServerProfile;
  layout: ObjectTreeLayout;
  database: string;
  databases: string[];
  draftGrants: UMGrant[];
  writable: boolean;
  loadTables: (database: string) => Promise<string[]>;
  onGrantsChange: (grants: UMGrant[]) => void;
  size?: 'small' | 'middle';
}

// 对象权限页的批量授权入口，弹窗状态留在入口组件内。
export default function BatchObjectGrantEntry(props: BatchObjectGrantEntryProps) {
  const { profile, layout, database, databases, draftGrants, writable, loadTables, onGrantsChange, size = 'middle' } = props;
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const supported = batchGrantAvailableScopes(profile, layout).length > 0;

  return (
    <>
      <Button
        size={size}
        block={size !== 'small'}
        icon={<GnShieldIcon />}
        disabled={!writable || !supported}
        onClick={() => setOpen(true)}
      >
        {t('user_management.batch_grant.button')}
      </Button>
      <BatchObjectGrantModal
        open={open}
        profile={profile}
        layout={layout}
        database={database}
        databases={databases}
        draftGrants={draftGrants}
        writable={writable}
        loadTables={loadTables}
        onApply={onGrantsChange}
        onClose={() => setOpen(false)}
      />
    </>
  );
}
