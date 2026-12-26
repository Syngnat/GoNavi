// Phase 5 typed runtime client for Go aiservice methods without hand-editing wailsjs.

export type AIConnectionFenceMode = '' | 'schema_only' | 'local_only' | 'disabled';

export interface AIConnectionFenceRule {
  connectionId: string;
  mode: AIConnectionFenceMode;
  blockExternalMcp?: boolean;
  forceValueMasking?: boolean;
  forceReadOnly?: boolean;
}

export interface AIAIFenceSettings {
  productionAutoFence: boolean;
  rules: AIConnectionFenceRule[];
}

export interface AIEffectiveConnectionFence {
  connectionId: string;
  mode: AIConnectionFenceMode;
  blockExternalMcp: boolean;
  forceValueMasking: boolean;
  forceReadOnly: boolean;
  productionAutoApplied: boolean;
}

export interface AISessionContextMemoryView {
  sessionId: string;
  pinnedItems: string[];
  compactedThroughSequence: number;
  compactedMessageCount: number;
  lastDigestPreview?: string;
  updatedAt?: string;
}

export interface AISemanticMetric {
  name: string;
  description?: string;
  expression: string;
  tables?: string[];
}

export interface AISemanticJoin {
  fromTable: string;
  fromColumn: string;
  toTable: string;
  toColumn: string;
  relation?: string;
}

export interface AISemanticGoldenSQL {
  intent: string;
  sql: string;
  source?: string;
}

export interface AICodeEntityHint {
  entityName: string;
  tableName: string;
  language: string;
  filePath?: string;
  comment?: string;
  columns?: Record<string, string>;
}

export interface AISemanticEnum {
  table: string;
  column: string;
  description?: string;
  values: Record<string, string>;
}

export interface AISemanticCatalog {
  connectionId?: string;
  database?: string;
  businessDomain?: string;
  codebasePath?: string;
  deprecatedTables?: string[];
  metrics?: AISemanticMetric[];
  enums?: AISemanticEnum[];
  implicitJoins?: AISemanticJoin[];
  goldenQueries?: AISemanticGoldenSQL[];
  codeEntities?: AICodeEntityHint[];
}

export interface AIQuerySample {
  title?: string;
  sql: string;
  source?: string;
}

export interface AIDistillResult {
  addedGoldenQueries: number;
  addedImplicitJoins: number;
  catalog: AISemanticCatalog;
}

export interface AISchemaRecallColumnDoc {
  name: string;
  type?: string;
  primaryKey?: boolean;
  comment?: string;
}

export interface AISchemaRecallTableDoc {
  name: string;
  comment?: string;
  columns?: AISchemaRecallColumnDoc[];
}

export interface AIRecalledTable {
  name: string;
  comment?: string;
  score: number;
  reason: string;
  viaEdge?: string;
  matchedTerms?: string[];
}

export interface AISchemaRecallResult {
  engine: string;
  totalIndexed: number;
  tables: AIRecalledTable[];
}

interface Phase5AIService {
  AIGetFenceSettings?: () => Promise<unknown>;
  AISaveFenceSettings?: (settings: AIAIFenceSettings) => Promise<void>;
  AIResolveConnectionFence?: (connectionId: string, environmentType: string) => Promise<unknown>;
  AIResetPIIPseudonymVault?: () => Promise<void>;
  AIGetPIIPseudonymStats?: () => Promise<Record<string, number>>;
  AIGetSessionContextMemory?: (sessionId: string) => Promise<unknown>;
  AISaveSessionPinnedContext?: (sessionId: string, pinnedItems: string[]) => Promise<unknown>;
  AICompactAgentSession?: (sessionId: string) => Promise<unknown>;
  AIGetConnectionSemantics?: (connectionId: string) => Promise<unknown>;
  AISaveConnectionSemantics?: (connectionId: string, catalog: AISemanticCatalog) => Promise<unknown>;
  AIExportConnectionSemanticsYAML?: (connectionId: string) => Promise<string>;
  AIImportConnectionSemanticsYAML?: (connectionId: string, yamlText: string) => Promise<unknown>;
  AIDistillConnectionSemantics?: (connectionId: string, samples: AIQuerySample[]) => Promise<unknown>;
  AIScanCodebaseSemantics?: (connectionId: string, codebasePath: string) => Promise<unknown>;
  AIRecallDatabaseSchema?: (request: {
    connectionId?: string;
    query: string;
    topK?: number;
    maxNeighbors?: number;
    tables: AISchemaRecallTableDoc[];
  }) => Promise<unknown>;
}

const getService = (): Phase5AIService | undefined =>
  typeof window === 'undefined'
    ? undefined
    : ((window as unknown as { go?: { aiservice?: { Service?: Phase5AIService } } }).go?.aiservice?.Service);

let phase5Version = 0;
const phase5Listeners = new Set<() => void>();

export const getPhase5Revision = (): number => phase5Version;

export const subscribePhase5Change = (listener: () => void): (() => void) => {
  phase5Listeners.add(listener);
  return () => {
    phase5Listeners.delete(listener);
  };
};

export const notifyPhase5Change = (): void => {
  phase5Version += 1;
  phase5Listeners.forEach((listener) => listener());
};

const normalizeFenceMode = (mode: unknown): AIConnectionFenceMode => {
  const value = String(mode || '').trim().toLowerCase();
  if (value === 'schema_only' || value === 'local_only' || value === 'disabled') {
    return value;
  }
  return '';
};

export const parseAIFenceSettings = (value: unknown): AIAIFenceSettings => {
  const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const rules = Array.isArray(raw.rules)
    ? raw.rules
        .map((item): AIConnectionFenceRule | null => {
          if (!item || typeof item !== 'object') return null;
          const obj = item as Record<string, unknown>;
          const connectionId = String(obj.connectionId || '').trim();
          if (!connectionId) return null;
          return {
            connectionId,
            mode: normalizeFenceMode(obj.mode),
            blockExternalMcp: obj.blockExternalMcp === true,
            forceValueMasking: obj.forceValueMasking === true,
            forceReadOnly: obj.forceReadOnly === true,
          };
        })
        .filter((rule): rule is AIConnectionFenceRule => rule !== null)
    : [];
  return {
    productionAutoFence: raw.productionAutoFence === true,
    rules,
  };
};

export const readAIFenceSettings = async (): Promise<AIAIFenceSettings | null> => {
  const svc = getService();
  if (typeof svc?.AIGetFenceSettings !== 'function') return null;
  return parseAIFenceSettings(await svc.AIGetFenceSettings());
};

export const saveAIFenceSettings = async (settings: AIAIFenceSettings): Promise<void> => {
  const svc = getService();
  if (typeof svc?.AISaveFenceSettings !== 'function') throw new Error('AISaveFenceSettings unavailable');
  await svc.AISaveFenceSettings(settings);
  notifyPhase5Change();
};

export const resolveAIConnectionFence = async (
  connectionId: string,
  environmentType = '',
): Promise<AIEffectiveConnectionFence | null> => {
  const svc = getService();
  if (typeof svc?.AIResolveConnectionFence !== 'function' || !connectionId.trim()) return null;
  const raw = (await svc.AIResolveConnectionFence(connectionId, environmentType)) as Record<string, unknown> | null;
  if (!raw || typeof raw !== 'object') return null;
  return {
    connectionId: String(raw.connectionId || connectionId),
    mode: normalizeFenceMode(raw.mode),
    blockExternalMcp: raw.blockExternalMcp === true,
    forceValueMasking: raw.forceValueMasking === true,
    forceReadOnly: raw.forceReadOnly === true,
    productionAutoApplied: raw.productionAutoApplied === true || raw.autoAppliedByProd === true,
  };
};

export const resetPIIPseudonymVault = async (): Promise<void> => {
  const svc = getService();
  if (typeof svc?.AIResetPIIPseudonymVault === 'function') {
    await svc.AIResetPIIPseudonymVault();
    notifyPhase5Change();
  }
};

export const readPIIPseudonymStats = async (): Promise<Record<string, number>> => {
  const svc = getService();
  if (typeof svc?.AIGetPIIPseudonymStats !== 'function') return {};
  return (await svc.AIGetPIIPseudonymStats()) || {};
};

const parseSessionMemory = (value: unknown, fallbackSessionId = ''): AISessionContextMemoryView => {
  const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  return {
    sessionId: String(raw.sessionId ?? fallbackSessionId),
    pinnedItems: Array.isArray(raw.pinnedItems)
      ? raw.pinnedItems.map((item) => String(item || '').trim()).filter(Boolean)
      : [],
    compactedThroughSequence: Number(raw.compactedThroughSequence || 0),
    compactedMessageCount: Number(raw.compactedMessageCount || 0),
    lastDigestPreview: raw.lastDigestPreview ? String(raw.lastDigestPreview) : undefined,
    updatedAt: raw.updatedAt ? String(raw.updatedAt) : undefined,
  };
};

export const readSessionContextMemory = async (sessionId = ''): Promise<AISessionContextMemoryView | null> => {
  const svc = getService();
  if (typeof svc?.AIGetSessionContextMemory !== 'function') return null;
  return parseSessionMemory(await svc.AIGetSessionContextMemory(sessionId), sessionId);
};

export const saveSessionPinnedContext = async (
  sessionId: string,
  pinnedItems: string[],
): Promise<AISessionContextMemoryView> => {
  const svc = getService();
  if (typeof svc?.AISaveSessionPinnedContext !== 'function') throw new Error('AISaveSessionPinnedContext unavailable');
  const next = parseSessionMemory(await svc.AISaveSessionPinnedContext(sessionId, pinnedItems), sessionId);
  notifyPhase5Change();
  return next;
};

export const compactAgentSession = async (sessionId: string): Promise<AISessionContextMemoryView> => {
  const svc = getService();
  if (typeof svc?.AICompactAgentSession !== 'function') throw new Error('AICompactAgentSession unavailable');
  const next = parseSessionMemory(await svc.AICompactAgentSession(sessionId), sessionId);
  notifyPhase5Change();
  return next;
};

const parseSemanticCatalog = (value: unknown): AISemanticCatalog => {
  const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  return {
    connectionId: raw.connectionId ? String(raw.connectionId) : undefined,
    database: raw.database ? String(raw.database) : undefined,
    businessDomain: raw.businessDomain ? String(raw.businessDomain) : undefined,
    codebasePath: raw.codebasePath ? String(raw.codebasePath) : undefined,
    deprecatedTables: Array.isArray(raw.deprecatedTables) ? raw.deprecatedTables.map(String).filter(Boolean) : [],
    metrics: Array.isArray(raw.metrics) ? (raw.metrics as AISemanticMetric[]) : [],
    enums: Array.isArray(raw.enums) ? (raw.enums as AISemanticEnum[]) : [],
    implicitJoins: Array.isArray(raw.implicitJoins) ? (raw.implicitJoins as AISemanticJoin[]) : [],
    goldenQueries: Array.isArray(raw.goldenQueries) ? (raw.goldenQueries as AISemanticGoldenSQL[]) : [],
    codeEntities: Array.isArray(raw.codeEntities) ? (raw.codeEntities as AICodeEntityHint[]) : [],
  };
};

export const readConnectionSemantics = async (connectionId: string): Promise<AISemanticCatalog | null> => {
  const svc = getService();
  if (typeof svc?.AIGetConnectionSemantics !== 'function' || !connectionId.trim()) return null;
  return parseSemanticCatalog(await svc.AIGetConnectionSemantics(connectionId));
};

export const saveConnectionSemantics = async (
  connectionId: string,
  catalog: AISemanticCatalog,
): Promise<AISemanticCatalog> => {
  const svc = getService();
  if (typeof svc?.AISaveConnectionSemantics !== 'function') throw new Error('AISaveConnectionSemantics unavailable');
  const saved = parseSemanticCatalog(await svc.AISaveConnectionSemantics(connectionId, catalog));
  notifyPhase5Change();
  return saved;
};

export const exportConnectionSemanticsYAML = async (connectionId: string): Promise<string> => {
  const svc = getService();
  if (typeof svc?.AIExportConnectionSemanticsYAML !== 'function') return '';
  return String((await svc.AIExportConnectionSemanticsYAML(connectionId)) || '');
};

export const importConnectionSemanticsYAML = async (
  connectionId: string,
  yamlText: string,
): Promise<AISemanticCatalog> => {
  const svc = getService();
  if (typeof svc?.AIImportConnectionSemanticsYAML !== 'function') {
    throw new Error('AIImportConnectionSemanticsYAML unavailable');
  }
  const saved = parseSemanticCatalog(await svc.AIImportConnectionSemanticsYAML(connectionId, yamlText));
  notifyPhase5Change();
  return saved;
};

export const distillConnectionSemantics = async (
  connectionId: string,
  samples: AIQuerySample[],
): Promise<AIDistillResult> => {
  const svc = getService();
  if (typeof svc?.AIDistillConnectionSemantics !== 'function') {
    throw new Error('AIDistillConnectionSemantics unavailable');
  }
  const raw = (await svc.AIDistillConnectionSemantics(connectionId, samples)) as Record<string, unknown>;
  notifyPhase5Change();
  return {
    addedGoldenQueries: Number(raw?.addedGoldenQueries || 0),
    addedImplicitJoins: Number(raw?.addedImplicitJoins || 0),
    catalog: parseSemanticCatalog(raw?.catalog),
  };
};

export const scanCodebaseSemantics = async (
  connectionId: string,
  codebasePath: string,
): Promise<AISemanticCatalog> => {
  const svc = getService();
  if (typeof svc?.AIScanCodebaseSemantics !== 'function') throw new Error('AIScanCodebaseSemantics unavailable');
  const saved = parseSemanticCatalog(await svc.AIScanCodebaseSemantics(connectionId, codebasePath));
  notifyPhase5Change();
  return saved;
};

export const canRecallDatabaseSchema = (): boolean => typeof getService()?.AIRecallDatabaseSchema === 'function';

export const recallDatabaseSchema = async (request: {
  connectionId?: string;
  query: string;
  topK?: number;
  maxNeighbors?: number;
  tables: AISchemaRecallTableDoc[];
}): Promise<AISchemaRecallResult> => {
  const svc = getService();
  if (typeof svc?.AIRecallDatabaseSchema !== 'function') throw new Error('AIRecallDatabaseSchema unavailable');
  const raw = (await svc.AIRecallDatabaseSchema(request)) as Record<string, unknown>;
  return {
    engine: String(raw?.engine || 'sqlite_fts5'),
    totalIndexed: Number(raw?.totalIndexed || 0),
    tables: Array.isArray(raw?.tables) ? (raw.tables as AIRecalledTable[]) : [],
  };
};
