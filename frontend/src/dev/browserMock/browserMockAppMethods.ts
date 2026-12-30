import { resolveBrandIconRemoteSrc } from '../../brand/brandIcons';
import {
    cloneBrowserMockValue, duplicateBrowserMockConnection,
} from '../../utils/browserMockConnections';
import { t } from '../../i18n';
import type { ConnectionEnvironmentType } from '../../typeDefs/connectionTypes';

export interface CreateBrowserMockAppMethodsInput {
    mockConnections: any[];
    mockConnectionSidebarLayoutRef: { current: any; };
    mockConnectionSecrets: Map<string, any>;
    saveMockConnection: (input: any) => { id: string; name: string; environmentType: ConnectionEnvironmentType; config: any; includeDatabases: any; includeDatabasePatterns: any; excludeDatabasePatterns: any; includeRedisDatabases: any; schemaVisibilityByDatabase: any; iconType: any; iconColor: any; hasPrimaryPassword: boolean; hasSSHPassword: boolean; hasSSHKeyPassphrase: boolean; hasProxyPassword: boolean; hasHttpTunnelPassword: boolean; hasMySQLReplicaPassword: boolean; hasMongoReplicaPassword: boolean; hasRedisSentinelPassword: boolean; hasOpaqueURI: boolean; hasOpaqueDSN: boolean; };
    updateMockConnectionVisibility: (input: any) => any;
    mockQueryTables: { table_name: string; table_comment: string; }[];
    mockQueryColumns: { tableName: string; name: string; type: string; comment: string; }[];
    mockSavedQueries: any[];
    mockSavedQueryGroups: any[];
    saveMockQuery: (input: any) => { id: string; name: string; sql: string; connectionId: string; dbName: string; createdAt: number; connectionFingerprint: any; fingerprintVersion: any; bindingStatus: any; originalConnectionId: any; };
    mockDataRootInfoRef: { current: any; };
    saveMockSavedQueryGroup: (input: any) => { id: string; name: string; parentGroupId: string | undefined; queryIds: string[]; childOrder: string[]; };
    uniqueMockStringArray: (value: unknown) => string[];
    deleteMockSavedQueryGroup: (id: string) => void;
    buildMockUpdateInfo: () => { hasUpdate: boolean; channel: "latest" | "dev"; currentVersion: string; latestVersion: string; releaseName: string; releasePublishedAt: string; releaseNotesUrl: string; releaseNotes: string; };
    mockUpdateChannelRef: { current: "latest" | "dev"; };
    mockGlobalProxyRef: { current: any; };
    mockDownloadSourceRef: { current: "aliyun" | "bero" | "github"; };
    saveMockGlobalProxy: (input: any) => any;
}

export const createBrowserMockAppMethods = ({
    mockConnections, mockConnectionSidebarLayoutRef, mockConnectionSecrets, saveMockConnection,
    updateMockConnectionVisibility, mockQueryTables, mockQueryColumns, mockSavedQueries,
    mockSavedQueryGroups, saveMockQuery, mockDataRootInfoRef, saveMockSavedQueryGroup,
    uniqueMockStringArray, deleteMockSavedQueryGroup, buildMockUpdateInfo, mockUpdateChannelRef,
    mockGlobalProxyRef, mockDownloadSourceRef, saveMockGlobalProxy,
}: CreateBrowserMockAppMethodsInput) => {
    const mockAppMethods = {
        CheckUpdate: async () => ({ success: false }),
        DownloadUpdate: async () => ({ success: false }),
        StartUpdateDownload: async () => ({ success: false, message: 'Browser mock does not provide an update package' }),
        GetUpdateDownloadTask: async () => ({ success: true, data: { task: null } }),
        SetLanguage: async () => null,
        // The native backend downloads, verifies, and caches these immutable
        // assets. Browser/Playwright harnesses have no Go backend, so point
        // image elements at the same origin instead of showing one fallback
        // glyph for the remotely hosted choices.
        GetBrandIconDataURL: async (id: string) => resolveBrandIconRemoteSrc(id),
        GetSavedConnections: async () => cloneBrowserMockValue(mockConnections),
        BootstrapConnectionSidebarLayout: async (input: any) => {
            if (
                !mockConnectionSidebarLayoutRef.current.initialized
                && Array.isArray(input?.connectionTags)
                && input.connectionTags.length > 0
            ) {
                mockConnectionSidebarLayoutRef.current = {
                    initialized: true,
                    revision: 1,
                    connectionTags: cloneBrowserMockValue(input.connectionTags),
                    sidebarRootOrder: cloneBrowserMockValue(input.sidebarRootOrder || []),
                    rootSortMode: 'manual',
                    rootConnectionSortMode: input?.rootConnectionSortMode === 'manual' || input?.rootConnectionSortMode === 'name' ? input.rootConnectionSortMode : 'createdAt',
                };
            }
            return cloneBrowserMockValue(mockConnectionSidebarLayoutRef.current);
        },
        SaveConnectionSidebarLayout: async (input: any) => {
            if (Number(input?.expectedRevision) !== Number(mockConnectionSidebarLayoutRef.current.revision)) {
                return {
                    conflict: true,
                    layout: cloneBrowserMockValue(mockConnectionSidebarLayoutRef.current),
                };
            }
            const layout = input?.layout || {};
            mockConnectionSidebarLayoutRef.current = {
                initialized: true,
                revision: Number(mockConnectionSidebarLayoutRef.current.revision) + 1,
                connectionTags: cloneBrowserMockValue(layout.connectionTags || []),
                sidebarRootOrder: cloneBrowserMockValue(layout.sidebarRootOrder || []),
                rootSortMode: 'manual',
                rootConnectionSortMode: layout.rootConnectionSortMode === 'manual' || layout.rootConnectionSortMode === 'name' ? layout.rootConnectionSortMode : 'createdAt',
            };
            return {
                conflict: false,
                layout: cloneBrowserMockValue(mockConnectionSidebarLayoutRef.current),
            };
        },
        LoadConnectionSidebarLayout: async () => cloneBrowserMockValue(mockConnectionSidebarLayoutRef.current),
        GetEditableSavedConnection: async (id: string) => {
            const existing = mockConnections.find((item) => item.id === id);
            if (!existing) {
                throw new Error(`saved connection not found: ${id}`);
            }
            return cloneBrowserMockValue(existing);
        },
        RevealSavedConnectionPrimaryPassword: async (id: string) => {
            const existing = mockConnections.find((item) => item.id === id);
            if (!existing) {
                throw new Error(`saved connection not found: ${id}`);
            }
            const password = String(mockConnectionSecrets.get(id)?.password || '');
            if (!existing.hasPrimaryPassword || password === '') {
                throw new Error(`saved connection has no stored primary password: ${id}`);
            }
            return password;
        },
        ListInstalledFontFamilies: async () => ({ success: true, data: [] }),
        SaveConnection: async (input: any) => saveMockConnection(input),
        UpdateConnectionVisibility: async (input: any) => updateMockConnectionVisibility(input),
        DeleteConnection: async (id: string) => {
            const index = mockConnections.findIndex((item) => item.id === id);
            if (index >= 0) {
                mockConnections.splice(index, 1);
            }
            mockConnectionSecrets.delete(id);
            return null;
        },
        DeleteConnections: async (ids: string[]) => {
            const requested = new Set((Array.isArray(ids) ? ids : []).map((id) => String(id).trim()).filter(Boolean));
            for (let index = mockConnections.length - 1; index >= 0; index -= 1) {
                if (requested.has(String(mockConnections[index]?.id || ''))) {
                    mockConnectionSecrets.delete(mockConnections[index].id);
                    mockConnections.splice(index, 1);
                }
            }
            requested.forEach((id) => mockConnectionSecrets.delete(id));
            return null;
        },
        DuplicateConnection: async (id: string) => {
            const existing = mockConnections.find((item) => item.id === id);
            if (!existing) return null;
            const duplicated = duplicateBrowserMockConnection({
                existing,
                items: mockConnections,
                nextId: `mock-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            });
            mockConnections.push(duplicated);
            const existingSecrets = mockConnectionSecrets.get(id);
            if (existingSecrets) {
                mockConnectionSecrets.set(
                    duplicated.id,
                    cloneBrowserMockValue(existingSecrets),
                );
            }
            return cloneBrowserMockValue(duplicated);
        },
        ImportLegacyConnections: async (items: any[]) => items.map((item) => saveMockConnection(item)),
        OpenConnection: async () => null,
        CloseConnection: async () => null,
        GetDatabases: async () => [],
        GetTables: async () => [],
        GetTableData: async () => ({ columns: [], rows: [], total: 0 }),
        GetTableColumns: async () => [],
        DBGetDatabases: async () => ({ success: true, data: ['missav_bot'] }),
        DBGetTables: async () => ({ success: true, data: cloneBrowserMockValue(mockQueryTables) }),
        // 连接弹窗的驱动状态 / 连接测试：浏览器预览没有真实驱动与网络，
        // 统一返回「驱动可用 + 测试通过」，让建连流程可以走通。
        GetDriverStatusList: async () => ({ success: true, data: { drivers: [] } }),
        TestConnection: async () => ({ success: true, data: null }),
        TestConnectionWithProgress: async () => ({ success: true, data: null }),
        // 右侧对象信息面板（Navicat 格局）的浏览器预览数据。
        DBGetTableInfo: async (_config: any, dbName: string, _schemaName: string, tableName: string) => {
            const matched = mockQueryTables.find((table) => table.table_name === String(tableName || '').trim());
            if (!matched) {
                return { success: false, message: `table ${tableName} not found` };
            }
            return {
                success: true,
                data: {
                    engine: 'InnoDB',
                    comment: matched.table_comment,
                    collation: 'utf8mb4_general_ci',
                    rowFormat: 'Dynamic',
                    rows: 1024,
                    dataLength: 262144,
                    indexLength: 131072,
                    autoIncrement: '2049',
                    createTime: '2024-05-01 10:00:00',
                    updateTime: '2026-10-01 08:30:00',
                },
            };
        },
        DBShowCreateTable: async (_config: any, dbName: string, tableName: string) => ({
            success: true,
            data: `CREATE TABLE \`${dbName || 'missav_bot'}\`.\`${String(tableName || 'table').replace(/`/g, '')}\` (\n  \`id\` bigint NOT NULL AUTO_INCREMENT COMMENT 'primary key',\n  PRIMARY KEY (\`id\`)\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci COMMENT='browser mock';`,
        }),
        CopyView: async (_config: any, _dbName: string, _schemaName: string, viewName: string) => ({
            success: true,
            data: `${String(viewName || 'view').replace(/[_.]/g, '_')}_copy1`,
        }),
        DataSyncCapability: async (sourceConfig: any, targetConfig: any) => {
            const sourceType = String(sourceConfig?.type || sourceConfig?.driver || '').trim().toLowerCase();
            const targetType = String(targetConfig?.type || targetConfig?.driver || '').trim().toLowerCase();
            const canExecute = sourceType !== '' && targetType !== '';
            return {
                sourceType,
                targetType,
                sourceModel: 'custom',
                targetModel: 'custom',
                planner: canExecute ? 'browser-mock-existing-target' : '',
                supportLevel: canExecute ? 'partial' : 'unsupported',
                canExecute,
                supportsAutoCreate: false,
                supportsAutoAddColumns: false,
                requiresExistingTarget: true,
            };
        },
        DBGetAllColumns: async () => ({ success: true, data: cloneBrowserMockValue(mockQueryColumns) }),
        DBGetDatabaseForeignKeys: async () => ({ success: true, data: {} }),
        DBGetDatabaseErSnapshot: async (_config: any, dbName: string, schemaName = '') => ({
            success: true,
            data: {
                database: dbName,
                schema: schemaName,
                tables: [],
                totalTableCount: 0,
            },
        }),
        ExportImageFile: async (defaultName: string) => ({
            success: true,
            data: { fileName: `${defaultName || 'er-diagram'}.png` },
        }),
        DBGetColumns: async (_config: any, _dbName: string, tableName: string) => ({
            success: true,
            data: cloneBrowserMockValue(
                mockQueryColumns
                    .filter((column) => String(column.tableName || '').toLowerCase() === String(tableName || '').toLowerCase())
                    .map(({ tableName: _tableName, ...column }) => column),
            ),
        }),
        DBQuery: async () => ({ success: true, data: [], columns: [] }),
        DBQueryAudited: async () => ({ success: true, data: { affectedRows: 1 }, queryId: `query-${Date.now()}` }),
        ExecuteQuery: async () => ({ columns: [], rows: [], time: 0 }),
        GetSQLAuditEvents: async (filter: any) => ({
            success: true,
            data: {
                items: [],
                total: 0,
                page: Number(filter?.page) || 1,
                pageSize: Number(filter?.pageSize) || 50,
                summary: { totalEvents: 0, successCount: 0, errorCount: 0, transactionCount: 0 },
            },
        }),
        GetSQLAuditHealth: async () => ({
            success: true,
            data: {
                status: 'healthy',
                captureEnabled: true,
                captureMode: 'redacted',
                droppedEvents: 0,
                firstFailureAt: 0,
                lastFailureAt: 0,
                lastSuccessAt: 0,
                lastError: '',
            },
        }),
        GetSQLAuditSettings: async () => ({ success: true, data: { enabled: true, captureMode: 'redacted', retentionDays: 30, maxRecords: 100000 } }),
        UpdateSQLAuditSettings: async () => ({ success: true }),
        VerifySQLAuditIntegrity: async () => ({
            success: true,
            data: { valid: true, weakValidation: true, partialChain: false, truncatedPrefix: false, checkedRecords: 0 },
        }),
        BuildSQLAuditExport: async (_filter: any, format: string) => ({
            success: true,
            data: {
                fileName: `gonavi-sql-audit.${format === 'csv' ? 'csv' : 'json'}`,
                mimeType: format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json',
                content: format === 'csv' ? '' : '[]',
            },
        }),
        ExportSQLAuditFile: async (_filter: any, format: string) => ({ success: true, data: { filePath: `gonavi-sql-audit.${format}` } }),
        ClearSQLAuditEvents: async () => ({ success: true }),
        GetSavedQueries: async () => cloneBrowserMockValue(mockSavedQueries),
        GetSavedQueryGroups: async () => cloneBrowserMockValue(mockSavedQueryGroups),
        SaveQuery: async (input: any) => saveMockQuery(input),
        RenameSavedQuery: async (id: string, name: string) => {
            const existing = mockSavedQueries.find((item) => item.id === id);
            if (!existing) throw new Error('saved query not found');
            return saveMockQuery({
                ...existing,
                name: String(name || '').trim(),
            });
        },
        RevealSavedQueryInFolder: async (id: string) => {
            const existing = mockSavedQueries.find((item) => item.id === id);
            if (!existing) {
                return {
                    success: false,
                    message: t('app.data_root.saved_query_directory.backend.error.query_not_found', { id }),
                };
            }
            const path = `${mockDataRootInfoRef.current.savedQueryDirectory}/${id}.sql`;
            return {
                success: true,
                message: t('app.data_root.saved_query_directory.backend.message.revealed', { path }),
                data: { path },
            };
        },
        SaveSavedQueryGroup: async (input: any) => saveMockSavedQueryGroup(input),
        ImportSavedQueries: async (payload: any) => {
            const items = Array.isArray(payload) ? payload : payload?.queries;
            (Array.isArray(items) ? items : []).forEach((item) => saveMockQuery(item));
            const groups: unknown[] = Array.isArray(payload?.groups) ? payload.groups : [];
            groups.forEach((group) => saveMockSavedQueryGroup(group));
            return cloneBrowserMockValue(mockSavedQueries);
        },
        DeleteQuery: async (id: string) => {
            const index = mockSavedQueries.findIndex((item) => item.id === id);
            if (index >= 0) {
                mockSavedQueries.splice(index, 1);
            }
            mockSavedQueryGroups.forEach((group) => {
                group.queryIds = uniqueMockStringArray(group.queryIds).filter((queryId) => queryId !== id);
                group.childOrder = uniqueMockStringArray(group.childOrder)
                    .filter((token) => token !== `query:${id}`);
            });
            return null;
        },
        DeleteSavedQueryGroup: async (id: string) => {
            deleteMockSavedQueryGroup(id);
            return null;
        },
        MoveSavedQueryToGroup: async (queryId: string, groupId: string) => {
            if (!mockSavedQueries.some((query) => query.id === queryId)) {
                throw new Error('saved query not found');
            }
            const target = groupId ? mockSavedQueryGroups.find((group) => group.id === groupId) : null;
            if (groupId && !target) {
                throw new Error('saved query group not found');
            }
            mockSavedQueryGroups.forEach((group) => {
                group.queryIds = uniqueMockStringArray(group.queryIds).filter((id) => id !== queryId);
                group.childOrder = uniqueMockStringArray(group.childOrder)
                    .filter((token) => token !== `query:${queryId}`);
            });
            if (target) {
                target.queryIds = uniqueMockStringArray([...(target.queryIds || []), queryId]);
                target.childOrder = uniqueMockStringArray([...(target.childOrder || []), `query:${queryId}`]);
            }
            return null;
        },
        MoveSavedQueryGroup: async (groupId: string, parentGroupId: string) => {
            const target = mockSavedQueryGroups.find((group) => group.id === groupId);
            if (!target) throw new Error('saved query group not found');
            if (parentGroupId && !mockSavedQueryGroups.some((group) => group.id === parentGroupId)) {
                throw new Error('saved query parent group not found');
            }
            mockSavedQueryGroups.forEach((group) => {
                group.childOrder = uniqueMockStringArray(group.childOrder)
                    .filter((token) => token !== `group:${groupId}`);
            });
            target.parentGroupId = parentGroupId || undefined;
            if (parentGroupId) {
                const parent = mockSavedQueryGroups.find((group) => group.id === parentGroupId);
                parent.childOrder = uniqueMockStringArray([...(parent.childOrder || []), `group:${groupId}`]);
            }
            return null;
        },
        RebindSavedQuery: async (id: string, connectionId: string) => {
            const existing = mockSavedQueries.find((item) => item.id === id);
            if (!existing) throw new Error('saved query not found');
            return saveMockQuery({
                ...existing,
                connectionId,
                originalConnectionId: existing.originalConnectionId || existing.connectionId,
                bindingStatus: 'active',
            });
        },
        GetAppInfo: async () => ({ success: true, data: { version: '0.0.0', author: 'GoNavi' } }),
        GetDataRootDirectoryInfo: async () => ({ success: true, data: cloneBrowserMockValue(mockDataRootInfoRef.current) }),
        CheckForUpdates: async () => ({
            success: true,
            data: buildMockUpdateInfo(),
        }),
        CheckForUpdatesSilently: async () => ({
            success: true,
            data: buildMockUpdateInfo(),
        }),
        GetUpdateChannel: async () => ({ success: true, data: { channel: mockUpdateChannelRef.current } }),
        OpenDownloadedUpdateDirectory: async () => ({ success: false }),
        OpenDriverDownloadDirectory: async (path: string) => ({ success: true, data: { path } }),
        OpenDataRootDirectory: async () => ({ success: true }),
        OpenLogDirectory: async () => ({ success: true }),
        OpenSavedQueryDirectory: async () => ({ success: true }),
        SelectSQLDirectory: async (currentPath: string) => ({ success: false, message: currentPath ? '已取消' : '已取消' }),
        ListSQLDirectory: async () => ({ success: true, data: [] }),
        ReadSQLFile: async () => ({ success: false, message: '已取消' }),
        ReadAppLogTail: async (lineLimit: number, keyword: string) => {
            const allLines = [
                '2026/06/09 10:10:00.000000 [INFO] 应用启动完成',
                '2026/06/09 10:10:05.000000 [WARN] MCP mock service slow start',
                '2026/06/09 10:10:09.000000 [ERROR] MySQL mock dial failed: connect timeout',
            ];
            const normalizedKeyword = String(keyword || '').trim().toLowerCase();
            const filtered = normalizedKeyword
                ? allLines.filter((line) => line.toLowerCase().includes(normalizedKeyword))
                : allLines;
            const safeLimit = Math.max(1, Math.min(Number(lineLimit) || 80, 200));
            const visibleLines = filtered.slice(-safeLimit);
            return {
                success: true,
                data: {
                    logPath: 'C:/Users/mock/.GoNavi/Logs/gonavi.log',
                    keyword: String(keyword || ''),
                    requestedLineLimit: safeLimit,
                    returnedLineCount: visibleLines.length,
                    fileWindowTruncated: false,
                    matchedLinesTruncated: filtered.length > visibleLines.length,
                    levelBreakdown: {
                        INFO: visibleLines.filter((line) => line.includes('[INFO]')).length,
                        WARN: visibleLines.filter((line) => line.includes('[WARN]')).length,
                        ERROR: visibleLines.filter((line) => line.includes('[ERROR]')).length,
                        OTHER: visibleLines.filter((line) => !/\[(INFO|WARN|ERROR)\]/.test(line)).length,
                    },
                    lines: visibleLines,
                },
            };
        },
        CreateSQLFile: async (_directoryPath: string, _name: string) => ({ success: true, data: { filePath: '', name: _name } }),
        CreateSQLDirectory: async (directoryPath: string, name: string) => ({ success: true, data: { directoryPath: `${directoryPath}/${name}`, name } }),
        DeleteSQLFile: async (_filePath: string) => ({ success: true }),
        DeleteSQLDirectory: async (_directoryPath: string) => ({ success: true }),
        RenameSQLFile: async (_filePath: string, name: string) => ({ success: true, data: { filePath: _filePath, name } }),
        RenameSQLDirectory: async (directoryPath: string, name: string) => ({ success: true, data: { directoryPath: `${directoryPath.replace(/[\\/][^\\/]*$/, '')}/${name}`, name } }),
        WriteSQLFile: async (_filePath: string, _content: string) => ({ success: true }),
        ExportSQLFile: async (_defaultName: string, _content: string) => ({ success: false, message: t('app.browser_mock.export_sql_unsupported') }),
        InstallUpdateAndRestart: async (_closeAllWindowsInstancesConfirmed: boolean) => ({ success: false }),
        ImportConfigFile: async () => ({ success: false, message: '已取消' }),
        ImportConfigFileWithSource: async (_source?: string) => ({ success: false, message: '已取消' }),
        ImportConnectionsPayload: async (raw: string, _password?: string) => {
            try {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed)) {
                    return {
                        connections: parsed.map((item) => saveMockConnection(item)),
                        redisDbAliases: {},
                    };
                }
                if (parsed && typeof parsed === 'object' && Array.isArray(parsed.connections)) {
                    return {
                        connections: parsed.connections.map((item: unknown) => saveMockConnection(item)),
                        redisDbAliases: parsed.redisDbAliases && typeof parsed.redisDbAliases === 'object'
                            ? parsed.redisDbAliases
                            : {},
                    };
                }
            } catch {
                throw new Error(t('app.browser_mock.import_connection_package_unsupported'));
            }
            throw new Error(t('app.browser_mock.import_connection_package_unsupported'));
        },
        ExportConnectionsPackage: async (_options?: {
            includeSecrets?: boolean;
            filePassword?: string;
            redisDbAliases?: Record<string, Record<string, string>>;
        }) => ({ success: false, message: t('app.browser_mock.export_connection_package_unsupported') }),
        ExportConnectionsExcel: async () => ({ success: false, message: t('app.browser_mock.export_connection_package_unsupported') }),
        ExportConnectionsExcelPayload: async () => ({ success: false, message: t('app.browser_mock.export_connection_package_unsupported') }),
        ExportData: async () => ({ success: false }),
        GetGlobalProxyConfig: async () => ({ success: true, data: cloneBrowserMockValue(mockGlobalProxyRef.current) }),
        GetDownloadSourceConfig: async () => ({ source: mockDownloadSourceRef.current, manual: false }),
        SaveDownloadSourceConfig: async (source: string) => {
            const normalized = String(source || '').trim().toLowerCase();
            mockDownloadSourceRef.current = normalized === 'bero' || normalized === 'github' ? normalized : 'aliyun';
            return { source: mockDownloadSourceRef.current, manual: true };
        },
        ProbeDownloadSourceLatencies: async () => ({
            items: [
                { source: 'aliyun', host: '47.112.134.33', port: 8443, latencyMs: 28, reachable: true },
                { source: 'bero', host: 'origin-download.syngnat.top', port: 8443, latencyMs: 168, reachable: true },
                { source: 'github', host: 'github.com', port: 443, latencyMs: 95, reachable: true },
            ],
            fastestSource: 'aliyun',
            activeSource: mockDownloadSourceRef.current,
            autoSwitched: false,
            manual: false,
            checkedAt: new Date().toISOString(),
        }),
        ProbeAIProviderEndpointLatency: async (rawURL: string) => {
            let host = 'mock.ai.local';
            let port = 443;
            try {
                const parsed = new URL(String(rawURL || '').trim());
                host = parsed.hostname || host;
                port = parsed.port ? Number(parsed.port) : (parsed.protocol === 'http:' ? 80 : 443);
            } catch {
                return { source: 'ai-provider', latencyMs: -1, reachable: false, error: 'invalid target' };
            }
            return { source: 'ai-provider', host, port, latencyMs: 68, reachable: true, samples: 3, probedHost: host, viaProxy: false };
        },
        ForceProbeAIProviderEndpointLatency: async (rawURL: string) => {
            let host = 'mock.ai.local';
            let port = 443;
            try {
                const parsed = new URL(String(rawURL || '').trim());
                host = parsed.hostname || host;
                port = parsed.port ? Number(parsed.port) : (parsed.protocol === 'http:' ? 80 : 443);
            } catch {
                return { source: 'ai-provider', latencyMs: -1, reachable: false, error: 'invalid target' };
            }
            return { source: 'ai-provider', host, port, latencyMs: 64, reachable: true, samples: 3, probedHost: host, viaProxy: false };
        },
        SetUpdateChannel: async (channel: string) => {
            mockUpdateChannelRef.current = String(channel || '').trim().toLowerCase() === 'dev' ? 'dev' : 'latest';
            return { success: true, data: { channel: mockUpdateChannelRef.current } };
        },
        SaveGlobalProxy: async (input: any) => saveMockGlobalProxy(input),
        ImportLegacyGlobalProxy: async (input: any) => saveMockGlobalProxy(input),
        TestGlobalProxyConnection: async (input: any) => {
            const url = String(input?.url || 'https://api.github.com/').trim();
            return {
                success: true,
                message: t('app.proxy.backend.message.test_success', { status: 200, duration: 18, url }),
                data: {
                    url,
                    finalUrl: url,
                    statusCode: 200,
                    status: '200 OK',
                    durationMs: 18,
                    viaProxy: input?.proxy?.enabled === true,
                },
            };
        },
        SelectDataRootDirectory: async (currentPath: string) => ({ success: true, data: { ...mockDataRootInfoRef.current, path: currentPath || mockDataRootInfoRef.current.path } }),
        ApplyDataRootDirectory: async (path: string) => {
            const nextPath = String(path || mockDataRootInfoRef.current.defaultPath);
            mockDataRootInfoRef.current = {
                ...mockDataRootInfoRef.current,
                path: nextPath,
                driverPath: `${nextPath}/drivers`,
                isDefaultPath: nextPath === mockDataRootInfoRef.current.defaultPath,
            };
            return { success: true, message: t('app.data_root.message.updated'), data: cloneBrowserMockValue(mockDataRootInfoRef.current) };
        },
        SelectLogDirectory: async (currentPath: string) => ({
            success: true,
            data: { directory: currentPath || mockDataRootInfoRef.current.defaultLogDirectory },
        }),
        ApplyLogDirectory: async (path: string) => {
            const nextPath = String(path || mockDataRootInfoRef.current.defaultLogDirectory);
            mockDataRootInfoRef.current = {
                ...mockDataRootInfoRef.current,
                logDirectory: nextPath,
                logDirectorySource: nextPath === mockDataRootInfoRef.current.defaultLogDirectory ? 'default' : 'custom',
                logDirectoryRestartRequired: nextPath !== mockDataRootInfoRef.current.activeLogDirectory,
            };
            return {
                success: true,
                message: t('app.data_root.log_directory.message.updated'),
                data: cloneBrowserMockValue(mockDataRootInfoRef.current),
            };
        },
        SelectSavedQueryDirectory: async (currentPath: string) => ({
            success: true,
            data: { directory: currentPath || mockDataRootInfoRef.current.defaultSavedQueryDirectory },
        }),
        ApplySavedQueryDirectory: async (path: string) => {
            const nextPath = String(path || mockDataRootInfoRef.current.defaultSavedQueryDirectory);
            mockDataRootInfoRef.current = {
                ...mockDataRootInfoRef.current,
                savedQueryDirectory: nextPath,
                savedQueryDirectorySource: nextPath === mockDataRootInfoRef.current.defaultSavedQueryDirectory
                    ? 'default'
                    : 'custom',
            };
            return {
                success: true,
                message: t('app.data_root.saved_query_directory.message.updated'),
                data: cloneBrowserMockValue(mockDataRootInfoRef.current),
            };
        },

        // ─── 会话管理（sessionagent）浏览器 mock ───
        // 虚构 Codex/Claude 会话数据，支撑 Web 模式下的 UI 交互测试。
        SessionAgentListIntegrations: async () => ({
            success: true,
            data: [
                { kind: 'codex', dataDir: 'C:/mock/.codex', displayName: 'ChatGPT', addedAt: 1730000000 },
                { kind: 'claude', dataDir: 'C:/mock/.claude', displayName: 'Claude Code', addedAt: 1730000000 },
            ],
        }),
        SessionAgentProviders: async () => ({
            success: true,
            data: [
                { id: 'codex', name: 'ChatGPT' },
                { id: 'claude', name: 'Claude Code' },
            ],
        }),
        SessionAgentList: async (provider: string, search: string) => {
            const items = buildMockSessionAgentItems();
            const filtered = items.filter((item) => {
                if (provider && item.providerId !== provider) return false;
                if (!search) return true;
                const needle = String(search).toLowerCase();
                return [item.title, item.summary, item.firstMessage, item.projectDir, item.sessionId]
                    .some((field) => String(field).toLowerCase().includes(needle));
            });
            return { success: true, data: { items: filtered, total: filtered.length } };
        },
        SessionAgentDetail: async (provider: string, sourcePath: string) => {
            const item = buildMockSessionAgentItems().find((entry) => entry.sourcePath === sourcePath)
                ?? buildMockSessionAgentItems()[0];
            return { success: true, data: buildMockSessionAgentTranscript(item) };
        },
        SessionAgentReadPage: async () => ({ success: true, data: { messages: [] } }),
        SessionAgentBlockContent: async () => ({
            success: true,
            data: { text: '（mock）完整内容全文：这里是按需读取的大内容分页结果。'.repeat(6), totalLen: 240, truncated: false },
        }),
        SessionAgentExportMarkdown: async () => ({
            success: true,
            data: { markdown: '# 会话记录\n\n**用户**：哈喽\n\n**助手**：你好，有什么可以帮你？\n' },
        }),
        SessionAgentCopyResume: async (_provider: string, sessionId: string) => ({
            success: true,
            data: { command: `codex resume ${sessionId}` },
        }),
        SessionAgentDelete: async () => ({ success: true }),
        SessionAgentRevealPath: async () => ({ success: true, data: { path: 'C:/mock/.codex/sessions' } }),
        SessionAgentImageDataURL: async () => ({ success: true, data: { dataUrl: 'data:image/png;base64,AAAA' } }),
        SessionAgentImageInlineDataURL: async () => ({ success: true, data: { dataUrl: 'data:image/png;base64,BBBB' } }),
        SessionAgentTimeGroups: async () => ({ success: true, data: { groups: {}, total: 0 } }),
    };
    return { mockAppMethods };
};

// 会话管理 mock 数据：两个厂商、三个项目、覆盖今天/昨天/更早。
const buildMockSessionAgentItems = () => {
    const now = Date.now();
    const day = 86400000;
    return [
        {
            providerId: 'codex', sessionId: 'mock-th-1',
            title: '哈喽', summary: '好的，命令正常执行了。我刚跑了一下。',
            firstMessage: '哈喽！帮我看看 CoBot 仓库里 README 的未提交改动。',
            projectDir: 'E:/Project/GitHub/CoBot',
            createdAt: now - 2 * 3600000, lastActiveAt: now - 2 * 3600000,
            sourcePath: 'C:/mock/.codex/sessions/rollout-1.jsonl',
            resumeCommand: 'codex resume mock-th-1',
        },
        {
            providerId: 'codex', sessionId: 'mock-th-2',
            title: '启动三个子 agent 测试一下', summary: 'API Error: 503 auth unavailable: no auth available',
            firstMessage: '启动三个子 agent 测试一下并发能力。',
            projectDir: 'E:/Project/CodeUp/kunghim-ops',
            createdAt: now - 4 * day, lastActiveAt: now - 4 * day,
            sourcePath: 'C:/mock/.codex/sessions/rollout-2.jsonl',
            resumeCommand: 'codex resume mock-th-2',
        },
        {
            providerId: 'claude', sessionId: 'mock-cl-1',
            title: '重构数据网格的列宽拖拽', summary: '已完成列宽拖拽与空态处理，提交在 dev 分支。',
            firstMessage: '帮我重构数据网格的列宽拖拽逻辑。',
            projectDir: 'E:/Project/GitHub/GoNavi',
            createdAt: now - 1 * day, lastActiveAt: now - 1 * day,
            sourcePath: 'C:/mock/.claude/projects/rollout-3.jsonl',
            resumeCommand: 'claude --resume mock-cl-1',
        },
        {
            providerId: 'claude', sessionId: 'mock-cl-2',
            title: '检查局域网数据库连接', summary: '连接正常，延迟 3ms。',
            firstMessage: '检查一下局域网数据库的连接状态。',
            projectDir: 'E:/Project/CodeUp/kunghim-ops',
            createdAt: now - 10 * day, lastActiveAt: now - 10 * day,
            sourcePath: 'C:/mock/.claude/projects/rollout-4.jsonl',
            resumeCommand: 'claude --resume mock-cl-2',
        },
    ];
};

// 会话详情 mock：两轮对话 + 工具调用/结果（截断触发"展开全文"）。
const buildMockSessionAgentTranscript = (item: ReturnType<typeof buildMockSessionAgentItems>[number]) => {
    const base = Date.now() - 2 * 3600000;
    const messages = [
        { role: 'user', content: item.firstMessage, ts: base },
        {
            role: 'assistant', content: '好的，我来处理这个需求。先看一下当前状态。', ts: base + 60000,
            blocks: [
                { type: 'tool_call', toolCall: { id: 'c1', rawName: 'exec', kind: 'shell', title: 'git status', inputPreview: '{"cmd":"git status"}', inputTotalLen: 24 } },
                { type: 'tool_result', toolResult: { callId: 'c1', status: 'success', preview: 'On branch main\nnothing to commit', totalLen: 2600, truncated: true, full: { kind: 'jsonl', offset: 0, len: 10, pointer: '/payload/output' } } },
            ],
        },
        { role: 'user', content: '现在能执行命令了吗', ts: base + 120000 },
        {
            role: 'assistant', content: '可以，命令正常执行了。我刚跑了一下：git status 显示工作区干净。', ts: base + 180000,
            blocks: [
                { type: 'thinking', thinking: { text: '（mock）用户在确认命令执行能力。', summary: '确认执行能力' } },
                { type: 'tool_call', toolCall: { id: 'c2', rawName: 'exec', kind: 'shell', title: 'echo ok', inputPreview: '{"cmd":"echo ok"}' } },
                { type: 'tool_result', toolResult: { callId: 'c2', status: 'success', preview: 'ok' } },
            ],
        },
    ];
    const turns = [
        { turnId: 't1', firstMessageIndex: 0, lastMessageIndex: 1, questionPreview: item.firstMessage.slice(0, 80), ts: base, stepCount: 1, errorCount: 0, hasFinalReply: true, aborted: false },
        { turnId: 't2', firstMessageIndex: 2, lastMessageIndex: 3, questionPreview: '现在能执行命令了吗', ts: base + 120000, stepCount: 1, errorCount: 0, hasFinalReply: true, aborted: false },
    ];
    return { messages, turns, cached: false };
};
