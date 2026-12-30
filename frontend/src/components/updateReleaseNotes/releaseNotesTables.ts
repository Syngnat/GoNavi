import type { SupportedLanguage } from '../../i18n/types';

export type ReleaseNoteCategory = 'feature' | 'improve' | 'fix' | 'security' | 'general';

export type ExcludedSectionKind = 'preamble' | 'technical' | 'tail';

export const LANGUAGE_HEADING_MAP: Record<string, SupportedLanguage> = {
  '中文': 'zh-CN',
  '简体中文': 'zh-CN',
  '中文说明': 'zh-CN',
  '更新说明': 'zh-CN',
  'zh': 'zh-CN',
  'zh-cn': 'zh-CN',
  'zh-hans': 'zh-CN',
  'simplified chinese': 'zh-CN',
  'chinese': 'zh-CN',
  '繁體中文': 'zh-TW',
  '繁体中文': 'zh-TW',
  '正體中文': 'zh-TW',
  '繁體中文說明': 'zh-TW',
  'zh-tw': 'zh-TW',
  'zh-hk': 'zh-TW',
  'zh-hant': 'zh-TW',
  'traditional chinese': 'zh-TW',
  'english': 'en-US',
  'en': 'en-US',
  'en-us': 'en-US',
  'en-gb': 'en-US',
  '日本語': 'ja-JP',
  '日语': 'ja-JP',
  '日語': 'ja-JP',
  'japanese': 'ja-JP',
  'ja': 'ja-JP',
  'ja-jp': 'ja-JP',
  'deutsch': 'de-DE',
  '德语': 'de-DE',
  '德語': 'de-DE',
  'german': 'de-DE',
  'de': 'de-DE',
  'de-de': 'de-DE',
  'русский': 'ru-RU',
  '俄语': 'ru-RU',
  '俄語': 'ru-RU',
  'russian': 'ru-RU',
  'ru': 'ru-RU',
  'ru-ru': 'ru-RU',
};

export const LANGUAGE_FALLBACK_ORDER: Record<SupportedLanguage, readonly SupportedLanguage[]> = {
  'zh-CN': ['zh-CN', 'zh-TW', 'en-US'],
  'zh-TW': ['zh-TW', 'zh-CN', 'en-US'],
  'en-US': ['en-US', 'zh-CN', 'zh-TW'],
  'ja-JP': ['ja-JP', 'en-US', 'zh-CN', 'zh-TW'],
  'de-DE': ['de-DE', 'en-US', 'zh-CN', 'zh-TW'],
  'ru-RU': ['ru-RU', 'en-US', 'zh-CN', 'zh-TW'],
};

export const TECHNICAL_HEADINGS = new Set([
  '技术细节',
  '开发者说明',
  '内部改动',
  '完整提交记录',
  '底层细节',
  'technical details',
  'developer notes',
  'engineering details',
  'internal changes',
  'full changelog',
  'implementation details',
]);

export const TAIL_EXCLUDED_HEADINGS = new Set([
  '贡献者',
  'contributors',
  '贡献者 / contributors',
  'contributors / 贡献者',
  'macos 安装提示',
  'macos installation',
  'macos signing notice',
  'macos 提示',
]);

export const EXPLICIT_CATEGORY_PREFIXES: ReadonlyArray<{ prefix: string; category: ReleaseNoteCategory }> = [
  { prefix: '新增：', category: 'feature' },
  { prefix: '新增:', category: 'feature' },
  { prefix: '[新增]', category: 'feature' },
  { prefix: '新功能：', category: 'feature' },
  { prefix: '新功能:', category: 'feature' },
  { prefix: '优化：', category: 'improve' },
  { prefix: '优化:', category: 'improve' },
  { prefix: '[优化]', category: 'improve' },
  { prefix: '優化：', category: 'improve' },
  { prefix: '優化:', category: 'improve' },
  { prefix: '改进：', category: 'improve' },
  { prefix: '改进:', category: 'improve' },
  { prefix: '改進：', category: 'improve' },
  { prefix: '改進:', category: 'improve' },
  { prefix: '体验优化：', category: 'improve' },
  { prefix: '体验优化:', category: 'improve' },
  { prefix: '修复：', category: 'fix' },
  { prefix: '修复:', category: 'fix' },
  { prefix: '[修复]', category: 'fix' },
  { prefix: '修復：', category: 'fix' },
  { prefix: '修復:', category: 'fix' },
  { prefix: '安全：', category: 'security' },
  { prefix: '安全:', category: 'security' },
  { prefix: '[安全]', category: 'security' },
  { prefix: '更新：', category: 'general' },
  { prefix: '更新:', category: 'general' },
  { prefix: 'new:', category: 'feature' },
  { prefix: 'added:', category: 'feature' },
  { prefix: 'feature:', category: 'feature' },
  { prefix: '[new]', category: 'feature' },
  { prefix: 'improved:', category: 'improve' },
  { prefix: 'improvement:', category: 'improve' },
  { prefix: 'optimized:', category: 'improve' },
  { prefix: '[improved]', category: 'improve' },
  { prefix: 'fixed:', category: 'fix' },
  { prefix: 'fix:', category: 'fix' },
  { prefix: '[fixed]', category: 'fix' },
  { prefix: 'security:', category: 'security' },
  { prefix: '[security]', category: 'security' },
  { prefix: 'updated:', category: 'general' },
  { prefix: '新機能：', category: 'feature' },
  { prefix: '新機能:', category: 'feature' },
  { prefix: '追加：', category: 'feature' },
  { prefix: '追加:', category: 'feature' },
  { prefix: '改善：', category: 'improve' },
  { prefix: '改善:', category: 'improve' },
  { prefix: '修正：', category: 'fix' },
  { prefix: '修正:', category: 'fix' },
  { prefix: 'neu:', category: 'feature' },
  { prefix: 'optimiert:', category: 'improve' },
  { prefix: 'verbessert:', category: 'improve' },
  { prefix: 'behoben:', category: 'fix' },
  { prefix: 'sicherheit:', category: 'security' },
  { prefix: 'новое:', category: 'feature' },
  { prefix: 'улучшено:', category: 'improve' },
  { prefix: 'исправлено:', category: 'fix' },
  { prefix: 'безопасность:', category: 'security' },
];

export const STANDALONE_CATEGORY_WORDS: Record<string, ReleaseNoteCategory> = {
  '新增': 'feature',
  '新功能': 'feature',
  'new': 'feature',
  'added': 'feature',
  'feature': 'feature',
  '新機能': 'feature',
  '追加': 'feature',
  'neu': 'feature',
  'новое': 'feature',
  '优化': 'improve',
  '優化': 'improve',
  '改进': 'improve',
  '改進': 'improve',
  '体验优化': 'improve',
  'improved': 'improve',
  'improvement': 'improve',
  'optimized': 'improve',
  '改善': 'improve',
  'optimiert': 'improve',
  'verbessert': 'improve',
  'улучшено': 'improve',
  '修复': 'fix',
  '修復': 'fix',
  'fix': 'fix',
  'fixed': 'fix',
  '修正': 'fix',
  'behoben': 'fix',
  'исправлено': 'fix',
  '安全': 'security',
  'security': 'security',
  'セキュリティ': 'security',
  'sicherheit': 'security',
  'безопасность': 'security',
  '更新': 'general',
  'updated': 'general',
};

const LEADING_DECORATION_RE = /^[\p{Extended_Pictographic}\p{Symbol}\uFE0F\u200D\s·•-]+/u;

export const normalizeHeadingTitle = (title: string): string =>
  title.replace(LEADING_DECORATION_RE, '').trim().toLowerCase();

export const classifyLanguageHeading = (title: string): SupportedLanguage | null => {
  const normalized = normalizeHeadingTitle(title);
  return LANGUAGE_HEADING_MAP[normalized] ?? null;
};

export const classifyExcludedHeading = (title: string): ExcludedSectionKind | null => {
  const normalized = normalizeHeadingTitle(title);
  if (TECHNICAL_HEADINGS.has(normalized)) {
    return 'technical';
  }
  if (TAIL_EXCLUDED_HEADINGS.has(normalized)) {
    return 'tail';
  }
  if (
    normalized.startsWith('下载')
    || normalized.startsWith('download')
    || normalized.startsWith('安装包下载')
    || normalized.startsWith('无头服务器')
    || normalized.startsWith('headless server')
    || normalized.startsWith('测试版本')
    || normalized.startsWith('dev build')
  ) {
    return 'preamble';
  }
  return null;
};

export const classifyLegacySectionCategory = (title: string): ReleaseNoteCategory | null => {
  const normalized = normalizeHeadingTitle(title);
  if (normalized.includes('新功能') || normalized === 'feature' || normalized === 'features' || normalized.includes('added')) {
    return 'feature';
  }
  if (normalized.includes('问题修复') || normalized.includes('修复') || normalized === 'fix' || normalized === 'fixes' || normalized.includes('bug')) {
    return 'fix';
  }
  if (normalized.includes('性能') || normalized.includes('优化') || normalized.includes('重构') || normalized.includes('国际化') || normalized.includes('improv') || normalized.includes('perf')) {
    return 'improve';
  }
  if (normalized.includes('安全') || normalized.includes('security')) {
    return 'security';
  }
  if (
    normalized.includes('其他变更')
    || normalized.includes('变更说明')
    || normalized.includes('更新日志')
    || normalized.includes('other')
    || normalized.includes('changelog')
  ) {
    return 'general';
  }
  return null;
};
