import { describe, expect, it, vi } from 'vitest';

import {
  detectedUninstalledMCPClientLabels,
  installLocalMCPClient,
  staleMCPClientLabels,
  summarizeDetectedMCPClientInstalls,
  summarizeStaleMCPClientUpdates,
  uninstallLocalMCPClient,
} from './mcpClientInstallActions';

const copy = (
  key: string,
  fallback: string,
  params?: Record<string, string | number | boolean | null | undefined>,
) => fallback.replace(/\{\{(\w+)\}\}/g, (_match, name) => String(params?.[name] ?? ''));

describe('mcpClientInstallActions', () => {
  it('routes local auto-install clients to their dedicated installer', async () => {
    const service = {
      AIInstallClaudeCodeMCP: vi.fn(async () => ({})),
      AIInstallCursorMCP: vi.fn(async () => ({})),
      AIInstallAntigravityMCP: vi.fn(async () => ({})),
      AIInstallWorkBuddyMCP: vi.fn(async () => ({})),
      AIInstallQoderMCP: vi.fn(async () => ({})),
    };

    await installLocalMCPClient(service, 'cursor', copy, 'Cursor');
    await installLocalMCPClient(service, 'antigravity', copy, 'Antigravity');
    await installLocalMCPClient(service, 'workbuddy', copy, 'WorkBuddy');
    await installLocalMCPClient(service, 'qoder', copy, 'Qoder');

    expect(service.AIInstallCursorMCP).toHaveBeenCalledTimes(1);
    expect(service.AIInstallAntigravityMCP).toHaveBeenCalledTimes(1);
    expect(service.AIInstallWorkBuddyMCP).toHaveBeenCalledTimes(1);
    expect(service.AIInstallQoderMCP).toHaveBeenCalledTimes(1);
    expect(service.AIInstallClaudeCodeMCP).not.toHaveBeenCalled();
  });

  it('keeps the OpenCode-specific unsupported message when the binding is missing', async () => {
    await expect(installLocalMCPClient({}, 'opencode', copy, 'OpenCode')).rejects.toThrow(
      'This version does not support automatic OpenCode MCP installation yet',
    );
  });

  it('summarizes mixed batch updates and lists only stale local clients', () => {
    expect(staleMCPClientLabels([
      {
        client: 'codex',
        displayName: 'Codex',
        installMode: 'auto',
        installed: true,
        matchesCurrent: false,
        clientDetected: true,
        clientCommand: 'codex',
        message: 'stale',
      },
      {
        client: 'openclaw',
        displayName: 'OpenClaw',
        installMode: 'remote',
        installed: true,
        matchesCurrent: false,
        clientDetected: false,
        clientCommand: 'openclaw',
        message: 'remote',
      },
    ])).toEqual(['Codex']);

    expect(summarizeStaleMCPClientUpdates(['Claude Code', 'Codex'], [], copy)).toEqual({
      type: 'success',
      message: 'Updated 2 clients: Claude Code, Codex',
    });
    expect(summarizeStaleMCPClientUpdates(['Codex'], ['Cursor'], copy)).toEqual({
      type: 'warning',
      message: 'Updated 1 (Codex); failed 1 (Cursor)',
    });
    expect(summarizeStaleMCPClientUpdates([], ['Cursor'], copy)).toEqual({
      type: 'error',
      message: 'Batch update failed: Cursor',
    });
  });

  it('routes extended clients and scoped options through AIInstallMCPClient and supports uninstall', async () => {
    const service = {
      AIInstallMCPClient: vi.fn(async () => ({ success: true })),
      AIUninstallMCPClient: vi.fn(async () => ({ success: true })),
      AIInstallCursorMCP: vi.fn(async () => ({ success: true })),
    };

    await installLocalMCPClient(service, 'vscode', copy, 'VS Code', {
      transport: 'http',
      accessMode: '',
      allowedConnectionIds: [],
    });
    expect(service.AIInstallMCPClient).toHaveBeenCalledWith({
      client: 'vscode',
      transport: 'http',
      accessMode: '',
      allowedConnectionIds: [],
    });

    await installLocalMCPClient(service, 'cursor', copy, 'Cursor', {
      transport: 'stdio',
      accessMode: 'readonly',
      allowedConnectionIds: ['dev-1'],
    });
    expect(service.AIInstallCursorMCP).not.toHaveBeenCalled();
    expect(service.AIInstallMCPClient).toHaveBeenLastCalledWith({
      client: 'cursor',
      transport: 'stdio',
      accessMode: 'readonly',
      allowedConnectionIds: ['dev-1'],
    });

    await uninstallLocalMCPClient(service, 'vscode', copy, 'VS Code');
    expect(service.AIUninstallMCPClient).toHaveBeenCalledWith('vscode');
    await expect(uninstallLocalMCPClient(service, 'dify', copy, 'Dify')).rejects.toThrow('Failed to uninstall Dify MCP');
    await expect(uninstallLocalMCPClient({}, 'vscode', copy, 'VS Code')).rejects.toThrow('Failed to uninstall VS Code MCP');

    expect(detectedUninstalledMCPClientLabels([
      {
        client: 'vscode',
        displayName: 'VS Code',
        installMode: 'auto',
        installed: false,
        matchesCurrent: false,
        clientDetected: true,
        message: 'missing',
      },
      {
        client: 'dify',
        displayName: 'Dify',
        installMode: 'remote',
        installed: false,
        matchesCurrent: false,
        clientDetected: false,
        message: 'remote',
      },
    ])).toEqual(['VS Code']);

    expect(summarizeDetectedMCPClientInstalls(['VS Code', 'Windsurf'], [], copy)).toEqual({
      type: 'success',
      message: 'Installed 2 clients: VS Code, Windsurf',
    });
    expect(summarizeDetectedMCPClientInstalls(['VS Code'], ['Windsurf'], copy)).toEqual({
      type: 'warning',
      message: 'Installed 1 (VS Code); failed 1 (Windsurf)',
    });
    expect(summarizeDetectedMCPClientInstalls([], ['Windsurf'], copy)).toEqual({
      type: 'error',
      message: 'Batch install failed: Windsurf',
    });
  });
});
