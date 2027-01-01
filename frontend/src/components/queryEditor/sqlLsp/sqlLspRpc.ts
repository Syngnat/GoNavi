import { invokeAppMethodDynamic } from '../../../utils/webRpc';
import type {
  SqlLspAnalyzeRequest,
  SqlLspAnalyzeResponse,
  SqlLspCompleteRequest,
  SqlLspCompleteResponse,
  SqlLspDefinitionResponse,
  SqlLspHoverResponse,
  SqlLspPositionRequest,
  SqlLspRenameRequest,
  SqlLspRenameResponse,
  SqlLspSelectionRangeRequest,
  SqlLspSelectionRangeResponse,
} from './sqlLspTypes';

interface SqlLspQueryResult<T> {
  success?: boolean;
  message?: string;
  data?: T;
}

interface SqlLspWailsApp {
  SQLAnalyze?: (req: SqlLspAnalyzeRequest) => Promise<SqlLspQueryResult<SqlLspAnalyzeResponse>>;
  SQLComplete?: (req: SqlLspCompleteRequest) => Promise<SqlLspQueryResult<SqlLspCompleteResponse>>;
  SQLDefinition?: (req: SqlLspPositionRequest) => Promise<SqlLspQueryResult<SqlLspDefinitionResponse>>;
  SQLHover?: (req: SqlLspPositionRequest) => Promise<SqlLspQueryResult<SqlLspHoverResponse>>;
  SQLRename?: (req: SqlLspRenameRequest) => Promise<SqlLspQueryResult<SqlLspRenameResponse>>;
  SQLSelectionRange?: (req: SqlLspSelectionRangeRequest) => Promise<SqlLspQueryResult<SqlLspSelectionRangeResponse>>;
}

type GlobalWithGoApp = typeof globalThis & {
  go?: { app?: { App?: SqlLspWailsApp } };
};

const invokeSqlLspMethod = async <T>(
  method: keyof SqlLspWailsApp,
  arg: unknown,
): Promise<T | null> => {
  try {
    const webCall = invokeAppMethodDynamic<SqlLspQueryResult<T>>(method, [arg]);
    let res: SqlLspQueryResult<T> | undefined;
    if (webCall) {
      res = await webCall;
    } else {
      const app = (globalThis as GlobalWithGoApp).go?.app?.App;
      const fn = app?.[method] as ((payload: unknown) => Promise<SqlLspQueryResult<T>>) | undefined;
      if (typeof fn !== 'function') {
        return null;
      }
      res = await fn(arg);
    }
    if (!res || res.success !== true || res.data === undefined || res.data === null) {
      return null;
    }
    return res.data;
  } catch {
    return null;
  }
};

export const sqlLspAnalyze = (req: SqlLspAnalyzeRequest): Promise<SqlLspAnalyzeResponse | null> =>
  invokeSqlLspMethod<SqlLspAnalyzeResponse>('SQLAnalyze', req);

export const sqlLspComplete = (req: SqlLspCompleteRequest): Promise<SqlLspCompleteResponse | null> =>
  invokeSqlLspMethod<SqlLspCompleteResponse>('SQLComplete', req);

export const sqlLspDefinition = (req: SqlLspPositionRequest): Promise<SqlLspDefinitionResponse | null> =>
  invokeSqlLspMethod<SqlLspDefinitionResponse>('SQLDefinition', req);

export const sqlLspHover = (req: SqlLspPositionRequest): Promise<SqlLspHoverResponse | null> =>
  invokeSqlLspMethod<SqlLspHoverResponse>('SQLHover', req);

export const sqlLspRename = (req: SqlLspRenameRequest): Promise<SqlLspRenameResponse | null> =>
  invokeSqlLspMethod<SqlLspRenameResponse>('SQLRename', req);

export const sqlLspSelectionRange = (
  req: SqlLspSelectionRangeRequest,
): Promise<SqlLspSelectionRangeResponse | null> =>
  invokeSqlLspMethod<SqlLspSelectionRangeResponse>('SQLSelectionRange', req);
