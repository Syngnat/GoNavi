import React from 'react';
import { create, act, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../wailsjs/runtime', () => ({
  BrowserOpenURL: vi.fn(),
}));

vi.mock('../i18n', () => ({
  t: (key: string, params?: Record<string, string | number>) =>
    (params && Object.keys(params).length > 0 ? `${key}:${JSON.stringify(params)}` : key),
}));

vi.mock('./common/ResizableDraggableModal', () => ({
  default: ({ open, title, children, footer, centered, style }: any) => (
    open ? (
      <div
        data-testid="release-notes-modal"
        data-centered={centered ? 'true' : 'false'}
        data-has-top-offset={style?.top == null ? 'false' : 'true'}
      >
        <div data-testid="release-notes-title">{title}</div>
        <div data-testid="release-notes-body">{children}</div>
        <div data-testid="release-notes-footer">{footer}</div>
      </div>
    ) : null
  ),
}));

import { BrowserOpenURL } from '../../wailsjs/runtime';
import UpdateReleaseNotesModal from './UpdateReleaseNotesModal';

const collectText = (value: unknown): string => {
  if (value == null || typeof value === 'boolean') return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map(collectText).join('');
  if (typeof value === 'object' && value && 'children' in (value as any)) {
    return collectText((value as any).children);
  }
  if (typeof value === 'object' && value && 'props' in (value as any)) {
    return collectText((value as any).props?.children);
  }
  return '';
};

describe('UpdateReleaseNotesModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders markdown release notes body when provided', () => {
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(
        <UpdateReleaseNotesModal
          open
          onClose={() => undefined}
          version="0.9.0"
          channel="latest"
          releaseNotes={"## Feature\n\n- ship in-app release notes\n"}
          releaseNotesUrl="https://github.com/Syngnat/GoNavi/releases/tag/v0.9.0"
        />,
      );
    });
    const modal = renderer.root.findByProps({ 'data-testid': 'release-notes-modal' });
    const text = collectText(modal);
    expect(text).toContain('app.about.release_notes.modal.title');
    expect(text).toContain('0.9.0');
    expect(text).toContain('ship in-app release notes');
    expect(text).toContain('app.about.release_notes.modal.open_github');
    expect(modal.props['data-centered']).toBe('true');
    expect(modal.props['data-has-top-offset']).toBe('false');
  });

  it('shows empty state when notes body is missing', () => {
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(
        <UpdateReleaseNotesModal
          open
          onClose={() => undefined}
          releaseNotesUrl="https://github.com/Syngnat/GoNavi/releases/latest"
        />,
      );
    });
    const modal = renderer.root.findByProps({ 'data-testid': 'release-notes-modal' });
    const text = collectText(modal);
    expect(text).toContain('app.about.release_notes.modal.empty_with_link');
  });

  it('renders download progress section alongside notes', () => {
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(
        <UpdateReleaseNotesModal
          open
          onClose={() => undefined}
          version="0.9.1"
          releaseNotes={"## Feature\n\n- combined download panel\n"}
          downloadProgress={{
            status: 'downloading',
            percent: 42,
            downloaded: 42,
            total: 100,
            message: 'downloading…',
          }}
          formatBytes={(value) => `${value}B`}
        />,
      );
    });
    const modal = renderer.root.findByProps({ 'data-testid': 'release-notes-modal' });
    const text = collectText(modal);
    expect(text).toContain('app.about.release_notes.modal.download_section');
    expect(text).toContain('combined download panel');
    expect(text).toContain('42B / 100B');
  });

  it('renders a canceled download as a neutral state without byte counters', () => {
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(
        <UpdateReleaseNotesModal
          open
          onClose={() => undefined}
          version="0.9.1"
          releaseNotes={"## Feature\n\n- cancel a stalled download\n"}
          downloadProgress={{
            status: 'canceled',
            percent: 42,
            downloaded: 42,
            total: 100,
            message: 'app.about.download_progress.canceled',
          }}
          formatBytes={(value) => `${value}B`}
        />,
      );
    });
    const modal = renderer.root.findByProps({ 'data-testid': 'release-notes-modal' });
    const text = collectText(modal);
    // 取消态只说明「可以重来」：既不显示中断时的字节数，也不能当成下载完成。
    expect(text.split('app.about.download_progress.canceled')).toHaveLength(2);
    expect(text).not.toContain('42B / 100B');
    expect(text).not.toContain('app.about.download_progress.complete_hint');
  });

  it('selects localized bilingual notes, renders sponsor card with clickable link, and strips technical details', () => {
    const releaseBody = [
      '## 📥 下载 GoNavi 1.2.8',
      '',
      '| 你的系统 | 推荐下载 |',
      '| --- | --- |',
      '| macOS | [DMG](https://example.com/a.dmg) |',
      '',
      '---',
      '',
      '> 💖 **赞助商 · [華龍AI算力](https://gonavi.hualong.online/)**：**2027 元旦充值送好礼**。',
      '> 📌 活动规则：每人限参与一单。',
      '',
      '### 中文',
      '',
      '- **新增**：全新面向普通用户的更新日志弹窗。',
      '- **修复**：修复空白列名更新异常。',
      '',
      '#### 技术细节',
      '',
      '- 修改了 `internal/app/methods_update.go` 与 `UpdateReleaseNotesModal.tsx`。',
      '',
      '### English',
      '',
      '- **New**: Clean user-friendly in-app release notes dialog.',
      '- **Fixed**: Fixed updates on blank column names.',
      '',
      '#### Technical Details',
      '',
      '- Refactored internal update parser.',
      '',
      '### 🙏 贡献者 / Contributors',
      '',
      '感谢外部贡献者：**@OutsideUser**',
      '',
      '## macOS 安装提示',
      '',
      '未进行 Apple 公证。',
      '',
      '<!-- gonavi-release-provenance {"schema":1,"tag":"v1.2.8"} -->',
    ].join('\n');

    let zhRenderer!: ReactTestRenderer;
    act(() => {
      zhRenderer = create(
        <UpdateReleaseNotesModal
          open
          onClose={() => undefined}
          currentVersion="1.2.7"
          version="vv1.2.8"
          channel="latest"
          locale="zh-CN"
          releaseNotes={releaseBody}
          releaseNotesUrl="https://github.com/Syngnat/GoNavi/releases/tag/v1.2.8"
        />,
      );
    });
    const zhModal = zhRenderer.root.findByProps({ 'data-testid': 'release-notes-modal' });
    const zhText = collectText(zhModal);
    expect(zhText).toContain('GoNavi v1.2.8');
    expect(zhText).toContain('v1.2.7 → v1.2.8');
    expect(zhText).not.toContain('vv1.2.8');
    expect(zhText).toContain('全新面向普通用户的更新日志弹窗');
    expect(zhText).toContain('app.about.release_notes.category.feature');
    expect(zhText).toContain('app.about.release_notes.category.fix');
    expect(zhText).not.toContain('Clean user-friendly in-app release notes dialog');
    expect(zhText).not.toContain('methods_update.go');
    expect(zhText).not.toContain('技术细节');
    expect(zhText).not.toContain('@OutsideUser');
    expect(zhText).not.toContain('Apple 公证');
    expect(zhText).not.toContain('gonavi-release-provenance');
    expect(zhText).not.toContain('下载 GoNavi');

    const sponsorCard = zhRenderer.root.findByProps({ 'data-testid': 'release-notes-sponsor' });
    const sponsorText = collectText(sponsorCard);
    expect(sponsorText).toContain('app.about.release_notes.sponsor.badge');
    expect(sponsorText).toContain('華龍AI算力');

    const sponsorLink = sponsorCard.findByType('a');
    act(() => {
      sponsorLink.props.onClick({ preventDefault: vi.fn() });
    });
    expect(BrowserOpenURL).toHaveBeenCalledWith('https://gonavi.hualong.online/');

    // English and ja-JP resolve to the English section while preserving the sponsor card.
    for (const locale of ['en-US', 'ja-JP', 'de-DE', 'ru-RU']) {
      let localizedRenderer!: ReactTestRenderer;
      act(() => {
        localizedRenderer = create(
          <UpdateReleaseNotesModal
            open
            onClose={() => undefined}
            version="v1.2.8"
            channel="dev"
            locale={locale}
            releaseNotes={releaseBody}
          />,
        );
      });
      const localizedText = collectText(localizedRenderer.root.findByProps({ 'data-testid': 'release-notes-modal' }));
      expect(localizedText, locale).toContain('Clean user-friendly in-app release notes dialog');
      expect(localizedText, locale).toContain('app.about.release_notes.channel.dev');
      expect(localizedText, locale).not.toContain('全新面向普通用户的更新日志弹窗');
      expect(localizedText, locale).not.toContain('Refactored internal update parser');
      expect(localizedText, locale).toContain('華龍AI算力');
    }
  });

  it('avoids duplicate GoNavi prefix on releaseName fallback and updates content live when locale changes', () => {
    const bilingual = [
      '### 中文',
      '',
      '- **新增**：中文摘要内容。',
      '',
      '### English',
      '',
      '- **New**: English summary content.',
    ].join('\n');

    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(
        <UpdateReleaseNotesModal
          open
          onClose={() => undefined}
          releaseName="GoNavi v1.2.8"
          locale="zh-CN"
          releaseNotes={bilingual}
        />,
      );
    });
    let text = collectText(renderer.root.findByProps({ 'data-testid': 'release-notes-modal' }));
    expect(text).toContain('GoNavi v1.2.8');
    expect(text).not.toContain('GoNavi GoNavi');
    expect(text).toContain('中文摘要内容');
    expect(text).not.toContain('English summary content');

    // Switch locale live while the modal stays open.
    act(() => {
      renderer.update(
        <UpdateReleaseNotesModal
          open
          onClose={() => undefined}
          releaseName="GoNavi v1.2.8"
          locale="en-US"
          releaseNotes={bilingual}
        />,
      );
    });
    text = collectText(renderer.root.findByProps({ 'data-testid': 'release-notes-modal' }));
    expect(text).toContain('English summary content');
    expect(text).not.toContain('中文摘要内容');

    // Also normalize duplicate v prefix inside download progress title.
    act(() => {
      renderer.update(
        <UpdateReleaseNotesModal
          open
          onClose={() => undefined}
          version="vv1.2.8"
          locale="zh-TW"
          releaseNotes={bilingual}
          downloadProgress={{ status: 'downloading', percent: 35, downloaded: 35, total: 100 }}
        />,
      );
    });
    text = collectText(renderer.root.findByProps({ 'data-testid': 'release-notes-modal' }));
    expect(text).toContain('app.about.download_progress.title_with_version:{"version":"v1.2.8"}');
    expect(text).toContain('GoNavi v1.2.8');
    expect(text).not.toContain('vv1.2.8');
    expect(text).toContain('中文摘要内容');
  });
});
