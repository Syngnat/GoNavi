import type { UMGrant } from '../userManagementTypes';
import {
  describeTarget,
  targetFromKey,
  targetKey,
  type ObjectTreeLayout,
} from './objectPrivilegeTree';

export type ObjectPrivilegeFilterMode = 'all' | 'granted';

export interface CatalogTreeLeaf {
  target: UMGrant;
  label: string;
  kind?: 'view' | 'sequence' | 'routine';
}

export interface UnifiedObjectNode {
  key: string;
  target: UMGrant;
  label: string;
  fullPath: string;
  kind?: 'view' | 'sequence' | 'routine';
  isLeaf: boolean;
  directGrantCount: number;
  hasDeny: boolean;
  grantedDescendantCount: number;
  children: UnifiedObjectNode[];
}

export interface BuildUnifiedObjectTreeInput {
  layout: ObjectTreeLayout;
  database: string;
  databases: string[];
  columnsEnabled: boolean;
  grants: UMGrant[];
  locatedTargets: UMGrant[];
  loadedChildrenByKey: Record<string, CatalogTreeLeaf[]>;
  loadedKeys: ReadonlySet<string>;
}

// 拆分搜索词（大小写不敏感，空格分隔的多个词需同时命中）。
export const tokenizeObjectSearch = (keyword: string): string[] => (
  String(keyword || '')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
);

const matchesSearchTokens = (tokens: string[], ...haystacks: string[]): boolean => {
  if (tokens.length === 0) return true;
  const combined = haystacks
    .map((part) => String(part || '').toLowerCase())
    .join(' ');
  return tokens.every((token) => combined.includes(token));
};

// 节点的本级展示名称（嵌套在父级库/模式下，不重复拼前缀）。
export const unifiedNodeLabel = (target: UMGrant): string => {
  switch (target.scope) {
    case 'column':
      return target.column || describeTarget(target);
    case 'table':
    case 'routine':
    case 'sequence':
      return target.object || describeTarget(target);
    case 'schema':
      return target.schema || describeTarget(target);
    case 'database':
      return target.database || describeTarget(target);
    default:
      return describeTarget(target);
  }
};

const normalizeTarget = (target: UMGrant): UMGrant => {
  const clean: UMGrant = { privilege: '', scope: String(target.scope || '') };
  if (target.database) clean.database = String(target.database);
  if (target.schema) clean.schema = String(target.schema);
  if (target.object) clean.object = String(target.object);
  if (target.column) clean.column = String(target.column);
  if (target.objectType) clean.objectType = String(target.objectType);
  return clean;
};

// 计算对象在树中的父链（从根容器到自身）。
export const targetHierarchyChain = (layout: ObjectTreeLayout, target: UMGrant): UMGrant[] => {
  const clean: UMGrant = normalizeTarget(target);
  if (clean.scope === 'global') return [];

  if (layout === 'schema') {
    if (clean.scope === 'schema') return [clean];
    const chain: UMGrant[] = [];
    if (clean.schema) {
      chain.push({ privilege: '', scope: 'schema', schema: clean.schema });
    }
    if (clean.scope === 'column' && clean.object) {
      chain.push({ privilege: '', scope: 'table', ...(clean.schema ? { schema: clean.schema } : {}), object: clean.object });
    }
    chain.push(clean);
    return chain;
  }

  if (layout === 'database-schema') {
    if (clean.scope === 'database') return [clean];
    const chain: UMGrant[] = [];
    if (clean.database) {
      chain.push({ privilege: '', scope: 'database', database: clean.database });
    }
    if (clean.scope === 'schema') {
      chain.push(clean);
      return chain;
    }
    if (clean.schema) {
      chain.push({
        privilege: '',
        scope: 'schema',
        ...(clean.database ? { database: clean.database } : {}),
        schema: clean.schema,
      });
    }
    if (clean.scope === 'column' && clean.object) {
      chain.push({
        privilege: '',
        scope: 'table',
        ...(clean.database ? { database: clean.database } : {}),
        ...(clean.schema ? { schema: clean.schema } : {}),
        object: clean.object,
      });
    }
    chain.push(clean);
    return chain;
  }

  // database 布局（MySQL / ClickHouse / TDengine）：库 -> 表/视图/例程/序列 -> 列
  if (clean.scope === 'database') return [clean];
  const chain: UMGrant[] = [];
  if (clean.database) {
    chain.push({ privilege: '', scope: 'database', database: clean.database });
  } else if (clean.schema && clean.scope !== 'schema') {
    chain.push({ privilege: '', scope: 'schema', schema: clean.schema });
  }
  if (clean.scope === 'column' && clean.object) {
    chain.push({
      privilege: '',
      scope: 'table',
      ...(clean.database ? { database: clean.database } : {}),
      ...(clean.schema ? { schema: clean.schema } : {}),
      object: clean.object,
    });
  }
  chain.push(clean);
  return chain;
};

// 返回定位目标时需要展开的所有父节点 key。
export const ancestorKeysForTarget = (layout: ObjectTreeLayout, target: UMGrant): string[] => {
  const chain = targetHierarchyChain(layout, target);
  return chain.slice(0, -1).map((item) => targetKey(item));
};

const canExpandScope = (scope: string, columnsEnabled: boolean): boolean => {
  if (scope === 'database' || scope === 'schema') return true;
  if (scope === 'table') return columnsEnabled;
  return false;
};

interface MutableNode {
  key: string;
  target: UMGrant;
  label: string;
  kind?: 'view' | 'sequence' | 'routine';
  childrenMap: Map<string, MutableNode>;
  childrenOrder: MutableNode[];
}

const createMutableNode = (
  key: string,
  clean: UMGrant,
  label?: string,
  kind?: 'view' | 'sequence' | 'routine',
): MutableNode => ({
  key,
  target: clean,
  label: label || unifiedNodeLabel(clean),
  kind,
  childrenMap: new Map(),
  childrenOrder: [],
});

// 合并服务端目录、已懒加载子节点、草稿授权与手动定位目标为一棵统一对象树。
export const buildUnifiedObjectTree = (input: BuildUnifiedObjectTreeInput): UnifiedObjectNode[] => {
  const {
    layout,
    database,
    databases,
    columnsEnabled,
    grants,
    locatedTargets,
    loadedChildrenByKey,
    loadedKeys,
  } = input;

  const rootsMap = new Map<string, MutableNode>();
  const rootsOrder: MutableNode[] = [];
  const allNodesByKey = new Map<string, MutableNode>();

  const ensureChild = (parent: MutableNode | null, target: UMGrant, label?: string, kind?: 'view' | 'sequence' | 'routine'): MutableNode => {
    const clean = normalizeTarget(target);
    const key = targetKey(clean);
    const map = parent ? parent.childrenMap : rootsMap;
    const order = parent ? parent.childrenOrder : rootsOrder;
    let existing = map.get(key);
    if (!existing) {
      existing = createMutableNode(key, clean, label, kind);
      map.set(key, existing);
      order.push(existing);
      allNodesByKey.set(key, existing);
    } else if (kind && !existing.kind) {
      existing.kind = kind;
    }
    return existing;
  };

  const insertTargetChain = (target: UMGrant, label?: string, kind?: 'view' | 'sequence' | 'routine') => {
    const chain = targetHierarchyChain(layout, target);
    let parent: MutableNode | null = null;
    chain.forEach((step, index) => {
      const isTarget = index === chain.length - 1;
      parent = ensureChild(parent, step, isTarget ? label : undefined, isTarget ? kind : undefined);
    });
  };

  // 1. 先按当前布局放入顶层容器节点（库或模式）。
  if (layout === 'database-schema') {
    if (database) {
      ensureChild(null, { privilege: '', scope: 'database', database }, database);
    }
  } else {
    const rootScope = layout === 'schema' ? 'schema' : 'database';
    databases.forEach((name) => {
      const target: UMGrant = rootScope === 'schema'
        ? { privilege: '', scope: 'schema', schema: name }
        : { privilege: '', scope: 'database', database: name };
      ensureChild(null, target, name);
    });
  }

  // 2. 合并所有非全局授权对象到它们所属的库 / 模式 / 表下。
  const directGrantsByKey = new Map<string, { count: number; hasDeny: boolean }>();
  grants.forEach((grant) => {
    if (grant.scope === 'global') return;
    const key = targetKey(grant);
    const current = directGrantsByKey.get(key) || { count: 0, hasDeny: false };
    current.count += 1;
    if (grant.deny) current.hasDeny = true;
    directGrantsByKey.set(key, current);
    insertTargetChain(grant);
  });

  // 3. 合并手动定位目标，避免未勾选任何权限时在树里找不到。
  locatedTargets.forEach((target) => {
    if (target.scope !== 'global') {
      insertTargetChain(target);
    }
  });

  // 4. 合并已通过展开懒加载回来的目录子节点（表、视图、例程、序列、列）。
  Object.entries(loadedChildrenByKey).forEach(([parentKey, items]) => {
    const parent = allNodesByKey.get(parentKey);
    if (!parent) return;
    items.forEach((item) => {
      ensureChild(parent, item.target, item.label, item.kind);
    });
  });

  // 5. 自底向上计算授权统计，并把已授权（含已授权子对象）的节点排在同级前面。
  const finalize = (item: MutableNode): UnifiedObjectNode => {
    const children = item.childrenOrder.map(finalize);
    children.sort((left, right) => {
      const leftWeight = left.directGrantCount > 0 ? 2 : (left.grantedDescendantCount > 0 ? 1 : 0);
      const rightWeight = right.directGrantCount > 0 ? 2 : (right.grantedDescendantCount > 0 ? 1 : 0);
      return rightWeight - leftWeight;
    });

    const direct = directGrantsByKey.get(item.key);
    const directGrantCount = direct?.count ?? 0;
    const hasDeny = direct?.hasDeny ?? false;
    const grantedDescendantCount = children.reduce(
      (sum, child) => sum + (child.directGrantCount > 0 ? 1 : 0) + child.grantedDescendantCount,
      0,
    );

    const expandable = canExpandScope(item.target.scope, columnsEnabled);
    const isLeaf = !expandable || (loadedKeys.has(item.key) && children.length === 0);

    return {
      key: item.key,
      target: item.target,
      label: item.label,
      fullPath: describeTarget(item.target),
      kind: item.kind,
      isLeaf,
      directGrantCount,
      hasDeny,
      grantedDescendantCount,
      children,
    };
  };

  const finalized = rootsOrder.map(finalize);
  finalized.sort((left, right) => {
    const leftWeight = left.directGrantCount > 0 ? 2 : (left.grantedDescendantCount > 0 ? 1 : 0);
    const rightWeight = right.directGrantCount > 0 ? 2 : (right.grantedDescendantCount > 0 ? 1 : 0);
    return rightWeight - leftWeight;
  });
  return finalized;
};

// 按「全部 / 仅看已授权」与关键词过滤统一对象树，并返回需要自动展开的父节点列表。
export const filterUnifiedObjectTree = (
  nodes: UnifiedObjectNode[],
  options: {
    mode: ObjectPrivilegeFilterMode;
    keyword: string;
    scopeLabel: (scope: string) => string;
  },
): { nodes: UnifiedObjectNode[]; autoExpandKeys: string[] } => {
  const tokens = tokenizeObjectSearch(options.keyword);
  const onlyGranted = options.mode === 'granted';
  const autoExpandKeys: string[] = [];

  if (!onlyGranted && tokens.length === 0) {
    return { nodes, autoExpandKeys };
  }

  const visit = (items: UnifiedObjectNode[], ancestorText: string): UnifiedObjectNode[] => {
    const result: UnifiedObjectNode[] = [];
    items.forEach((item) => {
      if (onlyGranted && item.directGrantCount === 0 && item.grantedDescendantCount === 0) {
        return;
      }
      const pathText = ancestorText ? `${ancestorText} ${item.label}` : item.label;
      const filteredChildren = visit(item.children, pathText);
      const selfMatches = matchesSearchTokens(
        tokens,
        item.fullPath,
        pathText,
        options.scopeLabel(item.target.scope),
        item.target.scope,
      );

      if (tokens.length === 0) {
        if (filteredChildren.length > 0) {
          autoExpandKeys.push(item.key);
        }
        result.push({ ...item, children: filteredChildren });
        return;
      }

      if (selfMatches || filteredChildren.length > 0) {
        const nextChildren = selfMatches && !onlyGranted ? item.children : filteredChildren;
        if (filteredChildren.length > 0) {
          autoExpandKeys.push(item.key);
        }
        result.push({ ...item, children: nextChildren });
      }
    });
    return result;
  };

  return { nodes: visit(nodes, ''), autoExpandKeys };
};
