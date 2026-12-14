import { useState } from 'react';
import { Button, Input, Popover, Segmented } from 'antd';
import { useI18n } from '../../../i18n/provider';
import { GnPlusIcon, GnSearchIcon } from '../../icons/gnIcons';
import type { UMGrant, UMServerProfile } from '../userManagementTypes';
import BatchObjectGrantEntry from './BatchObjectGrantEntry';
import ManualObjectTarget from './ManualObjectTarget';
import type { ObjectTreeLayout } from './objectPrivilegeTree';
import type { ObjectPrivilegeFilterMode } from './objectPrivilegeUnifiedTree';

interface ObjectTargetToolbarProps {
  profile: UMServerProfile;
  layout: ObjectTreeLayout;
  database: string;
  databases: string[];
  draftGrants: UMGrant[];
  grantedCount: number;
  writable: boolean;
  searchKeyword: string;
  onSearchChange: (keyword: string) => void;
  filterMode: ObjectPrivilegeFilterMode;
  onFilterModeChange: (mode: ObjectPrivilegeFilterMode) => void;
  loadTables: (database: string) => Promise<string[]>;
  onGrantsChange: (grants: UMGrant[]) => void;
  onLocate: (target: UMGrant) => void;
}

// 对象权限左侧栏吸顶工具条：搜索、全部/仅看已授权切换、批量授权与按需弹出的手动指定入口。
export default function ObjectTargetToolbar({
  profile,
  layout,
  database,
  databases,
  draftGrants,
  grantedCount,
  writable,
  searchKeyword,
  onSearchChange,
  filterMode,
  onFilterModeChange,
  loadTables,
  onGrantsChange,
  onLocate,
}: ObjectTargetToolbarProps) {
  const { t } = useI18n();
  const [manualOpen, setManualOpen] = useState(false);

  return (
    <div className="gn-user-mgmt-object-sticky-bar">
      <div className="gn-user-mgmt-object-sticky-surface">
        <Input
          allowClear
          prefix={<GnSearchIcon />}
          value={searchKeyword}
          placeholder={t('user_management.privileges.search_objects')}
          aria-label={t('user_management.privileges.search_objects')}
          onChange={(event) => onSearchChange(event.target.value)}
        />
        <Segmented
          size="small"
          block
          value={filterMode}
          onChange={(value) => onFilterModeChange(value as ObjectPrivilegeFilterMode)}
          options={[
            { value: 'all', label: t('user_management.privileges.filter_all') },
            { value: 'granted', label: t('user_management.privileges.filter_granted', { count: grantedCount }) },
          ]}
        />
        <div className="gn-user-mgmt-object-toolbar-actions">
          <BatchObjectGrantEntry
            profile={profile}
            layout={layout}
            database={database}
            databases={databases}
            draftGrants={draftGrants}
            writable={writable}
            loadTables={loadTables}
            onGrantsChange={onGrantsChange}
            size="small"
          />
          <Popover
            trigger="click"
            placement="bottomRight"
            open={manualOpen}
            onOpenChange={setManualOpen}
            overlayClassName="gn-user-mgmt-manual-popover"
            content={(
              <ManualObjectTarget
                profile={profile}
                layout={layout}
                database={database}
                databases={databases}
                loadTables={loadTables}
                initialObjectQuery={manualOpen ? searchKeyword : ''}
                onLocate={(target) => {
                  onLocate(target);
                  setManualOpen(false);
                }}
              />
            )}
          >
            <Button
              size="small"
              icon={<GnPlusIcon />}
              aria-expanded={manualOpen}
              className="gn-user-mgmt-manual-trigger"
            >
              {t('user_management.privileges.manual_trigger')}
            </Button>
          </Popover>
        </div>
      </div>
    </div>
  );
}
