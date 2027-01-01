// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../wailsjs/runtime', () => ({
  BrowserOpenURL: vi.fn(),
}));

vi.mock('../../hooks/useDownloadSourceLatencies', () => ({
  useDownloadSourceLatencies: () => ({
    latencies: {
      aliyun: { reachable: true, latencyMs: 18, probedHost: 'download.aliyun.example', viaProxy: false },
    },
    probing: false,
    refresh: vi.fn(),
  }),
}));

vi.mock('../../components/DownloadSourceSelect', async () => {
  const actual = await vi.importActual<typeof import('../../components/DownloadSourceSelect')>(
    '../../components/DownloadSourceSelect',
  );
  return {
    ...actual,
    default: ({ value, onChange }: { value?: string; onChange: (source: 'aliyun' | 'bero' | 'github') => void }) => (
      <button
        type="button"
        data-testid="mock-download-source-select"
        data-value={value}
        onClick={() => onChange('bero')}
      >
        {value}
      </button>
    ),
  };
});

vi.mock('../../utils/onboardingGuideCatalog', () => ({
  openOnboardingGuide: vi.fn(),
}));

import { BrowserOpenURL } from '../../../wailsjs/runtime';
import { openOnboardingGuide } from '../../utils/onboardingGuideCatalog';
import { AboutGoNaviWorkbench, type AboutGoNaviWorkbenchProps } from './AboutGoNaviWorkbench';
import { resolveMirrorLatencyTier } from './AboutWorkbenchHero';

const tMock = (key: string, params?: Record<string, string | number>) => (
  params && Object.keys(params).length > 0 ? `${key}:${JSON.stringify(params)}` : key
);

const collectText = (value: unknown): string => {
  if (value == null || typeof value === 'boolean') return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map(collectText).join('');
  if (typeof value === 'object' && value && 'children' in (value as { children?: unknown })) {
    return collectText((value as { children?: unknown }).children);
  }
  if (typeof value === 'object' && value && 'props' in (value as { props?: { children?: unknown } })) {
    return collectText((value as { props?: { children?: unknown } }).props?.children);
  }
  return '';
};

const buildBaseProps = (overrides: Partial<AboutGoNaviWorkbenchProps> = {}): AboutGoNaviWorkbenchProps => ({
  t: tMock,
  darkMode: false,
  aboutLoading: false,
  aboutDisplayVersion: 'dev-local',
  aboutInfo: {
    version: 'dev-local',
    author: 'Syngnat',
    repoUrl: 'https://github.com/Syngnat/GoNavi',
    issueUrl: 'https://github.com/Syngnat/GoNavi/issues',
    releaseUrl: 'https://github.com/Syngnat/GoNavi/releases',
  },
  lastUpdateInfo: {
    hasUpdate: true,
    currentVersion: 'dev-local',
    latestVersion: 'dev-468c82e',
    channel: 'dev',
    packageType: 'dmg',
    releasePublishedAt: '2026-12-30T03:17:00Z',
    releaseNotesUrl: 'https://github.com/Syngnat/GoNavi/releases/tag/dev-latest',
    releaseNotes: [
      '> 💖 **赞助商 · [華龍AI算力](https://gonavi.hualong.online/)**：**2027 元旦充值送好礼**。',
      '',
      '### 中文',
      '',
      '- **新增**：为导入与同步入口新增回滚快照开关。',
      '- **修复**：修复 macOS 冷启动偶发闪退问题。',
      '',
      '### English',
      '',
      '- **New**: Added rollback snapshot toggle.',
    ].join('\n'),
  },
  updateChannel: 'dev',
  isUpdateChannelLoading: false,
  isUpdateChannelSaving: false,
  changeUpdateChannel: vi.fn(),
  autoCheckForUpdates: true,
  setAutoCheckForUpdates: vi.fn(),
  autoCheckForUpdatesIntervalMinutes: 30,
  setAutoCheckForUpdatesIntervalMinutes: vi.fn(),
  downloadSource: 'aliyun',
  downloadSourceSaving: false,
  handleDownloadSourceChange: vi.fn(),
  installMode: 'unknown',
  isCheckingForUpdates: false,
  isBackgroundProgressForLatestUpdate: false,
  isLatestUpdateDownloaded: false,
  updateDownloadProgress: {
    open: false,
    version: '',
    key: '',
    status: 'idle',
    percent: 0,
    downloaded: 0,
    total: 0,
    message: '',
  },
  updateDownloadActionLabel: 'app.about.action.download_update',
  updateInstallActionLabel: 'app.about.action.restart_to_update',
  hasUnreadReleaseNotes: true,
  onMarkReleaseNotesRead: vi.fn(),
  checkForUpdates: vi.fn(),
  muteLatestUpdate: vi.fn(),
  showUpdateDownloadProgress: vi.fn(),
  handleDownloadUpdateWithNotes: vi.fn(),
  openDownloadedUpdateDirectory: vi.fn(),
  handleInstallUpdateRequest: vi.fn(),
  ...overrides,
});

describe('AboutGoNaviWorkbench', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders dual-pane upgrade pipeline, policy Bento cards, project hub, and persistent release notes inspector with rose sponsor card', () => {
    const props = buildBaseProps();
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<AboutGoNaviWorkbench {...props} />);
    });

    const fullText = collectText(renderer.root);
    expect(fullText).toContain('GoNavi');
    expect(fullText).toContain('Syngnat');
    expect(fullText).toContain('dev-local');
    expect(fullText).toContain('dev-468c82e');
    const latencyCounter = renderer.root.findByProps({ 'data-rolling-value': '18' });
    expect(latencyCounter.props['aria-label']).toBe('18');
    const mirrorNode = renderer.root.findByProps({ 'data-testid': 'about-mirror-pipeline-node' });
    expect(mirrorNode.props['data-latency-tier']).toBe('fast');
    expect(String(mirrorNode.props.className)).toContain('is-mirror-node');
    expect(String(mirrorNode.props.className)).toContain('is-latency-fast');
    expect(fullText).toContain('app.about.package_type.dmg');
    expect(fullText).toContain('app.about.workbench.banner_ready');
    expect(fullText).toContain('app.about.field.update_channel');
    expect(fullText).toContain('driver_manager.mirror_source.label');
    expect(fullText).toContain('app.about.field.auto_check_updates');
    expect(fullText).toContain('app.about.field.auto_check_interval');

    const inspector = renderer.root.findByProps({ 'data-testid': 'about-release-notes-inspector' });
    const inspectorText = collectText(inspector);
    expect(inspectorText).toContain('为导入与同步入口新增回滚快照开关');
    expect(inspectorText).toContain('修复 macOS 冷启动偶发闪退问题');
    expect(inspectorText).toContain('app.about.release_notes.category.feature');
    expect(inspectorText).toContain('app.about.release_notes.category.fix');

    const sponsor = renderer.root.findByProps({ 'data-testid': 'about-inspector-sponsor' });
    const sponsorText = collectText(sponsor);
    expect(sponsorText).toContain('app.about.release_notes.sponsor.badge');
    expect(sponsorText).toContain('華龍AI算力');

    const sponsorLink = sponsor.findByType('a');
    act(() => {
      sponsorLink.props.onClick({ preventDefault: vi.fn() });
    });
    expect(BrowserOpenURL).toHaveBeenCalledWith('https://gonavi.hualong.online/');
  });

  it('triggers channel switch, mirror change, check/download/mute actions, and onboarding tour cleanly', () => {
    const props = buildBaseProps();
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<AboutGoNaviWorkbench {...props} />);
    });

    const latestRadio = renderer.root.findAllByType('button').find(
      (btn) => btn.props.role === 'radio' && btn.props['aria-checked'] === false,
    );
    expect(latestRadio).toBeDefined();
    act(() => {
      latestRadio!.props.onClick();
    });
    expect(props.changeUpdateChannel).toHaveBeenCalledWith('latest');

    const mirrorBtn = renderer.root.findByProps({ 'data-testid': 'mock-download-source-select' });
    act(() => {
      mirrorBtn.props.onClick();
    });
    expect(props.handleDownloadSourceChange).toHaveBeenCalledWith('bero');

    const onboardingTile = renderer.root.findByProps({ 'data-project-tile': 'onboarding' });
    expect(onboardingTile).toBeDefined();
    act(() => {
      onboardingTile.props.onClick();
    });
    expect(openOnboardingGuide).toHaveBeenCalledWith({ mode: 'full' });

    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });
    const qqTile = renderer.root.findByProps({ 'data-project-tile': 'qq_group' });
    expect(collectText(qqTile)).toContain('app.about.project.qq_group.title');
    act(() => {
      qqTile.props.onClick();
    });
    expect(writeTextMock).toHaveBeenCalledWith('app.about.project.qq_group.id');

    const hualongCard = renderer.root.findByProps({ 'data-sponsor-card': 'hualong' });
    act(() => {
      hualongCard.props.onClick();
    });
    expect(BrowserOpenURL).toHaveBeenCalledWith('https://gonavi.hualong.online/');

    const a6apiCard = renderer.root.findByProps({ 'data-sponsor-card': 'a6api' });
    act(() => {
      a6apiCard.props.onClick();
    });
    expect(BrowserOpenURL).toHaveBeenCalledWith('https://a6api.ai/?auth=register&aff=oGEr');
    expect(renderer.root.findAllByProps({ 'data-testid': 'about-sponsors-invite-btn' })).toHaveLength(0);

    const checkBtn = renderer.root.findAllByType('button').find(
      (btn) => collectText(btn).includes('app.about.action.check_updates'),
    );
    expect(checkBtn).toBeDefined();
    act(() => {
      checkBtn!.props.onClick();
    });
    // About workbench already shows persistent right-side Release Notes; manual check must not pop a duplicate modal.
    expect(props.checkForUpdates).toHaveBeenCalledWith(false, false);

    const inspector = renderer.root.findByProps({ 'data-testid': 'about-release-notes-inspector' });
    const inspectorButtons = inspector.findAllByType('button');
    // Only the GitHub external link button remains; duplicate expand & view-modal buttons are removed.
    expect(inspectorButtons).toHaveLength(1);
    expect(inspectorButtons[0].props['aria-label']).toBe('app.about.release_notes.modal.open_github');
  });

  it('enforces Liquid Glass gating across settings nav, hero, policy cards, floating right release notes inspector, and rose sponsor callout', () => {
    const css = readFileSync(
      resolve(process.cwd(), 'src/styles/v2ThemeWorkbench/v2-theme-workbench-16-v2-about-inspector-glass.css'),
      'utf8',
    );
    expect(css).toContain('body[data-liquid-glass="on"] .gn-v2-about-hero');
    expect(css).toContain('body[data-liquid-glass="on"] .gn-v2-about-card');
    expect(css).toContain('body[data-liquid-glass="on"] .gn-v2-about-sponsor-tile');
    expect(css).toContain('body[data-liquid-glass="on"] .gn-v2-about-inspector');
    expect(css).toContain('body[data-liquid-glass="on"] .gn-v2-about-inspector .gn-v2-update-notes-sponsor');
    expect(css).toContain('rgba(244, 114, 182,');
    expect(css).toContain('@keyframes gn-about-mirror-flow');
    expect(css).toContain('.gn-v2-about-pipe-node.is-mirror-node.is-latency-fast');
    expect(css).toContain('.gn-v2-about-pipe-node.is-mirror-node.is-latency-medium');
    expect(css).toContain('.gn-v2-about-pipe-node.is-mirror-node.is-latency-slow');
    expect(css).toContain('.gn-v2-about-pipe-node.is-mirror-node.is-latency-probing');
    expect(css).toContain('body[data-liquid-glass="on"] .gn-v2-about-pipe-node.is-mirror-node');
    expect(css).toContain('.ant-tabs-tabpane-hidden .gn-v2-about-pipe-node.is-mirror-node::before');
    expect(css).not.toMatch(/background:\s*var\(--gn-bg-panel\)\s*;/);

    const workbenchCss = readFileSync(
      resolve(process.cwd(), 'src/styles/v2ThemeWorkbench/v2-theme-workbench-15-v2-about-workbench.css'),
      'utf8',
    );
    expect(workbenchCss).toContain('.gn-v2-about-shell .gonavi-about-download-source::before');

    const glassControlsCss = readFileSync(
      resolve(process.cwd(), 'src/styles/motion/liquidGlassControls.css'),
      'utf8',
    );
    expect(glassControlsCss).toContain('.gn-settings-tree-active-pill');

    const glassShellCss = readFileSync(
      resolve(process.cwd(), 'src/styles/motion/liquidGlassShell.css'),
      'utf8',
    );
    expect(glassShellCss).toContain('.gn-v2-main-tabs > .ant-tabs-nav');
    expect(glassShellCss).toContain('.gonavi-settings-center-workbench .gonavi-settings-center-groups');
    expect(glassShellCss).toContain('.gn-v2-app-sider [data-sidebar-content="true"]');
    expect(glassShellCss).toContain('gap: 1px !important;');
  });

  it('keeps the workbench and release notes mounted without layout flicker or check-button spinner while switching channels', () => {
    const props = buildBaseProps();
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<AboutGoNaviWorkbench {...props} />);
    });

    const findCheckButton = () => renderer.root.findAllByType('button').find(
      (btn) => collectText(btn).includes('app.about.action.check_updates'),
    );

    // Simulate channel switch: both isUpdateChannelSaving and internal isCheckingForUpdates are true.
    act(() => {
      renderer.update(
        <AboutGoNaviWorkbench
          {...props}
          updateChannel="latest"
          isUpdateChannelSaving
          isCheckingForUpdates
          lastUpdateInfo={null}
          aboutLoading
        />,
      );
    });

    const inspector = renderer.root.findByProps({ 'data-testid': 'about-release-notes-inspector' });
    const inspectorText = collectText(inspector);
    expect(inspectorText).toContain('为导入与同步入口新增回滚快照开关');
    expect(inspectorText).not.toContain('app.about.workbench.inspector.empty_unchecked');

    const checkBtnDuringChannelSwitch = findCheckButton();
    expect(checkBtnDuringChannelSwitch).toBeDefined();
    expect(String(checkBtnDuringChannelSwitch!.props.className || '')).not.toContain('ant-btn-loading');

    // Manual update check (not a channel switch) still displays the loading spinner on the Check Updates button.
    act(() => {
      renderer.update(
        <AboutGoNaviWorkbench
          {...props}
          isUpdateChannelSaving={false}
          isCheckingForUpdates
        />,
      );
    });
    const checkBtnDuringManualCheck = findCheckButton();
    expect(checkBtnDuringManualCheck).toBeDefined();
    expect(String(checkBtnDuringManualCheck!.props.className || '')).toContain('ant-btn-loading');
  });

  it('classifies mirror TCPing latency into fast, medium, slow, and probing flow tiers', () => {
    expect(resolveMirrorLatencyTier(undefined)).toBe('probing');
    expect(resolveMirrorLatencyTier({ reachable: true, latencyMs: 21 })).toBe('fast');
    expect(resolveMirrorLatencyTier({ reachable: true, latencyMs: 500 })).toBe('fast');
    expect(resolveMirrorLatencyTier({ reachable: true, latencyMs: 780 })).toBe('medium');
    expect(resolveMirrorLatencyTier({ reachable: true, latencyMs: 1200 })).toBe('medium');
    expect(resolveMirrorLatencyTier({ reachable: true, latencyMs: 1550 })).toBe('slow');
    expect(resolveMirrorLatencyTier({ reachable: false, latencyMs: 0 })).toBe('slow');
  });

  it('clears unread release notes on display, drops stale channel notes after failed switch, and renders accurate inspector footer captions', () => {
    const onMarkReleaseNotesRead = vi.fn();
    const props = buildBaseProps({ onMarkReleaseNotesRead });
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<AboutGoNaviWorkbench {...props} />);
    });
    expect(onMarkReleaseNotesRead).toHaveBeenCalledTimes(1);

    // Channel switch finishes with null update info (network error) -> clears stale dev snapshot.
    act(() => {
      renderer.update(
        <AboutGoNaviWorkbench
          {...props}
          updateChannel="latest"
          isUpdateChannelSaving={false}
          isCheckingForUpdates={false}
          lastUpdateInfo={null}
        />,
      );
    });
    const uncheckedInspector = renderer.root.findByProps({ 'data-testid': 'about-release-notes-inspector' });
    const uncheckedText = collectText(uncheckedInspector);
    expect(uncheckedText).toContain('app.about.workbench.inspector.empty_unchecked');
    expect(uncheckedText).toContain('app.about.update_status.not_checked');
    expect(uncheckedText).not.toContain('app.about.workbench.inspector.footer_latest');

    // Subsequent manual retry must NOT resurrect old dev channel notes.
    act(() => {
      renderer.update(
        <AboutGoNaviWorkbench
          {...props}
          updateChannel="latest"
          isUpdateChannelSaving={false}
          isCheckingForUpdates
          lastUpdateInfo={null}
        />,
      );
    });
    expect(collectText(renderer.root.findByProps({ 'data-testid': 'about-release-notes-inspector' }))).not.toContain(
      '为导入与同步入口新增回滚快照开关',
    );

    // Update available without packageType shows ready banner text instead of misleading footer_latest.
    act(() => {
      renderer.update(
        <AboutGoNaviWorkbench
          {...props}
          updateChannel="latest"
          isCheckingForUpdates={false}
          lastUpdateInfo={{
            ...props.lastUpdateInfo!,
            channel: 'latest',
            latestVersion: '1.3.0',
            packageType: '',
          }}
        />,
      );
    });
    const readyNoPackageText = collectText(renderer.root.findByProps({ 'data-testid': 'about-release-notes-inspector' }));
    expect(readyNoPackageText).toContain('app.about.workbench.banner_ready');
    expect(readyNoPackageText).not.toContain('app.about.workbench.inspector.footer_latest');
  });
});
