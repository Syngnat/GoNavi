import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Spin, Tag, Tree } from 'antd';
import type { DataNode } from 'antd/es/tree';
import { useI18n } from '../../../i18n/provider';
import { GnColumnsIcon, GnDatabaseIcon, GnFunctionIcon, GnSearchIcon, GnSequenceIcon, GnTableIcon, GnViewIcon } from '../../icons/gnIcons';
import { userManagementScopeLabel } from '../userManagementFieldLabels';
import { GnChevronIcon, GnSchemaIcon } from '../userManagementIcons';
import UserManagementEmpty from '../UserManagementEmpty';
import type { PrincipalDraft } from '../userManagementDraft';
import type { UMGrant, UMServerProfile } from '../userManagementTypes';
import {
  catalogObjectsFor,
  catalogObjectTarget,
  describeTarget,
  grantedTargets,
  resolveObjectTreeLayout,
  splitQualifiedTable,
  tableTarget,
  targetFromKey,
  targetKey,
  type CatalogObject,
} from './objectPrivilegeTree';
import {
  ancestorKeysForTarget,
  buildUnifiedObjectTree,
  filterUnifiedObjectTree,
  type CatalogTreeLeaf,
  type ObjectPrivilegeFilterMode,
  type UnifiedObjectNode,
} from './objectPrivilegeUnifiedTree';
import ObjectTargetToolbar from './ObjectTargetToolbar';
import PrivilegeMatrix from './PrivilegeMatrix';
import './ObjectPrivilegesTab.css';

interface ObjectPrivilegesTabProps {
  profile: UMServerProfile;
  draft: PrincipalDraft;
  inherited: UMGrant[];
  writable: boolean;
  database: string;
  databases: string[];
  loadTables: (database: string) => Promise<string[]>;
  loadColumns: (database: string, table: string) => Promise<string[]>;
  loadObjects: (database: string) => Promise<CatalogObject[]>;
  onGrantsChange: (grants: UMGrant[]) => void;
}

const nodeIcon = (scope: string, kind?: 'view' | 'sequence' | 'routine') => {
  if (kind === 'view') return <GnViewIcon />;
  switch (scope) {
    case 'database': return <GnDatabaseIcon />;
    case 'schema': return <GnSchemaIcon />;
    case 'column': return <GnColumnsIcon />;
    case 'sequence': return <GnSequenceIcon />;
    case 'routine': return <GnFunctionIcon />;
    default: return <GnTableIcon />;
  }
};

// 对象级权限：左侧统一对象树（合并已授权与未授权对象，顶部吸顶搜索与快捷操作），右侧权限矩阵。
export default function ObjectPrivilegesTab(props: ObjectPrivilegesTabProps) {
  const { profile, draft, inherited, writable, database, databases, loadTables, loadColumns, loadObjects, onGrantsChange } = props;
  const { t } = useI18n();
  const layout = resolveObjectTreeLayout(String(profile.family));
  const columnsEnabled = profile.objectScopes.includes('column');
  const [selectedKey, setSelectedKey] = useState('');
  const [searchKeyword, setSearchKeyword] = useState('');
  const [filterMode, setFilterMode] = useState<ObjectPrivilegeFilterMode>('all');
  const [expandedKeys, setExpandedKeys] = useState<string[]>([]);
  const [manualCollapsedKeys, setManualCollapsedKeys] = useState<Set<string>>(() => new Set());
  const [locatedTargets, setLocatedTargets] = useState<UMGrant[]>([]);
  const [loadedChildrenByKey, setLoadedChildrenByKey] = useState<Record<string, CatalogTreeLeaf[]>>({});
  const [loadedKeys, setLoadedKeys] = useState<Set<string>>(() => new Set());
  const [loadingKeys, setLoadingKeys] = useState<Set<string>>(() => new Set());
  const loadingRef = useRef<Set<string>>(new Set());
  const principalIdentity = `${draft.mode}:${draft.kind}:${draft.name}:${draft.host}:${draft.database}`;

  useEffect(() => {
    setLoadedChildrenByKey({});
    setLoadedKeys(new Set());
    setLoadingKeys(new Set());
    loadingRef.current.clear();
    setExpandedKeys([]);
    setManualCollapsedKeys(new Set());
  }, [database, layout]);

  useEffect(() => {
    setLocatedTargets([]);
  }, [principalIdentity]);

  useEffect(() => {
    setManualCollapsedKeys(new Set());
  }, [filterMode, searchKeyword]);

  const fetchChildren = useCallback(async (target: UMGrant): Promise<CatalogTreeLeaf[]> => {
    if (target.scope === 'database' || target.scope === 'schema') {
      // 模式节点的容器：Oracle 系是模式属主本身，PG / SQL Server 是它所在的库
      const container = layout === 'schema' ? String(target.schema) : String(target.database);
      const [tables, objects] = await Promise.all([loadTables(container), loadObjects(container)]);
      const known = new Set(tables);
      const extras = objects.filter((item) => item.kind !== 'view' || !known.has(item.schema ? `${item.schema}.${item.name}` : item.name));
      if (layout === 'database-schema' && target.scope === 'database') {
        const schemas = Array.from(new Set([...tables.map((name) => splitQualifiedTable(name).schema), ...extras.map((item) => item.schema)].filter(Boolean)));
        return [
          ...schemas.map((schema) => ({ target: { privilege: '', scope: 'schema', database: container, schema }, label: schema })),
          ...tables.filter((name) => !splitQualifiedTable(name).schema).map((name) => ({ target: tableTarget(layout, container, name), label: name })),
          ...extras.filter((item) => !item.schema).map((item) => ({ target: catalogObjectTarget(layout, container, item), label: item.name, kind: item.kind })),
        ];
      }
      const scoped = layout === 'database-schema' ? tables.filter((name) => name.startsWith(`${target.schema}.`)) : tables;
      return [
        ...scoped.map((name) => ({ target: tableTarget(layout, container, name), label: splitQualifiedTable(name).table || name })),
        ...catalogObjectsFor(layout, extras, String(target.schema || '')).map((item) => ({
          target: catalogObjectTarget(layout, container, item),
          label: item.name,
          kind: item.kind,
        })),
      ];
    }
    if (target.scope === 'table' && columnsEnabled) {
      const container = layout === 'schema' ? String(target.schema) : String(target.database);
      const qualified = layout === 'database-schema' && target.schema ? `${target.schema}.${target.object}` : String(target.object);
      const columns = await loadColumns(container, qualified);
      return columns.map((column) => ({ target: { ...target, scope: 'column', column }, label: column }));
    }
    return [];
  }, [columnsEnabled, layout, loadColumns, loadObjects, loadTables]);

  const ensureChildrenLoaded = useCallback(async (nodeKey: string) => {
    if (loadedKeys.has(nodeKey) || loadingRef.current.has(nodeKey)) return;
    loadingRef.current.add(nodeKey);
    setLoadingKeys(new Set(loadingRef.current));
    let children: CatalogTreeLeaf[] = [];
    try {
      children = await fetchChildren(targetFromKey(nodeKey));
    } catch {
      children = [];
    } finally {
      loadingRef.current.delete(nodeKey);
      setLoadingKeys(new Set(loadingRef.current));
    }
    setLoadedChildrenByKey((current) => ({ ...current, [nodeKey]: children }));
    setLoadedKeys((current) => {
      const next = new Set(current);
      next.add(nodeKey);
      return next;
    });
  }, [fetchChildren, loadedKeys]);

  const grantedCount = useMemo(() => grantedTargets(draft.grants).length, [draft.grants]);

  const unifiedNodes = useMemo(() => buildUnifiedObjectTree({
    layout,
    database,
    databases,
    columnsEnabled,
    grants: draft.grants,
    locatedTargets,
    loadedChildrenByKey,
    loadedKeys,
  }), [columnsEnabled, database, databases, draft.grants, layout, loadedChildrenByKey, loadedKeys, locatedTargets]);

  const { nodes: visibleNodes, autoExpandKeys } = useMemo(() => filterUnifiedObjectTree(unifiedNodes, {
    mode: filterMode,
    keyword: searchKeyword,
    scopeLabel: (scope) => userManagementScopeLabel(scope, t),
  }), [filterMode, searchKeyword, t, unifiedNodes]);

  const effectiveExpandedKeys = useMemo(
    () => Array.from(new Set([
      ...expandedKeys,
      ...autoExpandKeys.filter((key) => !manualCollapsedKeys.has(key)),
    ])),
    [autoExpandKeys, expandedKeys, manualCollapsedKeys],
  );

  const antdTreeData = useMemo<DataNode[]>(() => {
    const toDataNodes = (items: UnifiedObjectNode[]): DataNode[] => items.map((item) => {
      const isLoading = loadingKeys.has(item.key);
      return {
        key: item.key,
        isLeaf: item.isLeaf,
        icon: isLoading ? <Spin size="small" /> : nodeIcon(item.target.scope, item.kind),
        title: (
          <span
            className={`gn-user-mgmt-object-node${item.directGrantCount > 0 ? ' is-granted' : ''}${item.grantedDescendantCount > 0 ? ' has-granted-children' : ''}`}
            data-object-key={item.key}
            data-granted={item.directGrantCount > 0 ? 'true' : 'false'}
            title={item.fullPath}
          >
            <span className="gn-user-mgmt-object-node-name">{item.label}</span>
            {item.directGrantCount > 0 && (
              <Tag
                color={item.hasDeny ? 'volcano' : 'blue'}
                className="gn-user-mgmt-node-grant-tag"
              >
                {t('user_management.privileges.granted_badge')}
              </Tag>
            )}
            {item.grantedDescendantCount > 0 && (
              <span
                className="gn-user-mgmt-node-child-count"
                title={t('user_management.privileges.granted_children_hint', { count: item.grantedDescendantCount })}
              >
                +{item.grantedDescendantCount}
              </span>
            )}
          </span>
        ),
        children: item.children.length > 0 ? toDataNodes(item.children) : undefined,
      };
    });
    return toDataNodes(visibleNodes);
  }, [loadingKeys, t, visibleNodes]);

  const handleLocateTarget = useCallback((target: UMGrant) => {
    const key = targetKey(target);
    setLocatedTargets((current) => (current.some((item) => targetKey(item) === key) ? current : [...current, target]));
    const ancestors = ancestorKeysForTarget(layout, target);
    if (ancestors.length > 0) {
      setExpandedKeys((current) => Array.from(new Set([...current, ...ancestors])));
    }
    setFilterMode('all');
    setSearchKeyword('');
    setSelectedKey(key);
  }, [layout]);

  const selected = selectedKey ? targetFromKey(selectedKey) : null;
  const privileges = useMemo(
    () => (selected ? profile.privileges.filter((item) => item.scopes.includes(selected.scope)) : []),
    [profile.privileges, selected],
  );

  const emptyText = unifiedNodes.length === 0
    ? t('user_management.privileges.no_objects')
    : (filterMode === 'granted' && searchKeyword.trim() === ''
      ? t('user_management.privileges.no_granted_objects')
      : t('user_management.privileges.no_matching_objects'));

  return (
    <div className="gn-user-mgmt-object-privileges">
      <div className="gn-user-mgmt-object-tree">
        <ObjectTargetToolbar
          profile={profile}
          layout={layout}
          database={database}
          databases={databases}
          draftGrants={draft.grants}
          grantedCount={grantedCount}
          writable={writable}
          searchKeyword={searchKeyword}
          onSearchChange={setSearchKeyword}
          filterMode={filterMode}
          onFilterModeChange={setFilterMode}
          loadTables={loadTables}
          onGrantsChange={onGrantsChange}
          onLocate={handleLocateTarget}
        />
        <div className="gn-user-mgmt-tree-box">
          {antdTreeData.length === 0 ? (
            <UserManagementEmpty
              compact
              icon={unifiedNodes.length === 0 ? <GnDatabaseIcon /> : <GnSearchIcon />}
              text={emptyText}
            />
          ) : (
            <Tree
              showIcon
              blockNode
              switcherIcon={<GnChevronIcon />}
              treeData={antdTreeData}
              expandedKeys={effectiveExpandedKeys}
              onExpand={(keys, info) => {
                const nodeKey = String(info.node.key);
                setExpandedKeys(keys.map((key) => String(key)));
                setManualCollapsedKeys((current) => {
                  const next = new Set(current);
                  if (info.expanded) next.delete(nodeKey);
                  else next.add(nodeKey);
                  return next;
                });
                if (info.expanded && !info.node.isLeaf) {
                  void ensureChildrenLoaded(nodeKey);
                }
              }}
              selectedKeys={selectedKey ? [selectedKey] : []}
              onSelect={(keys) => setSelectedKey(String(keys[0] || ''))}
            />
          )}
        </div>
      </div>
      <div className="gn-user-mgmt-object-matrix">
        {selected ? (
          <>
            <div className="gn-user-mgmt-section-title">
              <Tag color="blue">{userManagementScopeLabel(selected.scope, t)}</Tag>{describeTarget(selected)}
            </div>
            <PrivilegeMatrix
              privileges={privileges}
              target={selected}
              grants={draft.grants}
              inherited={inherited}
              writable={writable}
              supportsGrantOption={profile.features.grantOption !== false}
              supportsDeny={profile.features.deny === true}
              onChange={onGrantsChange}
            />
          </>
        ) : (
          <UserManagementEmpty icon={<GnTableIcon />} text={t('user_management.privileges.select_object')} />
        )}
      </div>
    </div>
  );
}
