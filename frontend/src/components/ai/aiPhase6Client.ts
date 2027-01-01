import { waitForAIService } from './aiSettingsModalConfig';

export interface AIModelRoutingSettings {
  enabled: boolean;
  autoRouteOneShot: boolean;
  autoRouteChat: boolean;
  fastProviderId?: string;
  fastModel?: string;
  reasoningProviderId?: string;
  reasoningModel?: string;
}

export interface AISQLArenaCandidateInput {
  providerId: string;
  model?: string;
}

export interface AISQLArenaRequest {
  connectionId?: string;
  environmentType?: string;
  dbName?: string;
  dialect?: string;
  question: string;
  schemaHint?: string;
  candidates: AISQLArenaCandidateInput[];
  executeReadOnly: boolean;
}

export interface AISQLArenaCandidateResult {
  providerId: string;
  providerName: string;
  model: string;
  status: 'succeeded' | 'blocked' | 'error' | string;
  error?: string;
  sql?: string;
  latencyMs: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  readOnlyVerified: boolean;
  executionSucceeded: boolean;
  executionError?: string;
  rowsReturned: number;
}

export interface AISQLArenaReport {
  question: string;
  connectionId?: string;
  dialect: string;
  recommendedWinner?: string;
  results: AISQLArenaCandidateResult[];
}

export interface AINotebookCell {
  index: number;
  kind: 'markdown' | 'sql' | 'script' | 'result' | string;
  title: string;
  content: string;
  toolName?: string;
}

export interface AISessionNotebook {
  sessionId: string;
  title: string;
  generatedAt: string;
  connectionId?: string;
  pinnedRules?: string[];
  sqlQueries: string[];
  cells: AINotebookCell[];
  markdown: string;
}

export interface AIHealthPatrolSettings {
  enabled: boolean;
  intervalMinutes: number;
  connectionIds: string[];
  slowSessionThresholdMs: number;
}

export interface AIHealthPatrolFinding {
  severity: 'info' | 'warning' | 'critical' | string;
  category: string;
  title: string;
  detail: string;
}

export interface AIHealthPatrolReport {
  id: string;
  timestamp: number;
  connectionId: string;
  connectionName: string;
  dialect?: string;
  status: 'healthy' | 'warning' | 'critical' | 'skipped' | string;
  activeSessions: number;
  slowSessions: number;
  activeBlockers: number;
  tableCount: number;
  findings: AIHealthPatrolFinding[];
  summary: string;
}

interface Phase6Bridge {
  AIGetModelRoutingSettings?: () => Promise<unknown>;
  AISaveModelRoutingSettings?: (settings: AIModelRoutingSettings) => Promise<unknown>;
  AIRunSQLModelArena?: (request: AISQLArenaRequest) => Promise<unknown>;
  AIBuildSessionNotebook?: (sessionId: string, title: string) => Promise<unknown>;
  AIGetHealthPatrolSettings?: () => Promise<unknown>;
  AISaveHealthPatrolSettings?: (settings: AIHealthPatrolSettings) => Promise<unknown>;
  AIRunDatabaseHealthPatrol?: (connectionId: string) => Promise<unknown>;
  AIGetHealthPatrolReports?: (connectionId: string) => Promise<unknown>;
}

const requireBridge = async (): Promise<Phase6Bridge> => {
  const svc = (await waitForAIService()) as Phase6Bridge | undefined;
  if (!svc) {
    throw new Error('AI Service is unavailable');
  }
  return svc;
};

export const normalizeModelRoutingSettings = (raw: unknown): AIModelRoutingSettings => {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    enabled: Boolean(obj.enabled),
    autoRouteOneShot: obj.autoRouteOneShot !== false,
    autoRouteChat: Boolean(obj.autoRouteChat),
    fastProviderId: typeof obj.fastProviderId === 'string' ? obj.fastProviderId : '',
    fastModel: typeof obj.fastModel === 'string' ? obj.fastModel : '',
    reasoningProviderId: typeof obj.reasoningProviderId === 'string' ? obj.reasoningProviderId : '',
    reasoningModel: typeof obj.reasoningModel === 'string' ? obj.reasoningModel : '',
  };
};

export const readModelRoutingSettings = async (): Promise<AIModelRoutingSettings> => {
  const svc = await requireBridge();
  if (typeof svc.AIGetModelRoutingSettings !== 'function') {
    return normalizeModelRoutingSettings({});
  }
  return normalizeModelRoutingSettings(await svc.AIGetModelRoutingSettings());
};

export const saveModelRoutingSettings = async (
  settings: AIModelRoutingSettings,
): Promise<AIModelRoutingSettings> => {
  const svc = await requireBridge();
  if (typeof svc.AISaveModelRoutingSettings !== 'function') {
    throw new Error('AISaveModelRoutingSettings is unavailable');
  }
  return normalizeModelRoutingSettings(await svc.AISaveModelRoutingSettings(settings));
};

export const runSQLModelArena = async (request: AISQLArenaRequest): Promise<AISQLArenaReport> => {
  const svc = await requireBridge();
  if (typeof svc.AIRunSQLModelArena !== 'function') {
    throw new Error('AIRunSQLModelArena is unavailable');
  }
  const raw = (await svc.AIRunSQLModelArena(request)) as Record<string, unknown> | null;
  const results = Array.isArray(raw?.results) ? (raw?.results as AISQLArenaCandidateResult[]) : [];
  return {
    question: String(raw?.question || request.question),
    connectionId: typeof raw?.connectionId === 'string' ? raw.connectionId : request.connectionId,
    dialect: String(raw?.dialect || request.dialect || 'mysql'),
    recommendedWinner: typeof raw?.recommendedWinner === 'string' ? raw.recommendedWinner : '',
    results,
  };
};

export const buildSessionNotebook = async (
  sessionId: string,
  title = '',
): Promise<AISessionNotebook> => {
  const svc = await requireBridge();
  if (typeof svc.AIBuildSessionNotebook !== 'function') {
    throw new Error('AIBuildSessionNotebook is unavailable');
  }
  const raw = (await svc.AIBuildSessionNotebook(sessionId, title)) as Record<string, unknown> | null;
  return {
    sessionId: String(raw?.sessionId || sessionId),
    title: String(raw?.title || title || 'GoNavi AI Data Notebook'),
    generatedAt: String(raw?.generatedAt || new Date().toISOString()),
    connectionId: typeof raw?.connectionId === 'string' ? raw.connectionId : '',
    pinnedRules: Array.isArray(raw?.pinnedRules) ? raw.pinnedRules.map(String) : [],
    sqlQueries: Array.isArray(raw?.sqlQueries) ? raw.sqlQueries.map(String) : [],
    cells: Array.isArray(raw?.cells) ? (raw.cells as AINotebookCell[]) : [],
    markdown: String(raw?.markdown || ''),
  };
};

export const normalizeHealthPatrolSettings = (raw: unknown): AIHealthPatrolSettings => {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const interval = Number(obj.intervalMinutes);
  const slowMs = Number(obj.slowSessionThresholdMs);
  return {
    enabled: Boolean(obj.enabled),
    intervalMinutes: Number.isFinite(interval) && interval >= 15 ? Math.min(1440, Math.round(interval)) : 60,
    connectionIds: Array.isArray(obj.connectionIds) ? obj.connectionIds.map(String).filter(Boolean) : [],
    slowSessionThresholdMs: Number.isFinite(slowMs) && slowMs > 0 ? Math.round(slowMs) : 3000,
  };
};

export const readHealthPatrolSettings = async (): Promise<AIHealthPatrolSettings> => {
  const svc = await requireBridge();
  if (typeof svc.AIGetHealthPatrolSettings !== 'function') {
    return normalizeHealthPatrolSettings({});
  }
  return normalizeHealthPatrolSettings(await svc.AIGetHealthPatrolSettings());
};

export const saveHealthPatrolSettings = async (
  settings: AIHealthPatrolSettings,
): Promise<AIHealthPatrolSettings> => {
  const svc = await requireBridge();
  if (typeof svc.AISaveHealthPatrolSettings !== 'function') {
    throw new Error('AISaveHealthPatrolSettings is unavailable');
  }
  return normalizeHealthPatrolSettings(await svc.AISaveHealthPatrolSettings(settings));
};

export const runDatabaseHealthPatrol = async (connectionId = ''): Promise<AIHealthPatrolReport[]> => {
  const svc = await requireBridge();
  if (typeof svc.AIRunDatabaseHealthPatrol !== 'function') {
    throw new Error('AIRunDatabaseHealthPatrol is unavailable');
  }
  const raw = await svc.AIRunDatabaseHealthPatrol(connectionId);
  return Array.isArray(raw) ? (raw as AIHealthPatrolReport[]) : [];
};

export const readHealthPatrolReports = async (connectionId = ''): Promise<AIHealthPatrolReport[]> => {
  const svc = await requireBridge();
  if (typeof svc.AIGetHealthPatrolReports !== 'function') {
    return [];
  }
  const raw = await svc.AIGetHealthPatrolReports(connectionId);
  return Array.isArray(raw) ? (raw as AIHealthPatrolReport[]) : [];
};
