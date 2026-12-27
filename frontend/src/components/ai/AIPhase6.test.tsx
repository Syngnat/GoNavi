import React from 'react';
import { act, create } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useStore } from '../../store';
import AISessionNotebookActions from './AISessionNotebookActions';
import AISettingsHealthPatrolPanel from './AISettingsHealthPatrolPanel';
import AISettingsModelRoutingPanel from './AISettingsModelRoutingPanel';
import { filterAISlashCommands } from './aiSlashCommands';
import AIToolDryRunCard from './messageBubble/AIToolDryRunCard';
import AIToolWorkbenchActionCard from './messageBubble/AIToolWorkbenchActionCard';
import {
  parseDryRunToolResult,
  parseWorkbenchActionToolResult,
} from '../../utils/aiWorkbenchActions';

vi.mock('antd', async () => {
  const ReactModule = await import('react');
  const InputComponent = ({
    value,
    placeholder,
    onChange,
  }: {
    value?: string;
    placeholder?: string;
    onChange?: (e: { target: { value: string } }) => void;
  }) =>
    ReactModule.createElement('input', {
      value,
      placeholder,
      onChange: (e: { target: { value: string } }) => onChange?.(e),
    });
  InputComponent.TextArea = ({
    value,
    placeholder,
    onChange,
  }: {
    value?: string;
    placeholder?: string;
    onChange?: (e: { target: { value: string } }) => void;
  }) =>
    ReactModule.createElement('textarea', {
      value,
      placeholder,
      onChange: (e: { target: { value: string } }) => onChange?.(e),
    });

  return {
    Alert: ({ message }: { message?: React.ReactNode }) =>
      ReactModule.createElement('div', { 'data-alert': true }, message),
    Button: ({
      children,
      disabled,
      onClick,
    }: {
      children?: React.ReactNode;
      disabled?: boolean;
      onClick?: () => void;
    }) =>
      ReactModule.createElement('button', { type: 'button', disabled, onClick }, children),
    Input: InputComponent,
    InputNumber: ({
      value,
      onChange,
    }: {
      value?: number;
      onChange?: (val: number) => void;
    }) =>
      ReactModule.createElement('input', {
        type: 'number',
        value,
        onChange: (e: { target: { value: string } }) => onChange?.(Number(e.target.value)),
      }),
    Select: ({
      value,
      options,
      getPopupContainer,
      onChange,
    }: {
      value?: unknown;
      options?: Array<{ label: string; value: string }>;
      getPopupContainer?: () => HTMLElement;
      onChange?: (val: unknown) => void;
    }) =>
      ReactModule.createElement(
        'select',
        {
          'data-has-popup-container': typeof getPopupContainer === 'function' ? 'true' : 'false',
          value: Array.isArray(value) ? value.join(',') : (value as string),
          onChange: (e: { target: { value: string } }) => onChange?.(e.target.value),
        },
        (options || []).map((opt) =>
          ReactModule.createElement('option', { key: opt.value, value: opt.value }, opt.label),
        ),
      ),
    Switch: ({
      checked,
      onChange,
    }: {
      checked?: boolean;
      onChange?: (val: boolean) => void;
    }) =>
      ReactModule.createElement('input', {
        type: 'checkbox',
        checked,
        onChange: () => onChange?.(!checked),
      }),
  };
});

const overlayTheme = {
  titleText: '#111827',
  mutedText: '#6b7280',
  shellBg: '#ffffff',
  shellBorder: '1px solid rgba(0,0,0,0.08)',
} as any;

describe('Phase 6 Dry-Run Sandbox, Workbench UI Copilot, Model Routing, Arena, Notebook, and Health Patrol', () => {
  const originalWindow = (globalThis as any).window;
  let mockService: Record<string, ReturnType<typeof vi.fn>>;
  let addedTabs: any[];

  beforeEach(() => {
    addedTabs = [];
    mockService = {
      AIGetProviders: vi.fn().mockResolvedValue([
        { id: 'local-ollama', name: 'Local Ollama', model: 'qwen2.5-coder:7b' },
        { id: 'cloud-gpt', name: 'Cloud Flagship', model: 'gpt-5' },
      ]),
      AIGetModelRoutingSettings: vi.fn().mockResolvedValue({
        enabled: true,
        autoRouteOneShot: true,
        autoRouteChat: false,
        fastProviderId: 'local-ollama',
        fastModel: 'qwen2.5-coder:7b',
        reasoningProviderId: 'cloud-gpt',
        reasoningModel: 'gpt-5',
      }),
      AISaveModelRoutingSettings: vi.fn().mockImplementation(async (cfg: unknown) => cfg),
      AIRunSQLModelArena: vi.fn().mockResolvedValue({
        question: 'Daily GMV',
        connectionId: 'conn-1',
        dialect: 'mysql',
        recommendedWinner: 'local-ollama::qwen2.5-coder:7b',
        results: [
          {
            providerId: 'local-ollama',
            providerName: 'Local Ollama',
            model: 'qwen2.5-coder:7b',
            status: 'succeeded',
            sql: 'SELECT SUM(pay_amount) FROM t_orders',
            latencyMs: 320,
            promptTokens: 40,
            completionTokens: 16,
            totalTokens: 56,
            readOnlyVerified: true,
            executionSucceeded: true,
            rowsReturned: 1,
          },
        ],
      }),
      AIBuildSessionNotebook: vi.fn().mockResolvedValue({
        sessionId: 'sess-6',
        title: 'GMV Investigation',
        generatedAt: '2026-12-26T12:00:00Z',
        connectionId: 'conn-1',
        sqlQueries: ['SELECT COUNT(*) FROM t_orders', 'SELECT SUM(pay_amount) FROM t_orders'],
        cells: [],
        markdown: '# GMV Investigation\n',
      }),
      AIGetHealthPatrolSettings: vi.fn().mockResolvedValue({
        enabled: true,
        intervalMinutes: 30,
        connectionIds: ['conn-1'],
        slowSessionThresholdMs: 2500,
      }),
      AISaveHealthPatrolSettings: vi.fn().mockImplementation(async (cfg: unknown) => cfg),
      AIRunDatabaseHealthPatrol: vi.fn().mockResolvedValue([
        {
          id: 'patrol-1',
          timestamp: Date.now(),
          connectionId: 'conn-1',
          connectionName: 'Orders MySQL',
          status: 'warning',
          activeSessions: 5,
          slowSessions: 2,
          activeBlockers: 0,
          tableCount: 18,
          findings: [],
          summary: '[Orders MySQL] 状态=WARNING · 慢会话=2',
        },
      ]),
      AIGetHealthPatrolReports: vi.fn().mockResolvedValue([
        {
          id: 'patrol-1',
          timestamp: Date.now(),
          connectionId: 'conn-1',
          connectionName: 'Orders MySQL',
          status: 'warning',
          activeSessions: 5,
          slowSessions: 2,
          activeBlockers: 0,
          tableCount: 18,
          findings: [],
          summary: '[Orders MySQL] 状态=WARNING · 慢会话=2',
        },
      ]),
    };

    (globalThis as any).window = {
      ...(originalWindow || {}),
      go: {
        aiservice: {
          Service: mockService,
        },
      },
    };

    useStore.setState({
      connections: [
        {
          id: 'conn-1',
          name: 'Orders MySQL',
          environmentType: 'test',
          config: { type: 'mysql', host: '127.0.0.1', port: 3306, database: 'shop' } as any,
        },
      ],
      addTab: ((tab: any) => {
        addedTabs.push(tab);
      }) as any,
    });
  });

  afterEach(() => {
    (globalThis as any).window = originalWindow;
  });

  it('parses preview_mutation dry-run payloads and opens Undo SQL in a non-executing Query Tab', async () => {
    const raw = JSON.stringify({
      connectionId: 'conn-1',
      dbName: 'shop',
      dialect: 'mysql',
      statementKind: 'UPDATE',
      targetTable: 't_orders',
      estimatedRows: 1,
      sampledRows: 1,
      risk: {
        dialect: 'mysql',
        statementKind: 'UPDATE',
        targetTable: 't_orders',
        severity: 'medium',
        findings: [{ code: 'MEDIUM_BATCH', severity: 'medium', title: '核对索引覆盖', detail: '请确认命中主键' }],
      },
      diffs: [
        {
          rowIndex: 1,
          action: 'UPDATE',
          identity: { id: 101 },
          changes: [{ column: 'pay_status', before: 0, after: 1 }],
        },
      ],
      undoSql: ['UPDATE `t_orders` SET `pay_status` = 0 WHERE `id` = 101;'],
    });
    const parsed = parseDryRunToolResult('preview_mutation', raw);
    expect(parsed).not.toBeNull();

    let renderer!: ReturnType<typeof create>;
    await act(async () => {
      renderer = create(<AIToolDryRunCard payload={parsed!} darkMode={false} copy={(k) => k} />);
    });
    const rendered = JSON.stringify(renderer.toJSON());
    expect(rendered).toContain('pay_status');
    expect(rendered).toContain('MEDIUM');
    expect(rendered).toContain('ai_chat.phase6.dryrun.col_identity');

    const openUndoBtn = renderer.root.findAllByType('button')[0];
    await act(async () => {
      openUndoBtn.props.onClick();
    });
    expect(addedTabs).toHaveLength(1);
    expect(addedTabs[0].type).toBe('query');
    expect(addedTabs[0].query).toContain('UPDATE `t_orders` SET `pay_status` = 0');
  });

  it('executes controlled open_workbench_action proposals without auto-running mutations', async () => {
    const proposal = parseWorkbenchActionToolResult(
      'open_workbench_action',
      JSON.stringify({
        proposalKind: 'gonavi_workbench_action',
        action: 'open_er_diagram',
        title: '查看订单域 ER 图',
        reason: '已自动预选核心表',
        connectionId: 'conn-1',
        dbName: 'shop',
        tables: ['t_orders', 't_order_items'],
      }),
    );
    expect(proposal).not.toBeNull();

    let renderer!: ReturnType<typeof create>;
    await act(async () => {
      renderer = create(<AIToolWorkbenchActionCard proposal={proposal!} darkMode={false} copy={(k) => k} />);
    });
    const btn = renderer.root.findByType('button');
    await act(async () => {
      btn.props.onClick();
    });
    expect(addedTabs).toHaveLength(1);
    expect(addedTabs[0].type).toBe('er-diagram');
    expect(addedTabs[0].erDiagramInitialTables).toEqual(['t_orders', 't_order_items']);
  });

  it('saves tiered model routing settings and runs SQL Eval Arena benchmark', async () => {
    let renderer!: ReturnType<typeof create>;
    await act(async () => {
      renderer = create(<AISettingsModelRoutingPanel overlayTheme={overlayTheme} />);
    });

    const buttons = renderer.root.findAllByType('button');
    // [0]=Launch Arena, [1]=Save Routing
    await act(async () => {
      buttons[1].props.onClick();
    });
    expect(mockService.AISaveModelRoutingSettings).toHaveBeenCalledTimes(1);

    // Open SQL Arena modal and run benchmark
    await act(async () => {
      buttons[0].props.onClick();
    });
    const textarea = renderer.root.findByType('textarea');
    await act(async () => {
      textarea.props.onChange({ target: { value: '统计今日已支付订单总GMV' } });
    });
    const modalButtons = renderer.root.findAllByType('button');
    const runArenaBtn = modalButtons[modalButtons.length - 1];
    await act(async () => {
      runArenaBtn.props.onClick();
    });
    expect(mockService.AIRunSQLModelArena).toHaveBeenCalledTimes(1);
    const arenaMarkup = JSON.stringify(renderer.toJSON());
    expect(arenaMarkup).toContain('SELECT SUM(pay_amount) FROM t_orders');
    expect(arenaMarkup).toContain('"data-has-popup-container":"true"');
  });

  it('runs manual database health patrol and extracts Data Notebook SQL cells into a Query Tab', async () => {
    let patrolRenderer!: ReturnType<typeof create>;
    await act(async () => {
      patrolRenderer = create(<AISettingsHealthPatrolPanel overlayTheme={overlayTheme} cardBorder="#e5e7eb" />);
    });
    const patrolBtns = patrolRenderer.root.findAllByType('button');
    await act(async () => {
      patrolBtns[0].props.onClick();
    });
    expect(mockService.AIRunDatabaseHealthPatrol).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(patrolRenderer.toJSON())).toContain('Orders MySQL');

    let nbRenderer!: ReturnType<typeof create>;
    await act(async () => {
      nbRenderer = create(<AISessionNotebookActions sessionId="sess-6" title="GMV" copy={(k) => k} />);
    });
    const openSqlBtn = nbRenderer.root.findAllByType('button')[1];
    await act(async () => {
      openSqlBtn.props.onClick();
    });
    expect(mockService.AIBuildSessionNotebook).toHaveBeenCalledWith('sess-6', 'GMV');
    expect(addedTabs).toHaveLength(1);
    expect(addedTabs[0].query).toContain('SELECT SUM(pay_amount) FROM t_orders;');
  });

  it('registers /dryrun, /lockroot, and /patrol slash commands', () => {
    const cmds = filterAISlashCommands('/').map((c) => c.cmd);
    expect(cmds).toContain('/dryrun');
    expect(cmds).toContain('/lockroot');
    expect(cmds).toContain('/patrol');
  });
});
