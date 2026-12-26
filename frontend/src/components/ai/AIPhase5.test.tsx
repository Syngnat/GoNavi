import React from 'react';
import { act, create } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useStore } from '../../store';
import AIChatPrivacyFenceBanner from './AIChatPrivacyFenceBanner';
import AIContextRingMemoryControls from './AIContextRingMemoryControls';
import AISettingsPrivacyFencePanel from './AISettingsPrivacyFencePanel';
import AISettingsSemanticsPanel from './AISettingsSemanticsPanel';
import { filterAISlashCommands } from './aiSlashCommands';

vi.mock('antd', async () => {
  const ReactModule = await import('react');
  const InputComponent = ({
    id,
    value,
    placeholder,
    onChange,
  }: {
    id?: string;
    value?: string;
    placeholder?: string;
    onChange?: (e: { target: { value: string } }) => void;
  }) =>
    ReactModule.createElement('input', {
      id,
      value,
      placeholder,
      onChange: (e: { target: { value: string } }) => onChange?.(e),
    });
  InputComponent.TextArea = ({
    id,
    value,
    onChange,
  }: {
    id?: string;
    value?: string;
    onChange?: (e: { target: { value: string } }) => void;
  }) =>
    ReactModule.createElement('textarea', {
      id,
      value,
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
    Select: ({
      id,
      value,
      options,
      onChange,
    }: {
      id?: string;
      value?: string;
      options?: Array<{ label: string; value: string }>;
      onChange?: (val: string) => void;
    }) =>
      ReactModule.createElement(
        'select',
        { id, value, onChange: (e: { target: { value: string } }) => onChange?.(e.target.value) },
        (options || []).map((opt) =>
          ReactModule.createElement('option', { key: opt.value, value: opt.value }, opt.label),
        ),
      ),
    Switch: ({
      checked,
      disabled,
      onChange,
    }: {
      checked?: boolean;
      disabled?: boolean;
      onChange?: (val: boolean) => void;
    }) =>
      ReactModule.createElement('input', {
        type: 'checkbox',
        checked,
        disabled,
        onChange: () => onChange?.(!checked),
      }),
  };
});

const overlayTheme = {
  titleText: '#111827',
  mutedText: '#6b7280',
  shellBorder: '1px solid rgba(0,0,0,0.08)',
} as any;

describe('Phase 5 AI Security, Context Memory, and Semantic Layer UI', () => {
  const originalWindow = (globalThis as any).window;
  let mockService: Record<string, ReturnType<typeof vi.fn>>;

  beforeEach(() => {
    mockService = {
      AIGetFenceSettings: vi.fn().mockResolvedValue({
        productionAutoFence: true,
        rules: [{ connectionId: 'conn-prod', mode: 'local_only', blockExternalMcp: true, forceValueMasking: true }],
      }),
      AISaveFenceSettings: vi.fn().mockResolvedValue(undefined),
      AIResolveConnectionFence: vi.fn().mockResolvedValue({
        connectionId: 'conn-prod',
        mode: '',
        blockExternalMcp: false,
        forceValueMasking: true,
        forceReadOnly: true,
        productionAutoApplied: true,
      }),
      AIGetSessionContextMemory: vi.fn().mockResolvedValue({
        sessionId: 'sess-1',
        pinnedItems: ['Amounts are stored in cents'],
        compactedThroughSequence: 0,
        compactedMessageCount: 0,
      }),
      AISaveSessionPinnedContext: vi.fn().mockImplementation(async (sessionId: string, pinnedItems: string[]) => ({
        sessionId,
        pinnedItems,
        compactedThroughSequence: 0,
        compactedMessageCount: 0,
      })),
      AICompactAgentSession: vi.fn().mockResolvedValue({
        sessionId: 'sess-1',
        pinnedItems: ['Amounts are stored in cents'],
        compactedThroughSequence: 8,
        compactedMessageCount: 6,
        lastDigestPreview: 'Confirmed Schema: t_orders(id,pay_amount)',
      }),
      AIGetConnectionSemantics: vi.fn().mockResolvedValue({
        connectionId: 'conn-prod',
        businessDomain: 'Fulfillment',
        deprecatedTables: ['orders_bak'],
        codebasePath: 'D:/repo',
        enums: [{ table: 't_orders', column: 'pay_status', values: { '1': 'paid' } }],
      }),
      AIExportConnectionSemanticsYAML: vi.fn().mockResolvedValue('businessDomain: Fulfillment\n'),
      AISaveConnectionSemantics: vi.fn().mockImplementation(async (_id: string, cat: unknown) => cat),
      AIDistillConnectionSemantics: vi.fn().mockResolvedValue({
        addedGoldenQueries: 2,
        addedImplicitJoins: 1,
        catalog: {
          connectionId: 'conn-prod',
          businessDomain: 'Fulfillment',
          goldenQueries: [{ intent: 'Daily GMV', sql: 'SELECT sum(pay_amount) FROM t_orders' }],
        },
      }),
      AIScanCodebaseSemantics: vi.fn().mockResolvedValue({
        connectionId: 'conn-prod',
        codebasePath: 'D:/repo',
        codeEntities: [{ entityName: 'Order', tableName: 't_orders', language: 'go' }],
      }),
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
          id: 'conn-prod',
          name: 'Orders Prod',
          environmentType: 'production',
          config: { type: 'mysql', host: '127.0.0.1', port: 3306 } as any,
        },
      ],
      savedQueries: [
        {
          id: 'sq-1',
          name: 'Daily GMV',
          sql: 'SELECT sum(pay_amount) FROM t_orders',
          connectionId: 'conn-prod',
          dbName: 'orders',
          createdAt: Date.now(),
        },
      ],
    });
  });

  afterEach(() => {
    (globalThis as any).window = originalWindow;
  });

  it('loads, mutates toggles including forceReadOnly, and saves connection-level AI privacy fence settings', async () => {
    let renderer!: ReturnType<typeof create>;
    await act(async () => {
      renderer = create(<AISettingsPrivacyFencePanel overlayTheme={overlayTheme} cardBorder="#e5e7eb" />);
    });
    const text = JSON.stringify(renderer.toJSON());
    expect(text).toContain('Orders Prod (production)');

    // Switches: [0]=productionAutoFence, [1]=blockExternalMcp, [2]=forceValueMasking, [3]=forceReadOnly
    const checkboxes = renderer.root.findAllByProps({ type: 'checkbox' });
    expect(checkboxes.length).toBe(4);
    await act(async () => {
      checkboxes[3].props.onChange(true);
    });

    const saveBtn = renderer.root.findByType('button');
    await act(async () => {
      saveBtn.props.onClick();
    });
    expect(mockService.AISaveFenceSettings).toHaveBeenCalledTimes(1);
    const savedPayload = mockService.AISaveFenceSettings.mock.calls[0][0];
    expect(savedPayload.rules).toEqual([
      expect.objectContaining({
        connectionId: 'conn-prod',
        mode: 'local_only',
        blockExternalMcp: true,
        forceValueMasking: true,
        forceReadOnly: true,
      }),
    ]);
  });

  it('distills golden SQL, preserves enums on save, and rejects stale connection-switch responses in AISettingsSemanticsPanel', async () => {
    useStore.setState({
      connections: [
        {
          id: 'conn-prod',
          name: 'Orders Prod',
          environmentType: 'production',
          config: { type: 'mysql', host: '127.0.0.1', port: 3306 } as any,
        },
        {
          id: 'conn-staging',
          name: 'Orders Staging',
          environmentType: 'test',
          config: { type: 'mysql', host: '127.0.0.1', port: 3307 } as any,
        },
      ],
    });

    let renderer!: ReturnType<typeof create>;
    await act(async () => {
      renderer = create(<AISettingsSemanticsPanel overlayTheme={overlayTheme} cardBorder="#e5e7eb" />);
    });
    const buttons = renderer.root.findAllByType('button');
    // [0]=Scan entities, [1]=Save semantics, [2]=Distill, [3]=Export YAML
    expect(buttons.length).toBeGreaterThanOrEqual(3);

    // Saving preserves non-form fields like enums
    await act(async () => {
      buttons[1].props.onClick();
    });
    expect(mockService.AISaveConnectionSemantics).toHaveBeenCalledWith(
      'conn-prod',
      expect.objectContaining({
        businessDomain: 'Fulfillment',
        enums: [{ table: 't_orders', column: 'pay_status', values: { '1': 'paid' } }],
      }),
    );

    await act(async () => {
      buttons[0].props.onClick();
    });
    expect(mockService.AIScanCodebaseSemantics).toHaveBeenCalledWith('conn-prod', 'D:/repo');

    await act(async () => {
      buttons[2].props.onClick();
    });
    expect(mockService.AIDistillConnectionSemantics).toHaveBeenCalledWith('conn-prod', [
      {
        title: 'Daily GMV',
        sql: 'SELECT sum(pay_amount) FROM t_orders',
        source: 'saved_query',
      },
    ]);

    // Verify stale async load from previous connection is discarded after rapid switch
    let resolveSlowProd!: (val: unknown) => void;
    mockService.AIGetConnectionSemantics
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSlowProd = resolve;
          }),
      )
      .mockResolvedValueOnce({
        connectionId: 'conn-staging',
        businessDomain: 'StagingDomain',
        deprecatedTables: [],
        codebasePath: 'D:/staging',
      });

    const selectEl = renderer.root.findByType('select');
    await act(async () => {
      // Trigger slow reload on conn-staging -> conn-prod -> conn-staging sequence:
      // First switch to conn-staging triggers mockImplementationOnce (slow), then immediately back to conn-prod?
      // Let's switch to conn-staging (slow) then back to conn-prod (fast):
      selectEl.props.onChange({ target: { value: 'conn-staging' } });
    });
    await act(async () => {
      selectEl.props.onChange({ target: { value: 'conn-prod' } });
    });
    await act(async () => {
      resolveSlowProd({
        connectionId: 'conn-staging',
        businessDomain: 'StaleSlowDomain',
        deprecatedTables: [],
        codebasePath: 'D:/stale',
      });
    });
    const renderedInputs = JSON.stringify(renderer.toJSON());
    expect(renderedInputs).toContain('StagingDomain');
    expect(renderedInputs).not.toContain('StaleSlowDomain');
  });

  it('triggers manual session compaction and adds/removes pinned rules in AIContextRingMemoryControls', async () => {
    const copy = (k: string) => k;
    let renderer!: ReturnType<typeof create>;
    await act(async () => {
      renderer = create(<AIContextRingMemoryControls sessionId="sess-1" copy={copy} />);
    });
    expect(JSON.stringify(renderer.toJSON())).toContain('Amounts are stored in cents');

    // Add a new pinned rule
    const textInput = renderer.root.findByType('input');
    await act(async () => {
      textInput.props.onChange({ target: { value: 'Always filter tenant_id' } });
    });
    const buttonsAfterInput = renderer.root.findAllByType('button');
    // buttons: [0]=compact, [1]=add pin, [2]=remove existing pin ('×')
    const addPinBtn = buttonsAfterInput[1];
    await act(async () => {
      addPinBtn.props.onClick();
    });
    expect(mockService.AISaveSessionPinnedContext).toHaveBeenCalledWith('sess-1', [
      'Amounts are stored in cents',
      'Always filter tenant_id',
    ]);

    // Remove the first pin ('×' button on item 0 is at index 2)
    const removeFirstPinBtn = renderer.root.findAllByType('button')[2];
    await act(async () => {
      removeFirstPinBtn.props.onClick();
    });
    expect(mockService.AISaveSessionPinnedContext).toHaveBeenLastCalledWith('sess-1', [
      'Always filter tenant_id',
    ]);

    const compactBtn = renderer.root.findAllByType('button')[0];
    await act(async () => {
      compactBtn.props.onClick();
    });
    expect(mockService.AICompactAgentSession).toHaveBeenCalledWith('sess-1');
    expect(JSON.stringify(renderer.toJSON())).toContain('Confirmed Schema: t_orders(id,pay_amount)');
  });

  it('renders production privacy fence banner when active on connection', async () => {
    const copy = (k: string) => k;
    let renderer!: ReturnType<typeof create>;
    await act(async () => {
      renderer = create(
        <AIChatPrivacyFenceBanner
          connectionId="conn-prod"
          darkMode={false}
          overlayTheme={overlayTheme}
          copy={copy}
        />,
      );
    });
    expect(JSON.stringify(renderer.toJSON())).toContain('ai_chat.privacy_fence.banner.prod_auto');
  });

  it('registers /compact in slash commands', () => {
    const matched = filterAISlashCommands('/comp').map((item) => item.cmd);
    expect(matched).toContain('/compact');
  });
});
