import { describe, expect, it } from 'vitest';
import {
  formatDisplayVersion,
  normalizeReleaseLocale,
  parseInlineMarkdownSpans,
  parseReleaseNotes,
} from './releaseNotesParser';

const HUALONG_SPONSOR_NOTICE = [
  '> 💖 **赞助商 · [華龍AI算力](https://gonavi.hualong.online/)**：**2027 元旦充值送好礼**（截止 2027 年 1 月 1 日（周五）22:00）——充 **200 元送 20.27 元**（实到 220.27 元）。',
  '> 📌 活动规则：每人限参与一单（两档任选其一）；须私聊管理员转账充值方可享受福利。',
  '> 📢 提示：错过本次元旦福利，下次充值活动需等到农历正月初八。',
].join('\n');

const BILINGUAL_NOTES = [
  HUALONG_SPONSOR_NOTICE,
  '',
  '### 中文',
  '',
  '- **新增**：提供可选的液态玻璃外观质感与三档界面动效。',
  '- **优化**：重构 Redis 键值浏览器与实时监控面板。',
  '- **修复**：修复数据网格空白列名更新异常。',
  '- **安全**：加固本地凭据加密存储流程。',
  '',
  '### English',
  '',
  '- **New**: Added optional Liquid Glass styling and three UI motion tiers.',
  '- **Improved**: Redesigned the Redis key browser and live instance monitor.',
  '- **Fixed**: Fixed data grid updates when working with blank column names.',
  '- **Security**: Hardened local credential encryption storage.',
].join('\n');

describe('releaseNotesParser', () => {
  it('selects localized language sections and follows the 6-language fallback matrix', () => {
    const zhCN = parseReleaseNotes(BILINGUAL_NOTES, 'zh-CN');
    expect(zhCN.localeUsed).toBe('zh-CN');
    expect(zhCN.items.map((item) => item.category)).toEqual(['feature', 'improve', 'fix', 'security']);
    expect(zhCN.items[0].body).toContain('液态玻璃');

    // zh-TW falls back to zh-CN when zh-TW is absent.
    const zhTW = parseReleaseNotes(BILINGUAL_NOTES, 'zh-TW');
    expect(zhTW.localeUsed).toBe('zh-CN');
    expect(zhTW.items[0].body).toContain('液态玻璃');

    // en-US, ja-JP, de-DE, ru-RU all resolve to en-US when only zh-CN + en-US exist.
    for (const locale of ['en-US', 'ja-JP', 'de-DE', 'ru-RU']) {
      const parsed = parseReleaseNotes(BILINGUAL_NOTES, locale);
      expect(parsed.localeUsed, locale).toBe('en-US');
      expect(parsed.items.map((item) => item.category)).toEqual(['feature', 'improve', 'fix', 'security']);
      expect(parsed.items[0].body).toContain('Liquid Glass');
    }

    // When explicit 6-language sections are provided, each locale picks its native heading.
    const sixLangNotes = [
      '### 中文',
      '- **新增**：简体中文摘要。',
      '### 繁體中文',
      '- **新增**：繁體中文摘要。',
      '### English',
      '- **New**: English summary.',
      '### 日本語',
      '- **新機能**：日本語の要約。',
      '### Deutsch',
      '- **Neu**: Deutsche Zusammenfassung.',
      '### Русский',
      '- **Новое**: Краткое описание на русском.',
    ].join('\n');

    expect(parseReleaseNotes(sixLangNotes, 'zh-TW').localeUsed).toBe('zh-TW');
    expect(parseReleaseNotes(sixLangNotes, 'zh-TW').items[0].body).toContain('繁體中文摘要');
    expect(parseReleaseNotes(sixLangNotes, 'ja-JP').localeUsed).toBe('ja-JP');
    expect(parseReleaseNotes(sixLangNotes, 'ja-JP').items[0].body).toContain('日本語の要約');
    expect(parseReleaseNotes(sixLangNotes, 'de-DE').localeUsed).toBe('de-DE');
    expect(parseReleaseNotes(sixLangNotes, 'de-DE').items[0].body).toContain('Deutsche Zusammenfassung');
    expect(parseReleaseNotes(sixLangNotes, 'ru-RU').localeUsed).toBe('ru-RU');
    expect(parseReleaseNotes(sixLangNotes, 'ru-RU').items[0].body).toContain('Краткое описание');

    // en-US falls back to zh-CN if en-US section is missing.
    const zhOnly = '### 中文\n\n- **修复**：仅中文回退测试。\n';
    const enFallback = parseReleaseNotes(zhOnly, 'en-US');
    expect(enFallback.localeUsed).toBe('zh-CN');
    expect(enFallback.items[0].body).toContain('仅中文回退测试');
  });

  it('preserves sponsor notice with clickable links inside bold text across all locales', () => {
    const enParsed = parseReleaseNotes(BILINGUAL_NOTES, 'en-US');
    expect(enParsed.sponsorLines).toHaveLength(3);
    const firstLine = enParsed.sponsorLines[0];
    const linkSpan = firstLine.find((span) => span.href === 'https://gonavi.hualong.online/');
    expect(linkSpan).toEqual({
      text: '華龍AI算力',
      bold: true,
      href: 'https://gonavi.hualong.online/',
    });
    expect(enParsed.items.some((item) => item.body.includes('華龍AI算力'))).toBe(false);
  });

  it('collects multiple sponsor callouts (HuaLongAI and A6API) with clickable links', () => {
    const multiSponsorNotes = [
      HUALONG_SPONSOR_NOTICE,
      '',
      '> 🎁 **赞助商 · [A6API](https://a6api.ai/?auth=register&aff=oGEr)**：**每天免费 1000 万 Token**——每天自动刷新，天天能用。每邀请 1 位好友注册，再送 1000 万，永不过期！',
      '',
      '### 中文',
      '',
      '- **新增**：支持全新更新日志界面。',
    ].join('\n');

    const parsed = parseReleaseNotes(multiSponsorNotes, 'zh-CN');
    expect(parsed.sponsorLines).toHaveLength(4);
    const a6Line = parsed.sponsorLines[3];
    expect(a6Line.find((span) => span.href === 'https://a6api.ai/?auth=register&aff=oGEr')).toEqual({
      text: 'A6API',
      bold: true,
      href: 'https://a6api.ai/?auth=register&aff=oGEr',
    });
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0].body).toBe('支持全新更新日志界面。');
  });

  it('defensively strips downloads, contributors, provenance, macOS hint, and technical details on GitHub fallback', () => {
    const fullGitHubReleaseBody = [
      '## 📥 下载 GoNavi 1.2.8',
      '',
      '> ✅ **这是正式版（Latest）**：日常使用请下载本页安装包。',
      '',
      '| 你的系统 | 处理器 | 推荐下载 | 其他格式 |',
      '| --- | --- | --- | --- |',
      '| **macOS** | Apple 芯片 | [安装包 .dmg](https://example.com/a.dmg) | — |',
      '',
      '### 🖥️ 无头服务器（纯 Go 二进制 / Docker）',
      '',
      '```bash',
      'tar -xzf GoNavi-1.2.8-Linux-Amd64.tar.gz',
      '# ARM64 机器请改用 GoNavi-1.2.8-Linux-Arm64.tar.gz',
      '# 按需设置 GONAVI_WEB_PASSWORD / GONAVI_WEB_BIND_IP',
      'docker compose up -d',
      '```',
      '',
      '<details>',
      '<summary>命令行版 CLI</summary>',
      '| macOS | ARM64 | [下载](https://example.com/cli.tar.gz) |',
      '</details>',
      '',
      '校验文件：[SHA256SUMS](https://example.com/SHA256SUMS)',
      '',
      '---',
      '',
      HUALONG_SPONSOR_NOTICE,
      '',
      '### 中文',
      '',
      '- **新增**：支持全新更新日志界面。',
      '  - 修改 `internal/app/methods_update.go` 与 `ERROR_BUSY`（技术子项应被过滤）',
      '',
      '#### 技术细节',
      '',
      '- 内部重构了 `releaseNotesParser.ts` 与 `UpdateReleaseNotesModal.tsx`。',
      '',
      '### English',
      '',
      '- **New**: Clean user-facing release notes experience.',
      '',
      '#### Technical Details',
      '',
      '- Refactored `UpdateReleaseNotesModal.tsx` and pipeline scripts.',
      '',
      '### 🙏 贡献者 / Contributors',
      '',
      '感谢以下外部贡献者参与本版本开发： **@OutsideUser**',
      '',
      '---',
      '**完整变更 / Full Changelog**: [v1.2.7...v1.2.8](https://github.com/Syngnat/GoNavi/compare/v1.2.7...v1.2.8)',
      '',
      '## macOS 安装提示',
      '',
      '此版本的 macOS DMG 使用 ad-hoc 签名，未进行 Apple 公证。',
      '',
      '<!-- gonavi-release-provenance {"commit":"abcdef0123456789","runId":42,"schema":1,"tag":"v1.2.8"} -->',
    ].join('\n');

    const zh = parseReleaseNotes(fullGitHubReleaseBody, 'zh-CN');
    expect(zh.items).toHaveLength(1);
    expect(zh.items[0].category).toBe('feature');
    expect(zh.items[0].body).toBe('支持全新更新日志界面。');
    expect(zh.sponsorLines).toHaveLength(3);

    const combinedZh = `${zh.plainText}\n${zh.sponsorLines.map((l) => l.map((s) => s.text).join('')).join('\n')}`;
    expect(combinedZh).not.toContain('下载 GoNavi');
    expect(combinedZh).not.toContain('无头服务器');
    expect(combinedZh).not.toContain('命令行版 CLI');
    expect(combinedZh).not.toContain('SHA256SUMS');
    expect(combinedZh).not.toContain('methods_update.go');
    expect(combinedZh).not.toContain('UpdateReleaseNotesModal.tsx');
    expect(combinedZh).not.toContain('@OutsideUser');
    expect(combinedZh).not.toContain('Full Changelog');
    expect(combinedZh).not.toContain('ad-hoc');
    expect(combinedZh).not.toContain('gonavi-release-provenance');

    const en = parseReleaseNotes(fullGitHubReleaseBody, 'en-US');
    expect(en.items).toHaveLength(1);
    expect(en.items[0].body).toBe('Clean user-facing release notes experience.');
    expect(en.sponsorLines).toHaveLength(3);
  });

  it('handles legacy commit-categorized notes and strips dev header and contributor mentions', () => {
    const devFallbackBody = [
      '## 🧪 测试版本 (Dev Build)',
      '',
      '**版本**: `dev-a1b2c3d`',
      '> ⚠️ 这是开发测试版本，仅供内部测试使用。',
      '',
      '---',
      '',
      HUALONG_SPONSOR_NOTICE,
      '',
      '## ✨ 新功能',
      '',
      '- ✨ feat(export): 新增导出模板 (contributed by **@OutsideUser**)',
      '',
      '## 🐛 问题修复',
      '',
      '- **连接池**：修复长时间空闲后断开重连异常。',
      '',
      '---',
      '**完整变更**: [v1.2.7...dev-a1b2c3d](https://github.com/Syngnat/GoNavi/compare/v1.2.7...dev-a1b2c3d)',
    ].join('\n');

    const parsed = parseReleaseNotes(devFallbackBody, 'zh-CN');
    expect(parsed.localeUsed).toBeNull();
    expect(parsed.sponsorLines).toHaveLength(3);
    expect(parsed.items).toHaveLength(2);
    expect(parsed.items[0].category).toBe('feature');
    expect(parsed.items[0].body).toBe('新增导出模板');
    expect(parsed.items[0].body).not.toContain('@OutsideUser');
    expect(parsed.items[0].body).not.toContain('feat(');
    expect(parsed.items[1].category).toBe('fix');
    expect(parsed.items[1].title).toBe('连接池');
    expect(parsed.items[1].body).toBe('修复长时间空闲后断开重连异常。');
  });

  it('skips fenced code blocks in fallback notes and cleans conventional commit prefixes and PR refs', () => {
    const fallbackWithFenceAndCommits = [
      '## ✨ 新功能',
      '',
      '- ✨ feat(rollback-ui): 新增默认关闭的回滚快照开关 (#1801)',
      '',
      '```bash',
      'export GONAVI_DEBUG=1',
      '# shell comment should not become a heading or item',
      '```',
      '',
      '## 🐛 问题修复',
      '',
      '- 🐛 fix(sidebar): 修复快捷键失效的问题 (#1690)',
      '- fix(ai): honor native reasoning levels (contributed by **@octo-patch**)',
    ].join('\n');

    const parsed = parseReleaseNotes(fallbackWithFenceAndCommits, 'zh-CN');
    expect(parsed.items).toHaveLength(3);
    expect(parsed.items[0]).toMatchObject({ category: 'feature', body: '新增默认关闭的回滚快照开关' });
    expect(parsed.items[1]).toMatchObject({ category: 'fix', body: '修复快捷键失效的问题' });
    expect(parsed.items[2]).toMatchObject({ category: 'fix', body: 'honor native reasoning levels' });
    expect(parsed.plainText).not.toContain('GONAVI_DEBUG');
    expect(parsed.plainText).not.toContain('shell comment');
    expect(parsed.plainText).not.toContain('#1690');
  });

  it('preserves prose brackets/underscores, handles colonless bold categories, and infers category from body for bold lead-ins', () => {
    const notes = [
      '### 中文',
      '',
      '- **新增** 支持 [可选](默认关闭) 开启液态玻璃。',
      '- **修复**：修复 foo__bar 与 a`b 字段名显示异常。',
      '- **连接池**：修复长时间空闲后断开重连异常。',
    ].join('\n');

    const parsed = parseReleaseNotes(notes, 'zh-CN');
    expect(parsed.items).toHaveLength(3);
    expect(parsed.items[0]).toMatchObject({
      category: 'feature',
      title: '',
      body: '支持 [可选](默认关闭) 开启液态玻璃。',
    });
    expect(parsed.items[0].bodySpans.map((s) => s.text).join('')).toBe('支持 [可选](默认关闭) 开启液态玻璃。');
    expect(parsed.items[1]).toMatchObject({
      category: 'fix',
      title: '',
      body: '修复 foo__bar 与 a`b 字段名显示异常。',
    });
    expect(parsed.items[1].bodySpans.map((s) => s.text).join('')).toBe('修复 foo__bar 与 a`b 字段名显示异常。');
    expect(parsed.items[2]).toMatchObject({
      category: 'fix',
      title: '连接池',
      body: '修复长时间空闲后断开重连异常。',
    });
  });

  it('blocks non-http/https link schemes and formats display versions cleanly', () => {
    const spans = parseInlineMarkdownSpans('Check [unsafe](javascript:alert(1)) and [safe](https://gonavi.dev)');
    expect(spans.find((s) => s.text === 'unsafe')?.href).toBeUndefined();
    expect(spans.find((s) => s.text === 'safe')?.href).toBe('https://gonavi.dev');

    expect(formatDisplayVersion('1.2.8')).toBe('v1.2.8');
    expect(formatDisplayVersion('v1.2.8')).toBe('v1.2.8');
    expect(formatDisplayVersion('vv1.2.8')).toBe('v1.2.8');
    expect(formatDisplayVersion('dev-a1b2c3d')).toBe('dev-a1b2c3d');
    expect(formatDisplayVersion('')).toBe('');

    expect(normalizeReleaseLocale('zh-HK')).toBe('zh-TW');
    expect(normalizeReleaseLocale('zh_CN')).toBe('zh-CN');
    expect(normalizeReleaseLocale('ja')).toBe('ja-JP');
    expect(normalizeReleaseLocale('de-AT')).toBe('de-DE');
    expect(normalizeReleaseLocale('ru')).toBe('ru-RU');
    expect(normalizeReleaseLocale('fr-FR')).toBe('en-US');
  });
});
