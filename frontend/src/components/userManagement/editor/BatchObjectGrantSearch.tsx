import { Alert, Button, Checkbox, Input, Select, Spin, Tag } from 'antd';
import { useI18n } from '../../../i18n/provider';
import { GnDatabaseIcon, GnSearchIcon, GnTableIcon } from '../../icons/gnIcons';
import { userManagementScopeLabel } from '../userManagementFieldLabels';
import { GnSchemaIcon } from '../userManagementIcons';
import UserManagementEmpty from '../UserManagementEmpty';
import type { BatchGrantCandidate, BatchGrantScope } from './batchObjectGrants';
import type { ObjectTreeLayout } from './objectPrivilegeTree';

interface BatchObjectGrantSearchProps {
  layout: ObjectTreeLayout;
  scope: BatchGrantScope;
  query: string;
  onQueryChange: (query: string) => void;
  container: string;
  containerOptions: string[];
  onContainerChange: (container: string) => void;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  candidates: BatchGrantCandidate[];
  matched: number;
  truncated: boolean;
  selectedKeys: Set<string>;
  selectedCount: number;
  targetLimit: number;
  limitHit: boolean;
  allVisibleSelected: boolean;
  onToggle: (candidate: BatchGrantCandidate) => void;
  onToggleAll: () => void;
}

const targetIcon = (scope: string) => {
  if (scope === 'database') return <GnDatabaseIcon />;
  if (scope === 'schema') return <GnSchemaIcon />;
  return <GnTableIcon />;
};

/** 批量授权的对象模糊搜索与多选列表。 */
export default function BatchObjectGrantSearch({
  layout,
  scope,
  query,
  onQueryChange,
  container,
  containerOptions,
  onContainerChange,
  loading,
  error,
  onRetry,
  candidates,
  matched,
  truncated,
  selectedKeys,
  selectedCount,
  targetLimit,
  limitHit,
  allVisibleSelected,
  onToggle,
  onToggleAll,
}: BatchObjectGrantSearchProps) {
  const { t } = useI18n();
  const containerScope = layout === 'schema' ? 'schema' : 'database';
  const containerLabel = userManagementScopeLabel(containerScope, t);
  const noContainer = scope === 'table' && !container;

  return (
    <div className="gn-user-mgmt-batch-search">
      <div className="gn-user-mgmt-batch-search-controls">
        <Input
          allowClear
          prefix={<GnSearchIcon />}
          value={query}
          placeholder={scope === 'database'
            ? t('user_management.batch_grant.search_database')
            : t('user_management.batch_grant.search_table')}
          onChange={(event) => onQueryChange(event.target.value)}
        />
        {scope === 'table' && (
          <Select
            showSearch
            optionFilterProp="label"
            value={container || undefined}
            placeholder={containerLabel}
            aria-label={containerLabel}
            disabled={containerOptions.length <= 1}
            options={containerOptions.map((name) => ({ value: name, label: name }))}
            onChange={onContainerChange}
          />
        )}
      </div>
      <div className="gn-user-mgmt-batch-search-meta">
        <span>{t('user_management.batch_grant.matched', { count: matched })}</span>
        <Button size="small" disabled={!candidates.length} onClick={onToggleAll}>
          {allVisibleSelected
            ? t('user_management.batch_grant.deselect_results')
            : t('user_management.batch_grant.select_results')}
        </Button>
      </div>
      {truncated && (
        <Alert
          type="warning"
          showIcon
          message={t('user_management.batch_grant.result_truncated', { count: candidates.length })}
        />
      )}
      {limitHit && (
        <Alert
          type="warning"
          showIcon
          message={t('user_management.batch_grant.target_limit', { count: targetLimit })}
        />
      )}
      {error ? (
        <Alert
          type="error"
          showIcon
          message={t('user_management.batch_grant.load_tables_failed')}
          action={<Button size="small" onClick={onRetry}>{t('user_management.action.retry')}</Button>}
        />
      ) : loading ? (
        <div className="gn-user-mgmt-batch-loading"><Spin /></div>
      ) : noContainer ? (
        <UserManagementEmpty compact icon={<GnTableIcon />} text={t('user_management.batch_grant.no_container')} />
      ) : candidates.length === 0 ? (
        <UserManagementEmpty compact icon={<GnSearchIcon />} text={t('user_management.batch_grant.no_candidates')} />
      ) : (
        <div
          className="gn-user-mgmt-batch-candidates"
          role="group"
          aria-label={scope === 'database'
            ? t('user_management.batch_grant.search_database')
            : t('user_management.batch_grant.search_table')}
        >
          {candidates.map((candidate) => {
            const checked = selectedKeys.has(candidate.key);
            return (
              <label key={candidate.key} className={`gn-user-mgmt-batch-candidate${checked ? ' is-selected' : ''}`}>
                <Checkbox
                  checked={checked}
                  disabled={!checked && selectedCount >= targetLimit}
                  onChange={() => onToggle(candidate)}
                />
                <span className="gn-user-mgmt-batch-candidate-icon">{targetIcon(candidate.target.scope)}</span>
                <span className="gn-user-mgmt-batch-candidate-name">{candidate.label}</span>
                <Tag>{userManagementScopeLabel(candidate.target.scope, t)}</Tag>
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
}
