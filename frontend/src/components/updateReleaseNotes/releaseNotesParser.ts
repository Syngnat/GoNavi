import type { SupportedLanguage } from '../../i18n/types';
import {
  EXPLICIT_CATEGORY_PREFIXES,
  LANGUAGE_FALLBACK_ORDER,
  STANDALONE_CATEGORY_WORDS,
  classifyExcludedHeading,
  classifyLanguageHeading,
  classifyLegacySectionCategory,
  type ExcludedSectionKind,
  type ReleaseNoteCategory,
} from './releaseNotesTables';

export type { ReleaseNoteCategory } from './releaseNotesTables';

export type ReleaseNoteSpan = {
  text: string;
  bold?: boolean;
  code?: boolean;
  href?: string;
};

export type ReleaseNoteItem = {
  category: ReleaseNoteCategory;
  title: string;
  body: string;
  bodySpans: ReleaseNoteSpan[];
};

export type ParsedReleaseNotes = {
  localeUsed: SupportedLanguage | null;
  items: ReleaseNoteItem[];
  sponsorLines: ReleaseNoteSpan[][];
  plainText: string;
};

const HTML_COMMENT_RE = /<!--[\s\S]*?-->/g;
const DETAILS_BLOCK_RE = /<details\b[^>]*>[\s\S]*?<\/details>/gi;
const CODE_FENCE_RE = /^\s*(?:`{3,}|~{3,})/;
const HORIZONTAL_RULE_RE = /^\s*(?:---+|\*\*\*+|___+)\s*$/;
const MARKDOWN_HEADING_RE = /^(#{1,6})\s+(.+?)\s*$/;
const BULLET_PREFIX_RE = /^[-*]\s+/;
const MARKDOWN_LINK_RE = /\[([^\]]+)\]\(([^)]+)\)/g;
const LINK_TARGET_SCHEME_RE = /^(?:https?:\/\/|[a-zA-Z][a-zA-Z0-9+.-]*:|\/|#)/;
const CONTRIBUTED_BY_RE = /\s*\(\s*contributed\s+by\s+(?:\*\*)?@[A-Za-z0-9-]+(?:\*\*)?\s*\)/gi;
const TRAILING_PR_REF_RE = /\s*\(#\d+\)\s*$/;
const FALLBACK_COMMIT_PREFIX_RE = /^(?:[\p{Extended_Pictographic}\uFE0F\u200D]+\s*)*(feat|fix|perf|refactor|chore|ci|docs|test|build|style|revert)(?:\([^)]+\))?!?:\s+/iu;
const COMPARE_LINE_RE = /^\*{0,2}(?:完整变更(?:\s*\/\s*full\s+changelog)?|full\s+changelog|当前提交(?:\s*\/\s*commit)?|commit)\*{0,2}\s*[:：]/i;
const CHECKSUM_LINE_RE = /^(?:校验文件|checksums?)\s*[:：]/i;
const SPONSOR_LINE_RE = /赞助商|赞助支持|\bsponsor\b|💖/i;
const TECH_SUB_BULLET_TOKEN_RE = /\b(?:[A-Z]{2,}_[A-Z0-9_]{2,}|[a-z]+_[a-z]+_[a-z]+|[A-Za-z0-9_-]+\.(?:go|ts|tsx|js|jsx|mjs|cjs|css|py|sh|ps1|yml|yaml|wxs|nsh|kt|swift|exe|dll|inf|cat)|(?:internal|cmd|frontend|tools|scripts|shared|sdk|build|packaging|android|ios)\/[A-Za-z0-9_./-]+)\b/;

export const normalizeReleaseLocale = (locale?: string): SupportedLanguage => {
  const raw = String(locale || '').trim().toLowerCase().replace(/_/g, '-');
  if (raw === 'zh-tw' || raw === 'zh-hk' || raw === 'zh-mo' || raw.startsWith('zh-hant')) {
    return 'zh-TW';
  }
  if (raw === 'zh' || raw.startsWith('zh-')) {
    return 'zh-CN';
  }
  if (raw === 'ja' || raw.startsWith('ja-')) {
    return 'ja-JP';
  }
  if (raw === 'de' || raw.startsWith('de-')) {
    return 'de-DE';
  }
  if (raw === 'ru' || raw.startsWith('ru-')) {
    return 'ru-RU';
  }
  return 'en-US';
};

export const formatDisplayVersion = (version?: string): string => {
  const trimmed = String(version || '').trim();
  if (!trimmed) return '';
  if (/^dev[-_]/i.test(trimmed)) {
    return trimmed;
  }
  const stripped = trimmed.replace(/^[vV]+/, '');
  if (!stripped) return '';
  if (/^\d/.test(stripped)) {
    return `v${stripped}`;
  }
  return trimmed;
};

const sanitizeExternalHref = (rawHref: string): string | undefined => {
  const candidate = rawHref.trim();
  return /^https?:\/\/\S+$/i.test(candidate) ? candidate : undefined;
};

const appendMergedSpan = (
  out: ReleaseNoteSpan[],
  text: string,
  opts: { bold?: boolean; code?: boolean; href?: string },
): void => {
  if (!text) return;
  const last = out[out.length - 1];
  if (
    last
    && Boolean(last.bold) === Boolean(opts.bold)
    && Boolean(last.code) === Boolean(opts.code)
    && (last.href ?? '') === (opts.href ?? '')
  ) {
    last.text += text;
    return;
  }
  const span: ReleaseNoteSpan = { text };
  if (opts.bold) span.bold = true;
  if (opts.code) span.code = true;
  if (opts.href) span.href = opts.href;
  out.push(span);
};

const parseInlineInto = (
  raw: string,
  out: ReleaseNoteSpan[],
  inheritedBold: boolean,
): void => {
  let buf = '';
  const flush = () => {
    if (!buf) return;
    appendMergedSpan(out, buf, { bold: inheritedBold });
    buf = '';
  };

  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === '`') {
      const end = raw.indexOf('`', i + 1);
      if (end > i) {
        flush();
        appendMergedSpan(out, raw.slice(i + 1, end), { bold: inheritedBold, code: true });
        i = end + 1;
        continue;
      }
      buf += ch;
      i += 1;
      continue;
    }
    if (ch === '[') {
      const closeBracket = raw.indexOf(']', i + 1);
      if (closeBracket > i + 1 && raw[closeBracket + 1] === '(') {
        const closeParen = raw.indexOf(')', closeBracket + 2);
        const rawTarget = closeParen > closeBracket + 2 ? raw.slice(closeBracket + 2, closeParen) : '';
        if (closeParen > closeBracket + 2 && LINK_TARGET_SCHEME_RE.test(rawTarget.trim())) {
          flush();
          const label = raw.slice(i + 1, closeBracket).replace(/\*\*|__|`/g, '');
          const href = sanitizeExternalHref(rawTarget);
          appendMergedSpan(out, label, { bold: inheritedBold, href });
          i = closeParen + 1;
          continue;
        }
      }
    }
    if ((ch === '*' && raw[i + 1] === '*') || (ch === '_' && raw[i + 1] === '_')) {
      const delim = raw.slice(i, i + 2);
      const end = raw.indexOf(delim, i + 2);
      if (end > i + 2) {
        flush();
        parseInlineInto(raw.slice(i + 2, end), out, true);
        i = end + 2;
        continue;
      }
      buf += delim;
      i += 2;
      continue;
    }
    buf += ch;
    i += 1;
  }
  flush();
};

export const parseInlineMarkdownSpans = (raw: string): ReleaseNoteSpan[] => {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const out: ReleaseNoteSpan[] = [];
  parseInlineInto(trimmed, out, false);
  return out;
};

const cleanMarkdownInline = (raw: string): string =>
  raw
    .replace(MARKDOWN_LINK_RE, (match, label: string, target: string) =>
      (LINK_TARGET_SCHEME_RE.test(String(target).trim()) ? label : match))
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();

const stripExplicitCategoryPrefix = (
  text: string,
): { category: ReleaseNoteCategory | null; rest: string } => {
  const trimmed = text.trim();
  const hadBold = trimmed.startsWith('**');
  const unwrapped = hadBold ? trimmed.slice(2) : trimmed;
  const lower = unwrapped.toLowerCase();
  for (const entry of EXPLICIT_CATEGORY_PREFIXES) {
    if (lower.startsWith(entry.prefix)) {
      let rest = unwrapped.slice(entry.prefix.length).trim();
      if (hadBold && rest.startsWith('**')) {
        rest = rest.slice(2);
      }
      rest = rest.replace(/^[：:\s]+/, '').trim();
      return { category: entry.category, rest };
    }
  }
  return { category: null, rest: trimmed };
};

const splitBoldLeadIn = (raw: string): { title: string; body: string } => {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('**')) {
    return { title: '', body: trimmed };
  }
  const rest = trimmed.slice(2);
  const end = rest.indexOf('**');
  if (end <= 0) {
    return { title: '', body: trimmed };
  }
  const lead = rest.slice(0, end).trim();
  const after = rest.slice(end + 2).trim();
  for (const sep of ['：', ':']) {
    if (after.startsWith(sep)) {
      const body = after.slice(sep.length).trim();
      if (body) return { title: lead, body };
    }
    if (lead.endsWith(sep) && after) {
      return { title: lead.slice(0, -sep.length).trim(), body: after };
    }
  }
  const standaloneKey = lead.replace(/^[：:[\]]+|[：:[\]]+$/g, '').trim().toLowerCase();
  if (after && STANDALONE_CATEGORY_WORDS[standaloneKey]) {
    return { title: lead, body: after };
  }
  return { title: '', body: trimmed };
};

const stripFallbackCommitPrefix = (
  text: string,
): { category: ReleaseNoteCategory | null; rest: string } => {
  const match = FALLBACK_COMMIT_PREFIX_RE.exec(text);
  if (!match) {
    return { category: null, rest: text };
  }
  const kind = match[1].toLowerCase();
  const rest = text.slice(match[0].length).replace(TRAILING_PR_REF_RE, '').trim();
  if (!rest) {
    return { category: null, rest: text };
  }
  if (kind === 'feat') return { category: 'feature', rest };
  if (kind === 'fix') return { category: 'fix', rest };
  if (kind === 'perf' || kind === 'refactor' || kind === 'style') {
    return { category: 'improve', rest };
  }
  return { category: null, rest };
};

const inferCategoryFromText = (text: string): ReleaseNoteCategory => {
  const lower = text.trim().toLowerCase();
  if (/^(?:修复|修復|彻底修复|解决|根治|fix|resolve|eliminate)/.test(lower)) {
    return 'fix';
  }
  if (/^(?:安全|加固|security|harden)/.test(lower)) {
    return 'security';
  }
  if (/^(?:新增|支持|上线|add|new\s|introduce|support\s)/.test(lower)) {
    return 'feature';
  }
  if (/^(?:优化|優化|改进|改進|提升|升级|重构|improv|optimiz|upgrad|refin)/.test(lower)) {
    return 'improve';
  }
  return 'general';
};

const isTechnicalSubBullet = (trimmedBullet: string): boolean => {
  if (trimmedBullet.includes('`')) return true;
  if (TECH_SUB_BULLET_TOKEN_RE.test(trimmedBullet)) return true;
  return cleanMarkdownInline(trimmedBullet.replace(BULLET_PREFIX_RE, '')).length > 90;
};

const parseBulletItem = (
  rawBullet: string,
  sectionCategory: ReleaseNoteCategory | null,
): ReleaseNoteItem | null => {
  const cleanedRaw = rawBullet.replace(CONTRIBUTED_BY_RE, '').trim();
  if (!cleanedRaw) return null;

  const explicit = stripExplicitCategoryPrefix(cleanedRaw);
  let category: ReleaseNoteCategory | null = explicit.category;
  let workingText = explicit.rest;
  if (!category) {
    const commitStripped = stripFallbackCommitPrefix(workingText);
    if (commitStripped.rest !== workingText) {
      category = commitStripped.category;
      workingText = commitStripped.rest;
    }
  }
  const { title: rawTitle, body: rawBody } = splitBoldLeadIn(workingText);
  let title = cleanMarkdownInline(rawTitle);
  const body = cleanMarkdownInline(rawBody);
  const bodySpans = parseInlineMarkdownSpans(rawBody);

  if (title) {
    const standaloneKey = title.replace(/^[：:[\]]+|[：:[\]]+$/g, '').trim().toLowerCase();
    const standalone = STANDALONE_CATEGORY_WORDS[standaloneKey];
    if (standalone) {
      category = standalone;
      title = '';
    } else {
      const fromTitle = stripExplicitCategoryPrefix(title);
      if (fromTitle.category) {
        category = fromTitle.category;
        title = fromTitle.rest;
      }
    }
  }

  if (!title && !body) return null;
  let resolvedCategory = category ?? sectionCategory;
  if (!resolvedCategory) {
    const fromTitle = title ? inferCategoryFromText(title) : 'general';
    resolvedCategory = fromTitle !== 'general' ? fromTitle : inferCategoryFromText(body);
  }
  return {
    category: resolvedCategory,
    title,
    body,
    bodySpans,
  };
};

const parseLinesToItems = (lines: readonly string[]): { items: ReleaseNoteItem[]; plainText: string } => {
  const items: ReleaseNoteItem[] = [];
  const plainLines: string[] = [];
  let sectionCategory: ReleaseNoteCategory | null = null;
  let inCodeFence = false;

  for (const raw of lines) {
    const trimmedRight = raw.replace(/[ \t\r]+$/, '');
    const trimmedStart = trimmedRight.replace(/^[ \t]+/, '');
    if (CODE_FENCE_RE.test(trimmedStart)) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) {
      continue;
    }
    if (
      !trimmedStart
      || HORIZONTAL_RULE_RE.test(trimmedStart)
      || COMPARE_LINE_RE.test(trimmedStart)
      || CHECKSUM_LINE_RE.test(trimmedStart)
    ) {
      continue;
    }

    const headingMatch = MARKDOWN_HEADING_RE.exec(trimmedStart);
    if (headingMatch) {
      const mappedCategory = classifyLegacySectionCategory(headingMatch[2]);
      if (mappedCategory) sectionCategory = mappedCategory;
      continue;
    }

    const indent = trimmedRight.length - trimmedStart.length;
    const isBullet = BULLET_PREFIX_RE.test(trimmedStart);

    if (indent > 0 && isBullet) {
      if (isTechnicalSubBullet(trimmedStart)) continue;
      const subRaw = trimmedStart.replace(BULLET_PREFIX_RE, '').replace(CONTRIBUTED_BY_RE, '').trim();
      const cleanSub = cleanMarkdownInline(subRaw);
      if (cleanSub && items.length > 0) {
        const last = items[items.length - 1];
        const subSpans = parseInlineMarkdownSpans(subRaw);
        last.body = last.body ? `${last.body}\n· ${cleanSub}` : cleanSub;
        last.bodySpans = last.bodySpans.length > 0
          ? [...last.bodySpans, { text: '\n· ' }, ...subSpans]
          : subSpans;
        plainLines.push(`  • ${cleanSub}`);
      }
      continue;
    }

    if (isBullet) {
      const item = parseBulletItem(trimmedStart.replace(BULLET_PREFIX_RE, '').trim(), sectionCategory);
      if (!item) continue;
      items.push(item);
      plainLines.push(item.title && item.body ? `• ${item.title}：${item.body}` : `• ${item.title || item.body}`);
      continue;
    }

    const proseRaw = trimmedStart.replace(/^>\s?/, '').replace(CONTRIBUTED_BY_RE, '').trim();
    const cleaned = cleanMarkdownInline(proseRaw);
    if (!cleaned) continue;
    plainLines.push(cleaned);
    items.push({
      category: sectionCategory ?? inferCategoryFromText(cleaned),
      title: '',
      body: cleaned,
      bodySpans: parseInlineMarkdownSpans(proseRaw),
    });
  }

  return { items, plainText: plainLines.join('\n').trim() };
};

type PartitionedReleaseNotes = {
  sponsorLines: ReleaseNoteSpan[][];
  languageBuckets: Map<SupportedLanguage, string[]>;
  unlocalizedLines: string[];
  hasAnyLanguageHeading: boolean;
};

const partitionReleaseNotes = (normalized: string): PartitionedReleaseNotes => {
  const rawLines = normalized.split('\n');
  const sponsorLines: ReleaseNoteSpan[][] = [];
  const seenSponsorText = new Set<string>();
  const languageBuckets = new Map<SupportedLanguage, string[]>();
  const unlocalizedLines: string[] = [];

  let activeLanguage: SupportedLanguage | null = null;
  let excludedLevel: number | null = null;
  let excludedKind: ExcludedSectionKind | null = null;
  let hasAnyLanguageHeading = false;
  let inCodeFence = false;

  const pushContent = (line: string) => {
    if (activeLanguage) {
      const bucket = languageBuckets.get(activeLanguage) ?? [];
      bucket.push(line);
      languageBuckets.set(activeLanguage, bucket);
    } else {
      unlocalizedLines.push(line);
    }
  };

  for (let idx = 0; idx < rawLines.length; idx += 1) {
    const line = rawLines[idx];
    const trimmed = line.trim();

    if (CODE_FENCE_RE.test(trimmed)) {
      inCodeFence = !inCodeFence;
      if (excludedLevel === null) pushContent(line);
      continue;
    }
    if (inCodeFence) {
      if (excludedLevel === null) pushContent(line);
      continue;
    }
    if (HORIZONTAL_RULE_RE.test(trimmed)) {
      if (excludedKind === 'preamble') {
        excludedLevel = null;
        excludedKind = null;
      }
      continue;
    }

    const headingMatch = MARKDOWN_HEADING_RE.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const title = headingMatch[2].trim();
      const lang = classifyLanguageHeading(title);
      if (lang) {
        hasAnyLanguageHeading = true;
        activeLanguage = lang;
        excludedLevel = null;
        excludedKind = null;
        if (!languageBuckets.has(lang)) languageBuckets.set(lang, []);
        continue;
      }
      if (excludedLevel !== null && level <= excludedLevel) {
        excludedLevel = null;
        excludedKind = null;
      }
      if (excludedLevel === null) {
        const nextExcluded = classifyExcludedHeading(title);
        if (nextExcluded) {
          excludedLevel = level;
          excludedKind = nextExcluded;
          continue;
        }
        if (hasAnyLanguageHeading && level <= 3) activeLanguage = null;
        pushContent(line);
      }
      continue;
    }

    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      let end = idx;
      while (end < rawLines.length && rawLines[end].trim().startsWith('>')) {
        quoteLines.push(rawLines[end]);
        end += 1;
      }
      idx = end - 1;
      const unwrapped = quoteLines.map((entry) => entry.trim().replace(/^>\s?/, '').trim()).filter(Boolean);
      if (excludedKind !== 'technical' && SPONSOR_LINE_RE.test(unwrapped.join('\n'))) {
        for (const sponsorLine of unwrapped) {
          const key = cleanMarkdownInline(sponsorLine);
          if (!key || seenSponsorText.has(key)) continue;
          seenSponsorText.add(key);
          const spans = parseInlineMarkdownSpans(sponsorLine);
          if (spans.length > 0) sponsorLines.push(spans);
        }
      } else if (excludedLevel === null) {
        quoteLines.forEach(pushContent);
      }
      continue;
    }

    if (excludedLevel === null) pushContent(line);
  }

  return { sponsorLines, languageBuckets, unlocalizedLines, hasAnyLanguageHeading };
};

export const parseReleaseNotes = (
  rawNotes: string | undefined,
  locale?: string,
): ParsedReleaseNotes => {
  const raw = String(rawNotes || '');
  if (!raw.trim()) {
    return { localeUsed: null, items: [], sponsorLines: [], plainText: '' };
  }

  const normalized = raw
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(HTML_COMMENT_RE, '')
    .replace(DETAILS_BLOCK_RE, '');

  const {
    sponsorLines,
    languageBuckets,
    unlocalizedLines,
    hasAnyLanguageHeading,
  } = partitionReleaseNotes(normalized);

  if (hasAnyLanguageHeading) {
    const requested = normalizeReleaseLocale(locale);
    const preferredOrder: SupportedLanguage[] = [
      ...LANGUAGE_FALLBACK_ORDER[requested],
      ...Array.from(languageBuckets.keys()),
    ];
    const tried = new Set<SupportedLanguage>();
    for (const candidate of preferredOrder) {
      if (tried.has(candidate)) continue;
      tried.add(candidate);
      const lines = languageBuckets.get(candidate);
      if (!lines || lines.length === 0) continue;
      const parsed = parseLinesToItems(lines);
      if (parsed.items.length > 0 || parsed.plainText) {
        return { localeUsed: candidate, items: parsed.items, sponsorLines, plainText: parsed.plainText };
      }
    }
    return { localeUsed: null, items: [], sponsorLines, plainText: '' };
  }

  const parsed = parseLinesToItems(unlocalizedLines);
  return { localeUsed: null, items: parsed.items, sponsorLines, plainText: parsed.plainText };
};
