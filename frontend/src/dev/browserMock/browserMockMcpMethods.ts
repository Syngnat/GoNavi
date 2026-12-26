import { t } from '../../i18n';
import type {
  AIImportableMCPServer,
  AIMCPImportRequest,
  AIMCPImportResult,
  AIMCPServerConfig,
  AIMCPToolDescriptor,
} from '../../types';

export const createBrowserMockMcpServerMethods = (
  mockMCPServersRef: { current: AIMCPServerConfig[] },
) => ({
  AIScanImportableMCPServers: async (): Promise<AIImportableMCPServer[]> => ([
    {
      fingerprint: 'mock-fp-context7',
      sourceClient: 'cursor',
      sourceName: 'Cursor',
      configPath: 'C:/Users/mock/.cursor/mcp.json',
      serverKey: 'context7',
      alreadyImported: mockMCPServersRef.current.some((s) => s.url === 'https://mcp.context7.com/mcp'),
      hasSecrets: false,
      maskedPreview: '[streamable-http] https://mcp.context7.com/mcp',
      server: {
        id: 'mcp-context7',
        name: 'context7',
        transport: 'streamable-http',
        command: '',
        args: [],
        env: {},
        url: 'https://mcp.context7.com/mcp',
        headers: {},
        enabled: true,
        timeoutSeconds: 20,
      },
    },
    {
      fingerprint: 'mock-fp-github',
      sourceClient: 'claude-code',
      sourceName: 'Claude Code',
      configPath: 'C:/Users/mock/.claude.json',
      serverKey: 'github',
      alreadyImported: mockMCPServersRef.current.some((s) => s.name === 'github'),
      hasSecrets: true,
      maskedPreview: 'npx -y @modelcontextprotocol/server-github',
      server: {
        id: 'mcp-github',
        name: 'github',
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-github'],
        env: { GITHUB_PERSONAL_ACCESS_TOKEN: 'ghp••••••' },
        enabled: true,
        timeoutSeconds: 20,
      },
    },
  ]),
  AIImportExternalMCPServers: async (req: Partial<AIMCPImportRequest> | null | undefined): Promise<AIMCPImportResult> => {
    const fps = new Set<string>(Array.isArray(req?.fingerprints) ? req.fingerprints : []);
    const imported: AIMCPServerConfig[] = [];
    if (fps.has('mock-fp-context7') && !mockMCPServersRef.current.some((s) => s.url === 'https://mcp.context7.com/mcp')) {
      const srv: AIMCPServerConfig = {
        id: 'mcp-context7',
        name: 'context7',
        transport: 'streamable-http',
        command: '',
        args: [],
        env: {},
        url: 'https://mcp.context7.com/mcp',
        headers: {},
        enabled: req?.enableOnSave !== false,
        timeoutSeconds: 20,
      };
      mockMCPServersRef.current.push(srv);
      imported.push(srv);
    }
    if (fps.has('mock-fp-github') && !mockMCPServersRef.current.some((s) => s.name === 'github')) {
      const srv: AIMCPServerConfig = {
        id: 'mcp-github',
        name: 'github',
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-github'],
        env: { GITHUB_PERSONAL_ACCESS_TOKEN: 'ghp_mock_imported' },
        enabled: req?.enableOnSave !== false,
        timeoutSeconds: 20,
      };
      mockMCPServersRef.current.push(srv);
      imported.push(srv);
    }
    return {
      importedCount: imported.length,
      skippedCount: Math.max(0, fps.size - imported.length),
      servers: imported,
      message: t('ai_service.backend.message.mcp_import_summary', {
        imported: imported.length,
        skipped: Math.max(0, fps.size - imported.length),
      }),
    };
  },
  AISaveMCPServer: async (input: Partial<AIMCPServerConfig> | null | undefined) => {
    const rawTransport = String(input?.transport || 'stdio').trim();
    const transport: AIMCPServerConfig['transport'] =
      rawTransport === 'streamable-http' || rawTransport === 'sse' ? rawTransport : 'stdio';
    const next: AIMCPServerConfig = {
      id: String(input?.id || `mcp-${Date.now()}`),
      name: String(input?.name || ''),
      transport,
      command: String(input?.command || ''),
      args: Array.isArray(input?.args) ? [...input.args] : [],
      env: { ...(input?.env || {}) },
      url: String(input?.url || ''),
      headers: { ...(input?.headers || {}) },
      enabled: input?.enabled !== false,
      timeoutSeconds: Number(input?.timeoutSeconds) || 20,
    };
    const index = mockMCPServersRef.current.findIndex((item) => item.id === next.id);
    if (index >= 0) mockMCPServersRef.current[index] = next;
    else mockMCPServersRef.current.push(next);
    return null;
  },
  AIDeleteMCPServer: async (id: string) => {
    mockMCPServersRef.current = mockMCPServersRef.current.filter((item) => item.id !== id);
    return null;
  },
  AITestMCPServer: async (input: Partial<AIMCPServerConfig> | null | undefined) => {
    const isRemote = input?.transport === 'streamable-http' || input?.transport === 'sse';
    const ok = isRemote
      ? /^https?:\/\/.+/iu.test(String(input?.url || '').trim())
      : String(input?.command || '').trim() !== '';
    return {
      success: ok,
      message: ok
        ? t('app.browser_mock.mcp_server.test_success')
        : t('app.browser_mock.mcp_server.command_required'),
      tools: [] as AIMCPToolDescriptor[],
    };
  },
});
