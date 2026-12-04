// @vitest-environment jsdom
import React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import { t } from '../../i18n';
import { ONBOARDING_GUIDE_STEPS } from '../../utils/onboardingGuideCatalog';
import { buildOverlayWorkbenchTheme } from '../../utils/overlayWorkbenchTheme';
import OnboardingGuideOverlay from './OnboardingGuideOverlay';

vi.mock('react-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-dom')>();
  return {
    ...actual,
    createPortal: (node: React.ReactNode) => node,
  };
});

vi.mock('../../i18n/provider', () => ({
  useI18n: () => ({ t }),
  useOptionalI18n: () => ({ t }),
}));

vi.mock('@ant-design/icons', async () => {
  const ReactModule = await import('react');
  const Icon = (props: Record<string, unknown>) => ReactModule.createElement('i', props);
  return {
    AppstoreOutlined: Icon,
    ArrowRightOutlined: Icon,
    CheckCircleFilled: Icon,
    CheckSquareFilled: Icon,
    CloseOutlined: Icon,
    CloudSyncOutlined: Icon,
    CompassOutlined: Icon,
    DatabaseOutlined: Icon,
    HolderOutlined: Icon,
    LockOutlined: Icon,
    PlayCircleFilled: Icon,
    SearchOutlined: Icon,
    SettingOutlined: Icon,
    SwapOutlined: Icon,
    ThunderboltOutlined: Icon,
  };
});

const overlayTheme = buildOverlayWorkbenchTheme(false);

const findButtonContainingText = (
  root: ReactTestInstance,
  text: string,
): ReactTestInstance | undefined =>
  root.findAll((node) => {
    if (node.type !== 'button') return false;
    const textNodes = node.findAll(
      (child) => typeof child.children?.[0] === 'string' && child.children.join('').includes(text),
    );
    return textNodes.length > 0;
  })[0];

describe('OnboardingGuideOverlay', () => {
  it('renders centered visual card when no target element exists and handles step navigation and skip', () => {
    const onStepChange = vi.fn();
    const onSkip = vi.fn();
    const onComplete = vi.fn();
    const onAction = vi.fn();

    let renderer: ReactTestRenderer;
    act(() => {
      renderer = create(
        <OnboardingGuideOverlay
          open
          mode="full"
          steps={ONBOARDING_GUIDE_STEPS}
          currentIndex={1}
          darkMode={false}
          overlayTheme={overlayTheme}
          onStepChange={onStepChange}
          onSkip={onSkip}
          onComplete={onComplete}
          onAction={onAction}
        />,
      );
    });

    const dialog = renderer!.root.find((n) => n.props['data-onboarding-overlay'] === 'true');
    expect(dialog.props['data-onboarding-step']).toBe('top-toolbar-customization');
    expect(dialog.props['data-onboarding-mode']).toBe('centered');

    const visual = renderer!.root.find((n) => n.props['data-visual'] === 'top-toolbar');
    expect(visual).toBeDefined();

    const customizeBtn = findButtonContainingText(
      renderer!.root,
      t('onboarding.guide.action.customize_top_toolbar'),
    );
    const nextBtn = findButtonContainingText(renderer!.root, t('onboarding.guide.action.next'));
    const skipBtn = findButtonContainingText(renderer!.root, t('onboarding.guide.action.skip'));

    expect(customizeBtn).toBeDefined();
    expect(nextBtn).toBeDefined();
    expect(skipBtn).toBeDefined();

    act(() => {
      customizeBtn!.props.onClick();
      nextBtn!.props.onClick();
      skipBtn!.props.onClick();
    });

    expect(onAction).toHaveBeenCalledWith('open-layout-settings');
    expect(onStepChange).toHaveBeenCalledWith(2);
    expect(onSkip).toHaveBeenCalledTimes(1);

    act(() => {
      renderer!.unmount();
    });
  });

  it('calls onComplete on last step finish button and supports Escape / ArrowRight keys', () => {
    const onStepChange = vi.fn();
    const onSkip = vi.fn();
    const onComplete = vi.fn();

    let renderer: ReactTestRenderer;
    act(() => {
      renderer = create(
        <OnboardingGuideOverlay
          open
          mode="full"
          steps={ONBOARDING_GUIDE_STEPS}
          currentIndex={ONBOARDING_GUIDE_STEPS.length - 1}
          darkMode={false}
          overlayTheme={overlayTheme}
          onStepChange={onStepChange}
          onSkip={onSkip}
          onComplete={onComplete}
          onAction={vi.fn()}
        />,
      );
    });

    const finishBtn = findButtonContainingText(
      renderer!.root,
      t('onboarding.guide.action.finish'),
    );
    expect(finishBtn).toBeDefined();

    act(() => {
      finishBtn!.props.onClick();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });

    expect(onComplete).toHaveBeenCalledTimes(2);
    expect(onSkip).toHaveBeenCalledTimes(1);

    act(() => {
      renderer!.unmount();
    });
  });
});
