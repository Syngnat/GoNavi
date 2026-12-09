import { t } from '../i18n';
import type { ConnectionConfig, SavedConnection, TabData } from '../types';
import { getDataSourceCapabilities, isMessageQueueDataSource, resolveDataSourceType } from './dataSourceCapabilities';

export interface DatabaseErDiagramTabTarget {
  connectionId: string;
  dbName?: string;
  schemaName?: string;
  initialTables?: string[];
  requestKey?: string;
}

const NON_RELATIONAL_ER_TYPES = new Set([
  'redis',
  'mongodb',
  'nacos',
  'xxljob',
  'jvm',
  'etcd',
  'zookeeper',
  'elasticsearch',
  'opensearch',
  'meilisearch',
  'typesense',
  'chroma',
  'qdrant',
  'milvus',
  'weaviate',
]);

const normalize = (value: string | undefined): string => String(value || '').trim();

const normalizeTableList = (tables?: string[]): string[] | undefined => {
  if (!Array.isArray(tables) || tables.length === 0) {
    return undefined;
  }
  const seen = new Set<string>();
  const result: string[] = [];
  tables.forEach((raw) => {
    const trimmed = String(raw || '').trim();
    const key = trimmed.toLowerCase();
    if (!trimmed || seen.has(key)) {
      return;
    }
    seen.add(key);
    result.push(trimmed);
  });
  return result.length > 0 ? result : undefined;
};

// 同一连接下的同一库（及可选 Schema）复用同一个 ER 图工作台页签。
export const buildDatabaseErDiagramTabId = (target: DatabaseErDiagramTabTarget): string => (
  ['er-diagram', normalize(target.connectionId), normalize(target.dbName), normalize(target.schemaName)]
    .map((part) => encodeURIComponent(part))
    .join(':')
);

export const buildDatabaseErDiagramTab = (target: DatabaseErDiagramTabTarget): TabData => {
  const dbName = normalize(target.dbName);
  const schemaName = normalize(target.schemaName);
  const initialTables = normalizeTableList(target.initialTables);
  const scopeTitle = [dbName, schemaName].filter(Boolean).join(' · ') || t('er_diagram.tab.fallback_title');
  const title = initialTables && initialTables.length > 0
    ? t('er_diagram.tab.title_selected', { target: scopeTitle, count: initialTables.length })
    : t('er_diagram.tab.title', { target: scopeTitle });

  return {
    id: buildDatabaseErDiagramTabId(target),
    title,
    type: 'er-diagram',
    connectionId: normalize(target.connectionId),
    dbName: dbName || undefined,
    schemaName: schemaName || undefined,
    erDiagramInitialTables: initialTables,
    erDiagramRequestKey: target.requestKey || `er-req-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  };
};

// 仅对关系型/具备表结构元数据能力的数据源展示批量 ER 图入口。
export const canOpenDatabaseErDiagram = (
  connectionOrConfig: Pick<SavedConnection, 'config'> | ConnectionConfig | null | undefined,
): boolean => {
  const config = (connectionOrConfig && 'config' in connectionOrConfig)
    ? connectionOrConfig.config
    : (connectionOrConfig as ConnectionConfig | null | undefined);
  if (!config) {
    return false;
  }
  if (isMessageQueueDataSource(config)) {
    return false;
  }
  const type = resolveDataSourceType(config);
  if (!type || NON_RELATIONAL_ER_TYPES.has(type)) {
    return false;
  }
  const capabilities = getDataSourceCapabilities(config);
  return Boolean(capabilities.metadata?.supported);
};
