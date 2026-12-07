import { Tag } from 'antd';
import { useI18n } from '../../../i18n/provider';
import { userManagementScopeLabel } from '../userManagementFieldLabels';
import type { UMGrant } from '../userManagementTypes';
import { describeTarget, targetKey } from './objectPrivilegeTree';

interface GrantedObjectTargetsProps {
  granted: UMGrant[];
  selectedKey: string;
  onSelect: (key: string) => void;
}

/** 对象权限页左侧的已授权对象快捷入口。 */
export default function GrantedObjectTargets({ granted, selectedKey, onSelect }: GrantedObjectTargetsProps) {
  const { t } = useI18n();
  if (granted.length === 0) return null;

  return (
    <div className="gn-user-mgmt-granted-targets">
      <div className="gn-user-mgmt-section-title">{t('user_management.privileges.granted_objects')}</div>
      {granted.map((target) => {
        const key = targetKey(target);
        const label = describeTarget(target);
        return (
          <button
            key={key}
            type="button"
            className={`gn-user-mgmt-target-chip${key === selectedKey ? ' is-selected' : ''}`}
            title={label}
            onClick={() => onSelect(key)}
          >
            <Tag>{userManagementScopeLabel(target.scope, t)}</Tag>
            <span className="gn-user-mgmt-target-chip-name">{label}</span>
          </button>
        );
      })}
    </div>
  );
}
