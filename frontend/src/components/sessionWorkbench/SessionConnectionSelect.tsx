import { useI18n } from '../../i18n/provider';
import type { SavedConnection } from '../../types';
import { WorkbenchConnectionTreeSelect } from '../common/WorkbenchConnectionTreeSelect';
import { useSessionConnectionPickerBlur } from './useSessionConnectionPickerBlur';

export interface SessionConnectionSelectProps {
  connections: SavedConnection[];
  value: string;
  onChange: (connectionId: string) => void;
}

// 复用统一工作台连接树形选择器，保留会话工作台选完后释放搜索焦点的交互。
export default function SessionConnectionSelect({
  connections,
  value,
  onChange,
}: SessionConnectionSelectProps) {
  const { t } = useI18n();
  const { cancelPendingBlur, scheduleBlurAfterClose } = useSessionConnectionPickerBlur();

  return (
    <WorkbenchConnectionTreeSelect
      className="gn-session-workbench-connection-select"
      popupClassName="gn-session-workbench-connection-popup"
      connections={connections}
      value={value}
      onChange={onChange}
      ariaLabel={t('session_workbench.connection.label')}
      placeholder={t('session_workbench.connection.placeholder')}
      emptyText={t('session_workbench.connection.empty')}
      onCommit={() => scheduleBlurAfterClose()}
      onOpenChange={(open) => {
        if (open) {
          cancelPendingBlur();
          return;
        }
        scheduleBlurAfterClose();
      }}
    />
  );
}
