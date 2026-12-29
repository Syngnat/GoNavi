import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Spin, Tag, Tree } from 'antd';
import type { AntdTreeNodeAttribute, DataNode } from 'antd/es/tree';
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
  targetHierarchyChain,
  unifiedNodeLabel,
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

interface ObjectTreeDataNode extends DataNode {
  key: string;
  isLeaf: boolean;
  nodeData: UnifiedObjectNode;
  children?: ObjectTreeDataNode[];
}

const TREE_ITEM_HEIGHT = 30;
const SWITCHER_ICON = <GnChevronIcon />;

interface GrantTargetOverlay {
  target: UMGrant;
  hasDeny: boolean;
}

interface StableGrantOverlayState {
  signature: string;
  byKey: Map<string, GrantTargetOverlay>;
}

const compareNodesByGrantWeight = (left: UnifiedObjectNode, right: UnifiedObjectNode): number => {
  const leftWeight = left.directGrantCount > 0 ? 2 : (left.grantedDescendantCount > 0 ? 1 : 0);
  const rightWeight = right.directGrantCount > 0 ? 2 : (right.grantedDescendantCount > 0 ? 1 : 0);
  return rightWeight - leftWeight;
};

const collectTreeNodeKeys = (nodes: UnifiedObjectNode[], out: Set<string>) => {
  nodes.forEach((node) => {
    out.add(node.key);
    if (node.children.length > 0) {
      collectTreeNodeKeys(node.children, out);
    }
  });
};

const canExpandObjectScope = (scope: string, columnsEnabled: boolean): boolean => (
  scope === 'database' || scope === 'schema' || (scope === 'table' && columnsEnabled)
);

// Appends granted targets not yet present in the loaded catalog without rebuilding catalogBase.
const mergeExtraGrantTargets = (
  catalogBase: UnifiedObjectNode[],
  extraTargets: UMGrant[],
  layout: ReturnType<typeof resolveObjectTreeLayout>,
  columnsEnabled: boolean,
  loadedKeys: ReadonlySet<string>,
): UnifiedObjectNode[] => {
  if (extraTargets.length === 0) return catalogBase;

  const clonedNodes = new Map<UnifiedObjectNode, UnifiedObjectNode>();
  const ensureCloned = (node: UnifiedObjectNode): UnifiedObjectNode => {
    const existing = clonedNodes.get(node);
    if (existing) return existing;
    const copy: UnifiedObjectNode = { ...node, children: [...node.children] };
    clonedNodes.set(node, copy);
    return copy;
  };

  const nextRoots = [...catalogBase];
  const insertChain = (target: UMGrant) => {
    const chain = targetHierarchyChain(layout, target);
    if (chain.length === 0) return;
    let level = nextRoots;
    let parent: UnifiedObjectNode | null = null;
    chain.forEach((step, index) => {
      const key = targetKey(step);
      const hasDescendantStep = index < chain.length - 1;
      const existingIndex = level.findIndex((item) => item.key === key);
      let node: UnifiedObjectNode;
      if (existingIndex >= 0) {
        node = ensureCloned(level[existingIndex]);
        level[existingIndex] = node;
      } else {
        const expandable = canExpandObjectScope(step.scope, columnsEnabled);
        node = {
          key,
          target: step,
          label: unifiedNodeLabel(step),
          fullPath: describeTarget(step),
          isLeaf: !expandable || (!hasDescendantStep && loadedKeys.has(key)),
          directGrantCount: 0,
          hasDeny: false,
          grantedDescendantCount: 0,
          children: [],
        };
        clonedNodes.set(node, node);
        level.push(node);
      }
      if (hasDescendantStep) {
        node.isLeaf = false;
      }
      if (parent) {
        parent.isLeaf = false;
      }
      parent = node;
      level = node.children;
    });
  };

  extraTargets.forEach(insertChain);
  return nextRoots;
};

// Overlays granted state onto a pre-indexed catalog tree, touching only granted branches and their ancestors.
const applyGrantOverlayToTree = (
  baseNodes: UnifiedObjectNode[],
  grantByKey: ReadonlyMap<string, GrantTargetOverlay>,
  layout: ReturnType<typeof resolveObjectTreeLayout>,
): UnifiedObjectNode[] => {
  if (grantByKey.size === 0) return baseNodes;

  const affectedKeys = new Set<string>();
  grantByKey.forEach((entry, key) => {
    affectedKeys.add(key);
    ancestorKeysForTarget(layout, entry.target).forEach((ancestorKey) => {
      affectedKeys.add(ancestorKey);
    });
  });

  const visit = (node: UnifiedObjectNode): UnifiedObjectNode => {
    if (!affectedKeys.has(node.key)) return node;
    let nextChildren = node.children;
    if (node.children.length > 0) {
      nextChildren = node.children.map(visit);
      nextChildren.sort(compareNodesByGrantWeight);
    }
    const direct = grantByKey.get(node.key);
    const directGrantCount = direct ? 1 : 0;
    const hasDeny = direct?.hasDeny ?? false;
    const grantedDescendantCount = nextChildren.reduce(
      (sum, child) => sum + (child.directGrantCount > 0 ? 1 : 0) + child.grantedDescendantCount,
      0,
    );
    return {
      ...node,
      directGrantCount,
      hasDeny,
      grantedDescendantCount,
      children: nextChildren,
    };
  };

  const nextRoots = baseNodes.map(visit);
  nextRoots.sort(compareNodesByGrantWeight);
  return nextRoots;
};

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

// Object-level privileges: virtualized unified object tree on the left with pinned toolbar, privilege matrix on the right.
export default function ObjectPrivilegesTab(props: ObjectPrivilegesTabProps) {
  const { profile, draft, inherited, writable, database, databases, loadTables, loadColumns, loadObjects, onGrantsChange } = props;
  const { t } = useI18n();
  const layout = resolveObjectTreeLayout(String(profile.family));
  const columnsEnabled = profile.objectScopes.includes('column');
  const [selectedKey, setSelectedKey] = useState('');
  const [searchKeyword, setSearchKeyword] = useState('');
  const deferredSearchKeyword = useDeferredValue(searchKeyword);
  const [filterMode, setFilterMode] = useState<ObjectPrivilegeFilterMode>('all');
  const [expandedKeys, setExpandedKeys] = useState<string[]>([]);
  const [manualCollapsedKeys, setManualCollapsedKeys] = useState<Set<string>>(() => new Set());
  const [locatedTargets, setLocatedTargets] = useState<UMGrant[]>([]);
  const [loadedChildrenByKey, setLoadedChildrenByKey] = useState<Record<string, CatalogTreeLeaf[]>>({});
  const [loadedKeys, setLoadedKeys] = useState<Set<string>>(() => new Set());
  const [loadingKeys, setLoadingKeys] = useState<Set<string>>(() => new Set());
  const [loadError, setLoadError] = useState<{ nodeKey: string; message: string } | null>(null);
  const [treeHeight, setTreeHeight] = useState(0);
  const treeBoxRef = useRef<HTMLDivElement | null>(null);
  const loadedKeysRef = useRef<Set<string>>(loadedKeys);
  loadedKeysRef.current = loadedKeys;
  const loadingRef = useRef<Set<string>>(new Set());
  const catalogEpochRef = useRef(0);
  const tRef = useRef(t);
  tRef.current = t;
  const prevGrantOverlayRef = useRef<StableGrantOverlayState>({ signature: '', byKey: new Map() });
  const prevExtraTargetsRef = useRef<{ signature: string; targets: UMGrant[] }>({ signature: '', targets: [] });
  const principalIdentity = `${draft.mode}:${draft.kind}:${draft.name}:${draft.host}:${draft.database}`;

  useLayoutEffect(() => {
    const el = treeBoxRef.current;
    if (!el) return undefined;
    const measure = () => {
      const next = Math.floor(el.clientHeight);
      setTreeHeight((current) => (current === next ? current : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    catalogEpochRef.current += 1;
    setLoadedChildrenByKey({});
    setLoadedKeys(new Set());
    setLoadingKeys(new Set());
    setLoadError(null);
    loadingRef.current.clear();
    setExpandedKeys([]);
    setManualCollapsedKeys(new Set());
  }, [database, layout]);

  useEffect(() => () => {
    catalogEpochRef.current += 1;
    loadingRef.current.clear();
  }, []);

  useEffect(() => {
    setLocatedTargets([]);
  }, [principalIdentity]);

  useEffect(() => {
    setManualCollapsedKeys(new Set());
  }, [filterMode, deferredSearchKeyword]);

  const fetchChildren = useCallback(async (target: UMGrant): Promise<CatalogTreeLeaf[]> => {
    if (target.scope === 'database' || target.scope === 'schema') {
      // Schema container: schema owner itself on Oracle-family; parent database on PG / SQL Server.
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
    if (loadedKeysRef.current.has(nodeKey) || loadingRef.current.has(nodeKey)) return;
    const epoch = catalogEpochRef.current;
    loadingRef.current.add(nodeKey);
    setLoadingKeys(new Set(loadingRef.current));
    setLoadError((current) => (current?.nodeKey === nodeKey ? null : current));
    try {
      const children = await fetchChildren(targetFromKey(nodeKey));
      if (catalogEpochRef.current !== epoch) return;
      setLoadedChildrenByKey((current) => ({ ...current, [nodeKey]: children }));
      setLoadedKeys((current) => {
        const next = new Set(current);
        next.add(nodeKey);
        return next;
      });
    } catch (err) {
      if (catalogEpochRef.current !== epoch) return;
      // Leave nodeKey out of loadedKeys so the switcher stays expandable for retry.
      setExpandedKeys((current) => current.filter((key) => key !== nodeKey));
      const fallbackMessage = tRef.current('user_management.error.load_failed');
      const message = err instanceof Error && err.message ? err.message : fallbackMessage;
      setLoadError({ nodeKey, message });
    } finally {
      if (catalogEpochRef.current === epoch) {
        loadingRef.current.delete(nodeKey);
        setLoadingKeys(new Set(loadingRef.current));
      }
    }
  }, [fetchChildren]);

  const grantedCount = useMemo(() => grantedTargets(draft.grants).length, [draft.grants]);

  // Stabilize object-level grant presence/deny signature so toggling additional privileges
  // on an already-granted object skips rebuilding, sorting, and filtering the tree.
  const grantOverlayState = useMemo<StableGrantOverlayState>(() => {
    const byKey = new Map<string, GrantTargetOverlay>();
    draft.grants.forEach((grant) => {
      if (grant.scope === 'global') return;
      const key = targetKey(grant);
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, { target: grant, hasDeny: Boolean(grant.deny) });
      } else if (grant.deny && !existing.hasDeny) {
        existing.hasDeny = true;
      }
    });
    const signature = Array.from(byKey.entries())
      .sort(([leftKey], [rightKey]) => (leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0))
      .map(([key, entry]) => `${key}:${entry.hasDeny ? '1' : '0'}`)
      .join('\u0001');
    if (signature === prevGrantOverlayRef.current.signature) {
      return prevGrantOverlayRef.current;
    }
    const nextState: StableGrantOverlayState = { signature, byKey };
    prevGrantOverlayRef.current = nextState;
    return nextState;
  }, [draft.grants]);

  const { catalogBase, catalogKeySet } = useMemo(() => {
    const nodes = buildUnifiedObjectTree({
      layout,
      database,
      databases,
      columnsEnabled,
      grants: [],
      locatedTargets,
      loadedChildrenByKey,
      loadedKeys,
    });
    const keySet = new Set<string>();
    collectTreeNodeKeys(nodes, keySet);
    return { catalogBase: nodes, catalogKeySet: keySet };
  }, [columnsEnabled, database, databases, layout, loadedChildrenByKey, loadedKeys, locatedTargets]);

  const extraGrantTargets = useMemo<UMGrant[]>(() => {
    const missingKeys: string[] = [];
    const missingTargets: UMGrant[] = [];
    grantOverlayState.byKey.forEach((entry, key) => {
      if (!catalogKeySet.has(key)) {
        missingKeys.push(key);
        missingTargets.push(entry.target);
      }
    });
    const signature = missingKeys.join('\u0001');
    if (signature === prevExtraTargetsRef.current.signature) {
      return prevExtraTargetsRef.current.targets;
    }
    prevExtraTargetsRef.current = { signature, targets: missingTargets };
    return missingTargets;
  }, [catalogKeySet, grantOverlayState]);

  const structureTree = useMemo(
    () => mergeExtraGrantTargets(catalogBase, extraGrantTargets, layout, columnsEnabled, loadedKeys),
    [catalogBase, columnsEnabled, extraGrantTargets, layout, loadedKeys],
  );

  const unifiedNodes = useMemo(
    () => applyGrantOverlayToTree(structureTree, grantOverlayState.byKey, layout),
    [grantOverlayState, layout, structureTree],
  );

  const { nodes: visibleNodes, autoExpandKeys } = useMemo(() => filterUnifiedObjectTree(unifiedNodes, {
    mode: filterMode,
    keyword: deferredSearchKeyword,
    scopeLabel: (scope) => userManagementScopeLabel(scope, t),
  }), [filterMode, deferredSearchKeyword, t, unifiedNodes]);

  const effectiveExpandedKeys = useMemo(
    () => Array.from(new Set([
      ...expandedKeys,
      ...autoExpandKeys.filter((key) => !manualCollapsedKeys.has(key)),
    ])),
    [autoExpandKeys, expandedKeys, manualCollapsedKeys],
  );

  // Keep treeData purely structural so large databases never allocate React elements for off-screen rows.
  const { antdTreeData, nodeByKey } = useMemo(() => {
    const byKey = new Map<string, UnifiedObjectNode>();
    const toDataNodes = (items: UnifiedObjectNode[]): ObjectTreeDataNode[] => items.map((item) => {
      byKey.set(item.key, item);
      return {
        key: item.key,
        isLeaf: item.isLeaf,
        nodeData: item,
        children: item.children.length > 0 ? toDataNodes(item.children) : undefined,
      };
    });
    return { antdTreeData: toDataNodes(visibleNodes), nodeByKey: byKey };
  }, [visibleNodes]);

  const renderNodeIcon = useCallback((nodeProps: AntdTreeNodeAttribute) => {
    const key = String(nodeProps.eventKey ?? '');
    if (loadingKeys.has(key)) return <Spin size="small" />;
    const item = nodeByKey.get(key);
    return item ? nodeIcon(item.target.scope, item.kind) : null;
  }, [loadingKeys, nodeByKey]);

  const renderNodeTitle = useCallback((rawNode: DataNode) => {
    const item = (rawNode as ObjectTreeDataNode).nodeData;
    return (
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
    );
  }, [t]);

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
    : (filterMode === 'granted' && deferredSearchKeyword.trim() === ''
      ? t('user_management.privileges.no_granted_objects')
      : t('user_management.privileges.no_matching_objects'));

  const virtualTreeHeight = treeHeight > 0 ? treeHeight : undefined;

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
        {loadError && (
          <Alert
            type="error"
            showIcon
            closable
            onClose={() => setLoadError(null)}
            message={loadError.message}
            action={(
              <Button
                size="small"
                onClick={() => {
                  const retryKey = loadError.nodeKey;
                  setExpandedKeys((current) => (current.includes(retryKey) ? current : [...current, retryKey]));
                  setManualCollapsedKeys((current) => {
                    if (!current.has(retryKey)) return current;
                    const next = new Set(current);
                    next.delete(retryKey);
                    return next;
                  });
                  void ensureChildrenLoaded(retryKey);
                }}
              >
                {t('user_management.action.retry')}
              </Button>
            )}
          />
        )}
        <div className="gn-user-mgmt-tree-box" ref={treeBoxRef}>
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
              virtual
              motion={false}
              height={virtualTreeHeight}
              itemHeight={TREE_ITEM_HEIGHT}
              icon={renderNodeIcon}
              titleRender={renderNodeTitle}
              switcherIcon={SWITCHER_ICON}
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
