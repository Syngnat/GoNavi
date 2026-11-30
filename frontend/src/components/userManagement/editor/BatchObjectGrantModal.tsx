import { Alert, Button, Modal, Segmented, Tag } from 'antd';
import { useI18n } from '../../../i18n/provider';
import { userManagementScopeLabel } from '../userManagementFieldLabels';
import type { UMGrant, UMServerProfile } from '../userManagementTypes';
import BatchObjectGrantPrivileges from './BatchObjectGrantPrivileges';
import BatchObjectGrantSearch from './BatchObjectGrantSearch';
import type { BatchGrantScope } from './batchObjectGrants';
import type { ObjectTreeLayout } from './objectPrivilegeTree';
import { useBatchObjectGrantState } from './useBatchObjectGrantState';

interface BatchObjectGrantModalProps {
  open: boolean;
  profile: UMServerProfile;
  layout: ObjectTreeLayout;
  database: string;
  databases: string[];
  draftGrants: UMGrant[];
  writable: boolean;
  loadTables: (database: string) => Promise<string[]>;
  onApply: (grants: UMGrant[]) => void;
  onClose: () => void;
}

/** 模糊搜索数据库/表并批量写入对象权限草稿；不会直接执行数据库语句。 */
export default function BatchObjectGrantModal(props: BatchObjectGrantModalProps) {
  const { open, profile, layout, database, databases, draftGrants, writable, loadTables, onApply, onClose } = props;
  const { t } = useI18n();
  const state = useBatchObjectGrantState({
    open, profile, layout, database, databases, draftGrants, writable, loadTables, onApply,
  });
  const selectedPreview = state.selected.slice(0, 12);

  const apply = () => {
    if (!state.canApply) return;
    state.apply();
    onClose();
  };

  return (
    <Modal
      open={open}
      width={920}
      title={t('user_management.batch_grant.title')}
      maskClosable={false}
      destroyOnHidden
      onCancel={onClose}
      footer={(
        <div className="gn-user-mgmt-batch-footer">
          <div className="gn-user-mgmt-batch-footer-summary">
            <span>{t('user_management.batch_grant.selected', { count: state.selected.length })}</span>
            <span>{t('user_management.batch_grant.update_count', { count: state.changeCount })}</span>
            {state.selected.length > 0 && (
              <Button type="link" size="small" onClick={state.clearSelected}>
                {t('user_management.batch_grant.clear_selection')}
              </Button>
            )}
          </div>
          <div className="gn-user-mgmt-batch-footer-actions">
            <Button onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="primary" disabled={!state.canApply} onClick={apply}>
              {t('user_management.batch_grant.add')}
            </Button>
          </div>
        </div>
      )}
    >
      <div className="gn-user-mgmt-batch-grant">
        <Alert type="info" showIcon message={t('user_management.batch_grant.description')} />
        {state.availableScopes.length > 1 && (
          <Segmented
            block
            value={state.scope}
            options={state.availableScopes.map((scope) => ({
              value: scope,
              label: userManagementScopeLabel(scope, t),
            }))}
            onChange={(value) => state.changeScope(value as BatchGrantScope)}
          />
        )}
        {state.merge.denied > 0 && (
          <Alert
            type="warning"
            showIcon
            message={t('user_management.batch_grant.suppressed_deny', { count: state.merge.denied })}
          />
        )}
        <div className="gn-user-mgmt-batch-body">
          <BatchObjectGrantSearch
            layout={layout}
            scope={state.scope}
            query={state.query}
            onQueryChange={state.setQuery}
            container={state.selectedContainer}
            containerOptions={state.containerOptions}
            onContainerChange={state.setSelectedContainer}
            loading={state.tableLoading}
            error={state.tableError}
            onRetry={state.reloadTables}
            candidates={state.searchResult.items}
            matched={state.searchResult.matched}
            truncated={state.searchResult.truncated}
            selectedKeys={state.selectedKeys}
            selectedCount={state.selected.length}
            targetLimit={state.targetLimit}
            limitHit={state.limitHit}
            allVisibleSelected={state.allVisibleSelected}
            onToggle={state.toggleCandidate}
            onToggleAll={state.toggleAllVisible}
          />
          <BatchObjectGrantPrivileges
            scope={state.scope}
            privileges={state.privileges}
            selected={state.selectedPrivileges}
            writable={writable}
            supportsGrantOption={state.supportsGrantOption}
            withGrantOption={state.withGrantOption}
            onChange={state.setSelectedPrivileges}
            onGrantOptionChange={state.setWithGrantOption}
          />
        </div>
        {selectedPreview.length > 0 && (
          <div className="gn-user-mgmt-batch-selected">
            <span className="gn-user-mgmt-section-title">
              {t('user_management.batch_grant.selected', { count: state.selected.length })}
            </span>
            <div className="gn-user-mgmt-batch-selected-tags">
              {selectedPreview.map((candidate) => (
                <Tag key={candidate.key} closable onClose={() => state.toggleCandidate(candidate)}>
                  {candidate.label}
                </Tag>
              ))}
              {state.selected.length > selectedPreview.length && (
                <Tag>{t('user_management.batch_grant.more', { count: state.selected.length - selectedPreview.length })}</Tag>
              )}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
