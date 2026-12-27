import { t } from '../../i18n';
import { EMPTY_MCP_CLIENT_STATUSES } from '../../utils/mcpClientCatalog';

const MOCK_LOCAL_CONFIG_PATHS: Record<string, string> = {
    'claude-code': 'C:/Users/mock/.claude.json',
    codex: 'C:/Users/mock/.codex/config.toml',
    opencode: 'C:/Users/mock/.config/opencode/opencode.json',
    cursor: 'C:/Users/mock/.cursor/mcp.json',
    antigravity: 'C:/Users/mock/.gemini/config/mcp_config.json',
    workbuddy: 'C:/Users/mock/.workbuddy/mcp.json',
    qoder: 'C:/Users/mock/AppData/Roaming/Qoder/SharedClientCache/mcp.json',
    zcode: 'C:/Users/mock/.zcode/cli/config.json',
    'deepseek-harness': 'C:/Users/mock/.dsh/cordis.patch.yml',
    kimi: 'C:/Users/mock/.kimi-code/mcp.json',
    'grok-build': 'C:/Users/mock/.grok/config.toml',
    'claude-desktop': 'C:/Users/mock/AppData/Roaming/Claude/claude_desktop_config.json',
    vscode: 'C:/Users/mock/AppData/Roaming/Code/User/mcp.json',
    'vscode-insiders': 'C:/Users/mock/AppData/Roaming/Code - Insiders/User/mcp.json',
    windsurf: 'C:/Users/mock/.codeium/windsurf/mcp_config.json',
    trae: 'C:/Users/mock/AppData/Roaming/Trae/User/mcp.json',
    'trae-cn': 'C:/Users/mock/AppData/Roaming/Trae CN/User/mcp.json',
    kiro: 'C:/Users/mock/.kiro/settings/mcp.json',
    zed: 'C:/Users/mock/AppData/Roaming/Zed/settings.json',
    'gemini-cli': 'C:/Users/mock/.gemini/settings.json',
    'qwen-code': 'C:/Users/mock/.qwen/settings.json',
    codebuddy: 'C:/Users/mock/.codebuddy/mcp.json',
    cline: 'C:/Users/mock/AppData/Roaming/Code/User/globalStorage/saoudrizwan.claude-dev/settings/cline_mcp_settings.json',
    'roo-code': 'C:/Users/mock/AppData/Roaming/Code/User/globalStorage/rooveterinaryinc.roo-cline/settings/mcp_settings.json',
    'kilo-code': 'C:/Users/mock/AppData/Roaming/Code/User/globalStorage/kilocode.kilo-code/settings/mcp_settings.json',
    'lm-studio': 'C:/Users/mock/.lmstudio/mcp.json',
};

const buildInitialBrowserMockClientStatuses = () => EMPTY_MCP_CLIENT_STATUSES.map((base) => {
    if (base.installMode === 'remote') {
        return { ...base };
    }
    if (base.client === 'claude-code') {
        return {
            ...base,
            message: t('app.browser_mock.mcp_client.claude_code.not_detected'),
            configPath: MOCK_LOCAL_CONFIG_PATHS['claude-code'],
            command: 'C:/Program Files/GoNavi/GoNavi.exe',
            args: ['mcp-server'],
        };
    }
    if (base.client === 'codex') {
        return {
            ...base,
            installed: true,
            matchesCurrent: false,
            clientDetected: true,
            clientPath: 'C:/Users/mock/AppData/Roaming/npm/codex.cmd',
            message: t('app.browser_mock.mcp_client.codex.path_mismatch'),
            configPath: MOCK_LOCAL_CONFIG_PATHS.codex,
            command: 'C:/Old/GoNavi.exe',
            args: ['mcp-server'],
        };
    }
    if (base.client === 'opencode') {
        return {
            ...base,
            message: t('app.browser_mock.mcp_client.opencode.not_detected'),
            configPath: MOCK_LOCAL_CONFIG_PATHS.opencode,
            command: 'C:/Program Files/GoNavi/GoNavi.exe',
            args: ['mcp-server'],
        };
    }
    return {
        ...base,
        clientDetected: base.client === 'vscode',
        message: t('ai_chat.mcp_client.install.summary.missing', { label: base.displayName }),
        configPath: MOCK_LOCAL_CONFIG_PATHS[base.client] || '',
        command: 'C:/Program Files/GoNavi/GoNavi.exe',
        args: ['mcp-server'],
    };
});

export const createBrowserMockMcp = () => {
    const mockMCPServersRef: { current: any[] } = { current: [] };
    const mockMCPHTTPServerStatusRef: { current: any } = { current: {
        enabled: false,
        running: false,
        addr: '127.0.0.1:8765',
        path: '/mcp',
        url: 'http://127.0.0.1:8765/mcp',
        schemaOnly: false,
        message: t('app.browser_mock.mcp_http.not_running'),
    } };
    const mockMCPClientStatusesRef: { current: any[] } = { current: buildInitialBrowserMockClientStatuses() };
    const requireBrowserMockMCPClientDetected = (client: string, displayName: string) => {
        const status = mockMCPClientStatusesRef.current.find((item) => item.client === client);
        if (status?.clientDetected) {
            return;
        }
        throw new Error(t('ai.service.mcp_client.local_client_not_detected', {
            label: displayName,
            command: String(status?.clientCommand || client).trim() || client,
        }));
    };
    const installBrowserMockMCPClient = (client: string, displayName: string, configPath: string, options?: any) => {
        requireBrowserMockMCPClientDetected(client, displayName);
        const message = t('ai_chat.mcp_client.install.message.install_success', { label: displayName });
        const transport = options?.transport === 'http' ? 'http' : 'stdio';
        const args = ['mcp-server'];
        if (transport === 'stdio') {
            if (options?.accessMode === 'schema-only') args.push('--schema-only');
            else if (options?.accessMode === 'readonly' || options?.accessMode === 'readwrite') args.push('--access-mode', options.accessMode);
            if (Array.isArray(options?.allowedConnectionIds) && options.allowedConnectionIds.length > 0) {
                args.push('--allow-connections', options.allowedConnectionIds.join(','));
            }
        }
        mockMCPClientStatusesRef.current = mockMCPClientStatusesRef.current.map((item) => item.client === client
            ? {
                ...item,
                installed: true,
                matchesCurrent: true,
                transport,
                endpointUrl: transport === 'http' ? mockMCPHTTPServerStatusRef.current.url : '',
                accessMode: transport === 'stdio' ? (options?.accessMode || '') : '',
                allowedConnectionIds: transport === 'stdio' ? (options?.allowedConnectionIds || []) : [],
                message,
                command: transport === 'http' ? mockMCPHTTPServerStatusRef.current.url : 'C:/Program Files/GoNavi/GoNavi.exe',
                args: transport === 'http' ? [] : args,
            }
            : item);
        return {
            success: true,
            client,
            transport,
            message,
            configPath,
            command: transport === 'http' ? mockMCPHTTPServerStatusRef.current.url : 'C:/Program Files/GoNavi/GoNavi.exe',
            args: transport === 'http' ? [] : args,
        };
    };
    const uninstallBrowserMockMCPClient = (client: string) => {
        const current = mockMCPClientStatusesRef.current.find((item) => item.client === client);
        const displayName = current?.displayName || client;
        const message = t('ai.service.mcp_client.uninstall.success', { label: displayName });
        mockMCPClientStatusesRef.current = mockMCPClientStatusesRef.current.map((item) => item.client === client
            ? {
                ...item,
                installed: false,
                matchesCurrent: false,
                transport: undefined,
                endpointUrl: '',
                accessMode: '',
                allowedConnectionIds: [],
                message: t('ai_chat.mcp_client.install.summary.missing', { label: displayName }),
            }
            : item);
        return {
            success: true,
            client,
            message,
            configPath: current?.configPath || '',
        };
    };
    return {
        mockMCPServersRef, mockMCPHTTPServerStatusRef, mockMCPClientStatusesRef,
        requireBrowserMockMCPClientDetected, installBrowserMockMCPClient, uninstallBrowserMockMCPClient,
    };
};
