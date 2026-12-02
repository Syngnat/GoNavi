import { grantKey } from '../userManagementDraft';
import type { UMGrant, UMServerProfile } from '../userManagementTypes';
import {
  describeTarget,
  tableTarget,
  targetKey,
  type ObjectTreeLayout,
} from './objectPrivilegeTree';

export type BatchGrantScope = 'database' | 'table';

/** 单次批量授权最多带入草稿的对象数，避免一次生成过多预览与执行语句。 */
export const BATCH_GRANT_TARGET_LIMIT = 200;
export const BATCH_GRANT_RESULT_LIMIT = 200;

export interface BatchGrantCandidate {
  key: string;
  label: string;
  target: UMGrant;
}

export interface BatchGrantSearchResult {
  items: BatchGrantCandidate[];
  matched: number;
  truncated: boolean;
}

export interface BatchGrantMergeResult {
  grants: UMGrant[];
  added: number;
  upgraded: number;
  unchanged: number;
  denied: number;
}

/** 当前数据源实际可批量授权的对象层级：目录能力与权限目录都必须覆盖。 */
export const batchGrantAvailableScopes = (
  profile: UMServerProfile,
  layout: ObjectTreeLayout,
): BatchGrantScope[] => (
  (['database', 'table'] as const).filter((scope) => (
    (scope !== 'database' || layout !== 'schema')
    && profile.objectScopes.includes(scope)
    && profile.privileges.some((item) => item.scopes.includes(scope))
  ))
);

const queryTerms = (query: string): string[] => query
  .trim()
  .toLowerCase()
  .split(/\s+/)
  .filter(Boolean);

/** 大小写不敏感的模糊匹配；空格分隔的多个词必须全部命中。 */
export const matchesBatchGrantQuery = (text: string, query: string): boolean => {
  const terms = queryTerms(query);
  if (terms.length === 0) return true;
  const haystack = text.toLowerCase();
  return terms.every((term) => haystack.includes(term));
};

const candidateOf = (target: UMGrant): BatchGrantCandidate => {
  const normalized = { ...target, privilege: '' };
  return {
    key: targetKey(normalized),
    label: describeTarget(normalized),
    target: normalized,
  };
};

const finishSearch = (
  candidates: BatchGrantCandidate[],
  query: string,
  limit: number,
): BatchGrantSearchResult => {
  const seen = new Set<string>();
  const matched = candidates.filter((candidate) => {
    if (seen.has(candidate.key) || !matchesBatchGrantQuery(candidate.label, query)) return false;
    seen.add(candidate.key);
    return true;
  });
  const items = matched.slice(0, limit);
  return { items, matched: matched.length, truncated: matched.length > items.length };
};

/** 数据库（schema 布局下为模式）授权候选；mode 仅用于搜索结果列表。 */
export const buildDatabaseCandidates = (
  layout: ObjectTreeLayout,
  databases: string[],
  query: string,
  limit = BATCH_GRANT_RESULT_LIMIT,
): BatchGrantSearchResult => {
  const scope = layout === 'schema' ? 'schema' : 'database';
  const candidates = databases.map((name) => candidateOf(scope === 'schema'
    ? { privilege: '', scope, schema: name }
    : { privilege: '', scope, database: name }));
  return finishSearch(candidates, query, limit);
};

/** 指定库/模式下的表授权候选；schema.table 由 tableTarget 按现有布局语义拆分。 */
export const buildTableCandidates = (
  layout: ObjectTreeLayout,
  container: string,
  tables: string[],
  query: string,
  limit = BATCH_GRANT_RESULT_LIMIT,
): BatchGrantSearchResult => {
  if (!container) return { items: [], matched: 0, truncated: false };
  const candidates = tables.map((name) => candidateOf(tableTarget(layout, container, name)));
  return finishSearch(candidates, query, limit);
};

/** 把一次选择的权限展开成多条草稿授权，目标与权限都去重。 */
export const buildBatchGrantAdditions = (
  targets: UMGrant[],
  privileges: string[],
  withGrantOption: boolean,
): UMGrant[] => {
  const names = Array.from(new Set(privileges.map((name) => name.trim()).filter(Boolean)));
  const seen = new Set<string>();
  const grants: UMGrant[] = [];
  targets.forEach((target) => {
    names.forEach((name) => {
      const grant: UMGrant = { ...target, privilege: name };
      if (withGrantOption) grant.withGrantOption = true;
      const key = grantKey(grant);
      if (seen.has(key)) return;
      seen.add(key);
      grants.push(grant);
    });
  });
  return grants;
};

/**
 * 合并批量授权到草稿。已有同权限只升级 WITH GRANT OPTION，不降级；
 * 已有 DENY 不覆盖，避免仅发 GRANT 无法移除 SQL Server 的拒绝项。
 */
export const mergeBatchGrants = (existing: UMGrant[], additions: UMGrant[]): BatchGrantMergeResult => {
  const grants = existing.map((grant) => ({ ...grant }));
  const positions = new Map(grants.map((grant, index) => [grantKey(grant), index]));
  let added = 0;
  let upgraded = 0;
  let unchanged = 0;
  let denied = 0;

  additions.forEach((addition) => {
    const key = grantKey(addition);
    const position = positions.get(key);
    if (position === undefined) {
      positions.set(key, grants.length);
      grants.push({ ...addition });
      added += 1;
      return;
    }
    const current = grants[position];
    if (current.deny) {
      denied += 1;
    } else if (addition.withGrantOption && !current.withGrantOption) {
      grants[position] = { ...current, withGrantOption: true };
      upgraded += 1;
    } else {
      unchanged += 1;
    }
  });

  return { grants, added, upgraded, unchanged, denied };
};
