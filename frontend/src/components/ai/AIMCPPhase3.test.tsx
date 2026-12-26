import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

import { parseMCPHeadersDraft, formatMCPHeadersDraft } from '../../utils/mcpHeadersDraft';
import { validateMCPServerDraft } from '../../utils/mcpServerValidation';
import { MCP_SERVER_DRAFT_TEMPLATES } from '../../utils/mcpServerTemplates';
import { buildOverlayWorkbenchTheme } from '../../utils/overlayWorkbenchTheme';
import AIMCPServerFormPanel from './AIMCPServerFormPanel';
import AIMCPImportFromClientsPanel from './AIMCPImportFromClientsPanel';

vi.mock('antd', async (importOriginal) => {
  const actual = await importOriginal<typeof import('antd')>();
  const ReactMod = await import('react');
  return {
    ...actual,
    Button: ({
      icon,
      loading: _loading,
      danger: _danger,
      type: _type,
      size: _size,
      children,
      ...props
    }: Record<string, unknown>) => ReactMod.createElement('button', props, icon as React.ReactNode, children as React.ReactNode),
  };
});

vi.mock('@ant-design/icons', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@ant-design/icons')>();
  const ReactMod = await import('react');
  const stub = (name: string) => () => ReactMod.createElement('span', { 'data-icon': name });
  return {
    ...actual,
    DeleteOutlined: stub('delete'),
    ImportOutlined: stub('import'),
    ReloadOutlined: stub('reload'),
  };
});

describe('Phase 3 Reverse MCP Multi-Transport, Templates, and Client Import', () => {
  it('parses and formats HTTP headers in both colon and equals syntax', () => {
    const parsed = parseMCPHeadersDraft('Authorization: Bearer token_123\nX-Workspace=alpha\ninvalid header line');
    expect(parsed.headers).toEqual({
      Authorization: 'Bearer token_123',
      'X-Workspace': 'alpha',
    });
    expect(parsed.validLines).toBe(2);
    expect(parsed.invalidLines).toEqual(['invalid header line']);
    expect(formatMCPHeadersDraft(parsed.headers)).toContain('Authorization: Bearer token_123');
  });

  it('validates streamable-http and sse URLs and header drafts cleanly', () => {
    const missingUrl = validateMCPServerDraft({
      name: 'Context7',
      transport: 'streamable-http',
      command: '',
      args: [],
      url: '',
      timeoutSeconds: 20,
    });
    expect(missingUrl.canSave).toBe(false);
    expect(missingUrl.issues.some((item) => item.key === 'url-missing')).toBe(true);

    const badScheme = validateMCPServerDraft({
      name: 'Bad Scheme',
      transport: 'sse',
      command: '',
      args: [],
      url: 'file:///etc/passwd',
      timeoutSeconds: 20,
    });
    expect(badScheme.canSave).toBe(false);
    expect(badScheme.issues.some((item) => item.key === 'url-invalid')).toBe(true);

    const validRemote = validateMCPServerDraft(
      {
        name: 'Context7',
        transport: 'streamable-http',
        command: '',
        args: [],
        url: 'https://mcp.context7.com/mcp',
        timeoutSeconds: 30,
      },
      undefined,
      undefined,
      { invalidLines: [] },
    );
    expect(validRemote.canSave).toBe(true);
    expect(validRemote.errorCount).toBe(0);
  });

  it('includes curated ecosystem and remote transport templates', () => {
    const keys = MCP_SERVER_DRAFT_TEMPLATES.map((item) => item.key);
    expect(keys).toEqual(expect.arrayContaining([
      'npx',
      'docker',
      'remote_http',
      'remote_sse',
      'context7',
      'github',
      'filesystem',
      'fetch',
      'git',
      'sequential_thinking',
      'memory',
      'playwright',
    ]));
  });

  it('renders Endpoint URL and HTTP Headers fields when streamable-http transport is selected', () => {
    const headersDraft = 'Authorization: Bearer ctx7_token';
    const parsedHeaders = parseMCPHeadersDraft(headersDraft);
    const markup = renderToStaticMarkup(
      <AIMCPServerFormPanel
        server={{
          id: 'mcp-remote-1',
          name: 'Context7',
          transport: 'streamable-http',
          command: '',
          args: [],
          env: {},
          url: 'https://mcp.context7.com/mcp',
          headers: parsedHeaders.headers,
          enabled: true,
          timeoutSeconds: 30,
        }}
        serverTools={[]}
        launchPreview=""
        envDraft=""
        parsedEnvDraft={{ env: {}, invalidLines: [], totalLines: 0, validLines: 0 }}
        headersDraft={headersDraft}
        parsedHeadersDraft={parsedHeaders}
        validation={validateMCPServerDraft({
          name: 'Context7',
          transport: 'streamable-http',
          command: '',
          args: [],
          url: 'https://mcp.context7.com/mcp',
          timeoutSeconds: 30,
        })}
        cardBorder="rgba(0,0,0,0.08)"
        inputBg="#fff"
        darkMode={false}
        overlayTheme={buildOverlayWorkbenchTheme(false)}
        loading={false}
        onChange={() => undefined}
        onEnvDraftChange={() => undefined}
        onHeadersDraftChange={() => undefined}
        onTest={() => undefined}
        onSave={() => undefined}
        onDelete={() => undefined}
      />,
    );

    expect(markup).toContain('Endpoint URL');
    expect(markup).toContain('https://mcp.context7.com/mcp');
    expect(markup).toContain('HTTP Headers');
    expect(markup).not.toContain('Startup command');
  });

  it('scans and imports external client MCP servers via AIMCPImportFromClientsPanel', async () => {
    const AIScanImportableMCPServers = vi.fn(async () => [
      {
        fingerprint: 'fp-1',
        sourceClient: 'cursor',
        sourceName: 'Cursor',
        configPath: 'C:/Users/demo/.cursor/mcp.json',
        serverKey: 'context7',
        alreadyImported: false,
        hasSecrets: true,
        maskedPreview: '[streamable-http] https://mcp.context7.com/mcp',
        server: {
          id: 'mcp-context7',
          name: 'context7',
          transport: 'streamable-http' as const,
          command: '',
          url: 'https://mcp.context7.com/mcp',
          enabled: true,
          timeoutSeconds: 20,
        },
      },
      {
        fingerprint: 'fp-2',
        sourceClient: 'claude-code',
        sourceName: 'Claude Code',
        configPath: 'C:/Users/demo/.claude.json',
        serverKey: 'existing',
        alreadyImported: true,
        hasSecrets: false,
        maskedPreview: 'uvx mcp-server-fetch',
        server: {
          id: 'mcp-existing',
          name: 'existing',
          transport: 'stdio' as const,
          command: 'uvx',
          args: ['mcp-server-fetch'],
          enabled: true,
          timeoutSeconds: 20,
        },
      },
    ]);
    const AIImportExternalMCPServers = vi.fn(async () => ({
      importedCount: 1,
      skippedCount: 0,
      servers: [],
      message: 'Imported 1 MCP service(s)',
    }));
    const onImported = vi.fn();

    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <AIMCPImportFromClientsPanel
          cardBorder="rgba(0,0,0,0.08)"
          darkMode={false}
          overlayTheme={buildOverlayWorkbenchTheme(false)}
          resolveService={async () => ({
            AIScanImportableMCPServers,
            AIImportExternalMCPServers,
          })}
          onImported={onImported}
        />,
      );
    });

    const buttonsBefore = renderer.root.findAllByType('button');
    await act(async () => {
      buttonsBefore[0].props.onClick();
    });
    expect(AIScanImportableMCPServers).toHaveBeenCalledTimes(1);

    const buttonsAfterScan = renderer.root.findAllByType('button');
    expect(buttonsAfterScan.length).toBe(2);

    await act(async () => {
      buttonsAfterScan[1].props.onClick();
    });
    expect(AIImportExternalMCPServers).toHaveBeenCalledWith({
      fingerprints: ['fp-1'],
      enableOnSave: true,
    });
    expect(onImported).toHaveBeenCalledTimes(1);
  });
});
