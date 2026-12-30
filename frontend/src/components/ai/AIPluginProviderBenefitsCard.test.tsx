// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({ PluginInvoke: vi.fn() }));
vi.mock('../../../wailsjs/go/app/App', () => host);
vi.mock('../../i18n/runtime', () => ({ syncLanguageRuntime: vi.fn(async () => undefined) }));

import { I18nProvider } from '../../i18n/provider';
import { loadCatalog } from '../../i18n/catalog';
import { useAccountBenefits } from './useAccountBenefits';
import AIPluginProviderBenefitsCard from './AIPluginProviderBenefitsCard';

const PLUGIN_ID = 'com.gonavi.a6api-ai';

beforeAll(async () => {
  await loadCatalog('en-US');
});

const wrap = <T,>(data: T) => ({ success: true, message: '', data: { ok: true, data } });

const sampleBenefits = wrap({
  state: 'ready',
  portalUrl: 'https://a6api.cc/#/free-token',
  freeKey: {
    maskedKey: 'sk-ZTTb****Va1Z',
    active: true,
    apiBaseUrl: 'https://api-a6api.asia/v1',
  },
  usage: {
    available: true,
    todayRequests: 2,
    dailyRequestLimit: 100,
    todayTokens: 362,
    dailyTokenLimit: 10000000,
    todayAttempts: 2,
    dailyAttemptLimit: 300,
    bonusGranted: 50000000,
    bonusRemaining: 50000000,
    resetInSeconds: 3665,
  },
  checkin: {
    enabled: true,
    checkedInToday: false,
    requiredForFree: true,
    captchaRequired: false,
    nextMilestoneIn: 2,
    pendingRewards: 1,
    portalUrl: 'https://a6api.cc/#/free-token',
  },
  models: [
    {
      id: 'gpt-6.2-sol',
      title: 'GPT 6.2 SOL',
      status: 'active',
      hasBudget: true,
      budgetRemainingPercent: 88,
    },
  ],
  invite: {
    enabled: true,
    affCode: 'oGEr',
    inviteUrl: 'https://a6api.ai/?auth=register&aff=oGEr',
    bonusTokensPerInvite: 10000000,
    inviteCount: 5,
    heldCount: 1,
    grantedTotal: 50000000,
    remaining: 50000000,
  },
});

let container: HTMLDivElement;
let root: Root;

function Harness({
  pluginId,
  ready = true,
  onApplyFreeKey,
  onSelectModel,
  onOpenExternalUrl,
}: {
  pluginId?: string;
  ready?: boolean;
  onApplyFreeKey?: (key: string, apiBaseUrl?: string) => void;
  onSelectModel?: (modelId: string) => void;
  onOpenExternalUrl?: (url: string) => void;
}) {
  const benefits = useAccountBenefits(pluginId, ready);
  return (
    <AIPluginProviderBenefitsCard
      benefits={benefits}
      onApplyFreeKey={onApplyFreeKey}
      onSelectModel={onSelectModel}
      onOpenExternalUrl={onOpenExternalUrl}
    />
  );
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

const buttonByText = (label: string) =>
  [...container.querySelectorAll('button')].find((btn) => (btn.textContent ?? '').includes(label));

describe('AIPluginProviderBenefitsCard', () => {
  it('stays hidden when a plugin does not implement account.benefits', async () => {
    host.PluginInvoke.mockResolvedValue({ success: false, message: 'unknown command', data: null });
    await act(async () => {
      root.render(
        <I18nProvider preference="en-US" onPreferenceChange={() => undefined}>
          <Harness pluginId="com.gonavi.hualong-ai" />
        </I18nProvider>,
      );
    });
    expect(container.innerHTML).toBe('');
  });

  it('renders free key, usage meters, active model, check-in, and invite rewards and wires actions', async () => {
    const onApplyFreeKey = vi.fn();
    const onSelectModel = vi.fn();
    const onOpenExternalUrl = vi.fn();
    host.PluginInvoke.mockImplementation(async (_id: string, command: string) => {
      if (command === 'account.benefits') return sampleBenefits;
      if (command === 'account.benefitsCredential') return wrap({ key: 'sk-FULL-FREE-KEY-Va1Z' });
      if (command === 'account.benefitsCheckin') return wrap({ checkedIn: true });
      return { success: false, message: '', data: null };
    });

    await act(async () => {
      root.render(
        <I18nProvider preference="en-US" onPreferenceChange={() => undefined}>
          <Harness
            pluginId={PLUGIN_ID}
            onApplyFreeKey={onApplyFreeKey}
            onSelectModel={onSelectModel}
            onOpenExternalUrl={onOpenExternalUrl}
          />
        </I18nProvider>,
      );
    });

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60));
    });

    expect(container.textContent).toContain('sk-ZTTb****Va1Z');
    expect(container.textContent).toContain('https://api-a6api.asia/v1');
    expect(container.textContent).toContain('50,000,000');
    expect(container.querySelector('[data-rolling-value="50,000,000"]')).not.toBeNull();
    expect(container.querySelector('[data-rolling-value="362"]')).not.toBeNull();
    expect(container.querySelector('[data-rolling-value="5"]')).not.toBeNull();
    expect(container.textContent).toContain('gpt-6.2-sol');
    expect(container.textContent).toContain('https://a6api.ai/?auth=register&aff=oGEr');

    const applyBtn = buttonByText('Use key');
    expect(applyBtn).toBeDefined();
    await act(async () => {
      applyBtn!.click();
    });
    expect(onApplyFreeKey).toHaveBeenCalledWith('sk-FULL-FREE-KEY-Va1Z', 'https://api-a6api.asia/v1');

    const selectBtn = buttonByText('Select');
    expect(selectBtn).toBeDefined();
    await act(async () => {
      selectBtn!.click();
    });
    expect(onSelectModel).toHaveBeenCalledWith('gpt-6.2-sol');

    const checkinBtn = buttonByText('Check in');
    expect(checkinBtn).toBeDefined();
    await act(async () => {
      checkinBtn!.click();
    });
    expect(host.PluginInvoke).toHaveBeenCalledWith(PLUGIN_ID, 'account.benefitsCheckin', '{}');
  });

  it('does not render duplicate activity page buttons once checked in today', async () => {
    const onOpenExternalUrl = vi.fn();
    const checkedInPayload = wrap({
      ...sampleBenefits.data.data,
      checkin: {
        ...sampleBenefits.data.data.checkin,
        checkedInToday: true,
      },
    });
    host.PluginInvoke.mockImplementation(async (_id: string, command: string) => {
      if (command === 'account.benefits') return checkedInPayload;
      return { success: false, message: '', data: null };
    });

    await act(async () => {
      root.render(
        <I18nProvider preference="en-US" onPreferenceChange={() => undefined}>
          <Harness pluginId={PLUGIN_ID} onOpenExternalUrl={onOpenExternalUrl} />
        </I18nProvider>,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60));
    });

    const portalButtons = [...container.querySelectorAll('button')].filter((btn) =>
      (btn.textContent ?? '').includes('Open portal'),
    );
    expect(portalButtons).toHaveLength(1);
    await act(async () => {
      portalButtons[0].click();
    });
    expect(onOpenExternalUrl).toHaveBeenCalledWith('https://a6api.cc/#/free-token');
  });
});
