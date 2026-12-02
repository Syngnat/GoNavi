import { Button, Checkbox, Space } from 'antd';
import { useI18n } from '../../../i18n/provider';
import UserManagementEmpty from '../UserManagementEmpty';
import { userManagementScopeLabel } from '../userManagementFieldLabels';
import { GnShieldIcon } from '../userManagementIcons';
import type { UMPrivilegeDescriptor } from '../userManagementTypes';
import type { BatchGrantScope } from './batchObjectGrants';

interface BatchObjectGrantPrivilegesProps {
  scope: BatchGrantScope;
  privileges: UMPrivilegeDescriptor[];
  selected: string[];
  writable: boolean;
  supportsGrantOption: boolean;
  withGrantOption: boolean;
  onChange: (privileges: string[]) => void;
  onGrantOptionChange: (enabled: boolean) => void;
}

/** 批量授权的权限集合；按当前对象层级过滤服务端下发的权限目录。 */
export default function BatchObjectGrantPrivileges({
  scope,
  privileges,
  selected,
  writable,
  supportsGrantOption,
  withGrantOption,
  onChange,
  onGrantOptionChange,
}: BatchObjectGrantPrivilegesProps) {
  const { t } = useI18n();
  const allSelected = privileges.length > 0 && selected.length === privileges.length;

  return (
    <div className="gn-user-mgmt-batch-privileges">
      <div className="gn-user-mgmt-section-title">
        {t('user_management.batch_grant.privileges')}
        <span className="gn-user-mgmt-batch-scope">{userManagementScopeLabel(scope, t)}</span>
      </div>
      {privileges.length === 0 ? (
        <UserManagementEmpty compact icon={<GnShieldIcon />} text={t('user_management.privileges.none')} />
      ) : (
        <>
          <Space className="gn-user-mgmt-batch-privilege-actions">
            <Button
              size="small"
              disabled={!writable || allSelected}
              onClick={() => onChange(privileges.map((item) => item.name))}
            >
              {t('user_management.privileges.select_all')}
            </Button>
            <Button size="small" disabled={!writable || selected.length === 0} onClick={() => onChange([])}>
              {t('user_management.privileges.clear_all')}
            </Button>
          </Space>
          <Checkbox.Group
            className="gn-user-mgmt-batch-privilege-list"
            value={selected}
            disabled={!writable}
            onChange={(values) => onChange(values.map(String))}
          >
            {privileges.map((item) => (
              <Checkbox key={item.name} value={item.name}>
                <span className="gn-user-mgmt-privilege-name">{item.name}</span>
              </Checkbox>
            ))}
          </Checkbox.Group>
        </>
      )}
      {supportsGrantOption && (
        <Checkbox
          checked={withGrantOption}
          disabled={!writable || selected.length === 0}
          onChange={(event) => onGrantOptionChange(event.target.checked)}
        >
          {t('user_management.privileges.column.grant_option')}
        </Checkbox>
      )}
    </div>
  );
}
