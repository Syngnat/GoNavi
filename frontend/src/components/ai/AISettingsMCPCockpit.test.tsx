import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

import { I18nProvider } from '../../i18n/provider';
import { EMPTY_MCP_CLIENT_STATUSES } from '../../utils/mcpClientInstallStatus';
import { buildOverlayWorkbenchTheme } from '../../utils/overlayWorkbenchTheme';
import AIMCPClientInstallPanel from './AIMCPClientInstallPanel';
import AISettingsMCPSection from './AISettingsMCPSection';
import {
  countDetectedLocalMCPClients,
  partitionMCPClientsForCockpit,
  resolveMCPClientMonogram,
} from './mcpClientCockpitHelpers';

vi.mock('antd', async (importOriginal) => {
  const actual = await importOriginal<typeof import('antd')>();
  const ReactMod = await import('react');
  return {
    ...actual,
    Select: (props: Record<string, unknown>) => ReactMod.createElement('select', { 'data-mock': 'select', value: String(props.value || '') }),
  };
});

vi.mock('@ant-design/icons', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@ant-design/icons')>();
  const ReactMod = await import('react');
  const stub = (name: string) => (props: Record<string, unknown>) => ReactMod.createElement('span', { ...props, 'data-icon': name });
  return {
    ...actual,
    CheckCircleFilled: stub('check'),
    CopyOutlined: stub('copy'),
    PlusOutlined: stub('plus'),
    ReloadOutlined: stub('reload'),
  };
});

describe('AISettingsMCP Scheme A Master-Detail Cockpit', () => {
  it('partitions detected local clients into featured group and uninstalled/remote into secondary group', () => {
    const sample = EMPTY_MCP_CLIENT_STATUSES.map((item) => {
      if (item.client === 'claude-desktop') {
        return { ...item, clientDetected: true, installed: true, matchesCurrent: false, configPath: '~/.claude/claude_desktop_config.json' };
      }
      if (item.client === 'codex') {
        return { ...item, clientDetected: true, installed: true, matchesCurrent: true, configPath: '~/.codex/config.toml' };
      }
      if (item.client === 'vscode') {
        return { ...item, clientDetected: true, installed: false, matchesCurrent: false, configPath: '~/.vscode/mcp.json' };
      }
      return item;
    });

    expect(countDetectedLocalMCPClients(sample)).toBe(3);
    const { featuredClients, secondaryClients } = partitionMCPClientsForCockpit(sample);
    expect(featuredClients.map((c) => c.client)).toEqual(['codex', 'claude-desktop', 'vscode']);
    expect(secondaryClients.length).toBe(sample.length - 3);
    expect(resolveMCPClientMonogram(featuredClients[1])).toBe('CD');
    expect(resolveMCPClientMonogram(featuredClients[2])).toBe('VS');
  });

  it('renders 2-column master-detail cockpit with grouped local clients and sticky right inspector', () => {
    const statuses = EMPTY_MCP_CLIENT_STATUSES.map((item) => {
      if (item.client === 'claude-desktop') {
        return {
          ...item,
          clientDetected: true,
          installed: true,
          matchesCurrent: false,
          configPath: '~/.claude/claude_desktop_config.json',
        };
      }
      if (item.client === 'vscode') {
        return {
          ...item,
          clientDetected: true,
          installed: false,
          matchesCurrent: false,
          configPath: '~/.vscode/mcp.json',
        };
      }
      return item;
    });
    const selectedStatus = statuses.find((s) => s.client === 'claude-desktop')!;

    const markup = renderToStaticMarkup(
      <I18nProvider preference="zh-CN" systemLanguages={['zh-CN']} onPreferenceChange={() => {}}>
        <AIMCPClientInstallPanel
          statuses={statuses}
          selectedClient="claude-desktop"
          selectedStatus={selectedStatus}
          selectedCommandText="gonavi-mcp-server stdio"
          installOptions={{
            transport: 'stdio',
            accessMode: 'readonly',
            allowedConnectionIds: ['conn-1'],
            injectGuideSkill: true,
          }}
          availableConnections={[{ id: 'conn-1', name: 'prod-orders-readonly', type: 'MySQL' }]}
          httpServerRunning
          darkMode={false}
          overlayTheme={buildOverlayWorkbenchTheme(false)}
          cardBg="#fff"
          cardBorder="rgba(0,0,0,0.08)"
          loading={false}
          statusLoading={false}
          onSelectClient={() => {}}
          onInstallOptionsChange={() => {}}
          onRefreshStatus={() => {}}
          onCopyConfigPath={() => {}}
          onCopyLaunchCommand={() => {}}
          onInstall={() => {}}
          onUninstall={() => {}}
          onInstallAllDetected={() => {}}
          onUpdateStaleClients={() => {}}
          onVerifyMCP={() => {}}
        />
      </I18nProvider>,
    );

    expect(markup).toContain('class="gonavi-ai-mcp-cockpit-grid"');
    expect(markup).toContain('class="gonavi-ai-mcp-master-pane"');
    expect(markup).toContain('class="gonavi-ai-mcp-inspector-card"');
    expect(markup).toContain('class="gonavi-ai-mcp-client-featured-list"');
    expect(markup).toContain('class="gonavi-ai-mcp-uninstalled-group"');
    expect(markup).not.toContain('gonavi-ai-mcp-uninstalled-group" open');
    expect(markup).toContain('~/.claude/claude_desktop_config.json');
    expect(markup).not.toContain('gonavi-ai-mcp-monogram');
    expect(markup).not.toContain('gonavi-ai-mcp-client-check');
    // Uninstalled clients use muted slate instead of bright warning amber
    expect(markup).toContain('color:#64748b');
  });

  it('displays live client/server counts in top tabs and strips URL secrets from collapsed remote server summary', () => {
    const onChangeOptions = vi.fn();
    const statuses = EMPTY_MCP_CLIENT_STATUSES.slice(0, 8).map((item, index) => (
      index < 2 ? { ...item, clientDetected: true } : item
    ));
    const markup = renderToStaticMarkup(
      <AISettingsMCPSection
        mcpClientStatuses={statuses}
        selectedMCPClient="claude-code"
        selectedMCPClientStatus={statuses[0]}
        selectedMCPClientCommandText=""
        mcpClientInstallOptions={{
          transport: 'stdio',
          accessMode: '',
          allowedConnectionIds: [],
          injectGuideSkill: true,
        }}
        mcpHTTPServerStatus={{
          enabled: true,
          running: true,
          addr: '127.0.0.1:8765',
          path: '/mcp',
          url: 'http://127.0.0.1:8765/mcp',
          schemaOnly: false,
          message: '',
        }}
        mcpHTTPServerDraft={{
          addr: '127.0.0.1:8765',
          path: '/mcp',
          authorizationHeader: 'Bearer gnv_test',
          schemaOnly: false,
        }}
        mcpServers={[
          {
            id: 'mcp-tavily',
            name: 'Tavily Remote',
            transport: 'sse',
            command: '',
            args: [],
            url: 'https://mcp.tavily.com/sse?tavilyApiKey=tvly-super-secret-999',
            enabled: true,
            timeoutSeconds: 20,
          },
        ]}
        mcpTools={[
          {
            alias: 'tavily_search',
            serverId: 'mcp-tavily',
            serverName: 'Tavily Remote',
            originalName: 'tavily_search',
          },
        ]}
        darkMode={false}
        overlayTheme={buildOverlayWorkbenchTheme(false)}
        cardBg="#fff"
        cardBorder="rgba(0,0,0,0.08)"
        inputBg="#fff"
        loading={false}
        mcpClientStatusLoading={false}
        mcpHTTPServerLoading={false}
        onUpdateHTTPServerDraft={() => {}}
        onToggleHTTPServer={() => {}}
        onCopyHTTPServerURL={() => {}}
        onCopyHTTPServerAuthorization={() => {}}
        onSelectClient={() => {}}
        onChangeMCPClientInstallOptions={onChangeOptions}
        onRefreshStatus={() => {}}
        onCopyConfigPath={() => {}}
        onCopyLaunchCommand={() => {}}
        onInstallSelectedClient={() => {}}
        onUpdateStaleClients={() => {}}
        onAddServer={() => {}}
        onUpdateServerDraft={() => {}}
        onTestServer={() => {}}
        onSaveServer={() => {}}
        onDeleteServer={() => {}}
      />,
    );

    expect(markup).toContain('>2/8<');
    expect(markup).toContain('>1<');
    const summaryBlock = markup.match(/<details class="gonavi-ai-mcp-server-row[\s\S]*?<\/summary>/u)?.[0] || '';
    expect(summaryBlock).toContain('Tavily Remote');
    expect(summaryBlock).toContain('SSE');
    expect(summaryBlock).toContain('https://mcp.tavily.com/sse');
    expect(summaryBlock).toContain('tavily_search');
    expect(summaryBlock).not.toContain('tvly-super-secret-999');
  });

  it('switches access scope pills directly inside the right inspector', () => {
    const onChange = vi.fn();
    const renderer = create(
      <AIMCPClientInstallPanel
        statuses={[
          {
            client: 'vscode',
            displayName: 'VS Code',
            category: 'ide',
            installMode: 'auto',
            supportsHttp: true,
            installed: false,
            matchesCurrent: false,
            clientDetected: true,
            clientCommand: 'code',
            configPath: '~/.vscode/mcp.json',
            message: 'ready',
          },
        ]}
        selectedClient="vscode"
        selectedStatus={{
          client: 'vscode',
          displayName: 'VS Code',
          category: 'ide',
          installMode: 'auto',
          supportsHttp: true,
          installed: false,
          matchesCurrent: false,
          clientDetected: true,
          clientCommand: 'code',
          configPath: '~/.vscode/mcp.json',
          message: 'ready',
        }}
        selectedCommandText=""
        installOptions={{
          transport: 'stdio',
          accessMode: '',
          allowedConnectionIds: [],
          injectGuideSkill: true,
        }}
        darkMode={false}
        overlayTheme={buildOverlayWorkbenchTheme(false)}
        cardBg="#fff"
        cardBorder="rgba(0,0,0,0.08)"
        loading={false}
        statusLoading={false}
        onSelectClient={() => {}}
        onInstallOptionsChange={onChange}
        onRefreshStatus={() => {}}
        onCopyConfigPath={() => {}}
        onCopyLaunchCommand={() => {}}
        onInstall={() => {}}
      />,
    );

    const pillButtons = renderer.root.findAll(
      (node) => node.type === 'button' && String(node.props?.className || '').includes('gonavi-ai-mcp-segmented-pill'),
    );
    const readOnlyButton = pillButtons.find((btn) => btn.children.join('').includes('Read-only'));
    expect(readOnlyButton).toBeTruthy();
    act(() => {
      readOnlyButton!.props.onClick();
    });
    expect(onChange).toHaveBeenCalledWith({ accessMode: 'readonly' });
  });
});
