import {
  PluginList, PluginInspect, PluginInstall, PluginReplace, PluginSetEnabled, PluginRemove,
  PluginInvoke, PluginOpenWindow, PluginRuntimeInfo as PluginRuntimeInfoBinding,
  PluginRemoteInspect, PluginRemoteInstall, PluginRemoteCancelInspection,
  PluginRunConnectionAction, PluginUpdateWindowPreferences,
} from '../../wailsjs/go/app/App';
import { pluginResult, ignoreResult } from './apiResult';
import { decodeStatuses, decodeStatus, decodeInspection, decodeRuntime, decodeRemoteInspection } from './decode';
import { boundedJSON } from './jsonBoundary';
import type { JSONValue, PluginRuntimeInfo, PluginStatus } from './types';

let listInFlight: Promise<PluginStatus[]> | null = null;
let runtimeInfoInFlight: Promise<PluginRuntimeInfo> | null = null;

const clearAfterCurrentTask = (clear: () => void): void => {
  if (typeof queueMicrotask === 'function') {
    queueMicrotask(clear);
    return;
  }
  Promise.resolve().then(clear);
};

const listPlugins = (): Promise<PluginStatus[]> => {
  if (!listInFlight) {
    const request = pluginResult(PluginList(), decodeStatuses).finally(() => {
      if (listInFlight === request) listInFlight = null;
    });
    listInFlight = request;
    // Only coalesce duplicate reads issued in the same startup task. A hung
    // request must not block later focus refreshes or lifecycle polling.
    clearAfterCurrentTask(() => {
      if (listInFlight === request) listInFlight = null;
    });
  }
  return listInFlight;
};

const loadRuntimeInfo = (): Promise<PluginRuntimeInfo> => {
  if (!runtimeInfoInFlight) {
    const request = pluginResult(PluginRuntimeInfoBinding(), decodeRuntime).finally(() => {
      if (runtimeInfoInFlight === request) runtimeInfoInFlight = null;
    });
    runtimeInfoInFlight = request;
    clearAfterCurrentTask(() => {
      if (runtimeInfoInFlight === request) runtimeInfoInFlight = null;
    });
  }
  return runtimeInfoInFlight;
};

// The generated module is the only host transport. No window.go reflection or mock production fallback.
export const pluginAPI = {
  list: listPlugins,
  runtimeInfo: loadRuntimeInfo,
  inspect: (path: string) => pluginResult(PluginInspect(path), decodeInspection),
  install: (path: string, digest: string, trusted: boolean) => pluginResult(PluginInstall(path, digest, trusted), decodeStatus),
  replace: (path: string, digest: string, trusted: boolean) => pluginResult(PluginReplace(path, digest, trusted), decodeStatus),
  remoteInspect: (spec: string) => pluginResult(PluginRemoteInspect(spec), decodeRemoteInspection),
  remoteInstall: (digest: string, trusted: boolean, approvalToken: string) => pluginResult(PluginRemoteInstall(digest, trusted, approvalToken), decodeStatus),
  remoteCancelInspection: (approvalToken: string) => pluginResult(PluginRemoteCancelInspection(approvalToken), ignoreResult),
  setEnabled: (id: string, enabled: boolean) => pluginResult(PluginSetEnabled(id, enabled), decodeStatus),
  remove: (id: string, purge: boolean) => pluginResult(PluginRemove(id, purge), ignoreResult),
  invoke: (id: string, command: string, args: JSONValue) => pluginResult(PluginInvoke(id, command, JSON.stringify(boundedJSON(args))), (data) => boundedJSON(data ?? null)),
  updateWindowPreferences: (json: string) => pluginResult(PluginUpdateWindowPreferences(json), ignoreResult),
  openWindow: (id: string, locale: string, theme: string) => pluginResult(PluginOpenWindow(id, locale, theme), ignoreResult),
  runConnectionAction: (pluginID: string, actionID: string, connectionID: string, database: string, collection: string) => pluginResult(
    PluginRunConnectionAction(pluginID, actionID, connectionID, database, collection),
    (data) => data as JSONValue,
  ),
};
