import { invokeAccountCommand, type AccountOutcome } from './aiPluginProviderAccountApi';

export interface BenefitFreeKey {
  maskedKey: string;
  active: boolean;
  apiBaseUrl: string;
  ineligibleReason: string;
  eligibleAt: number;
}

export interface BenefitUsage {
  available: boolean;
  todayRequests: number;
  dailyRequestLimit: number;
  todayTokens: number;
  dailyTokenLimit: number;
  todayAttempts: number;
  dailyAttemptLimit: number;
  bonusGranted: number;
  bonusRemaining: number;
  resetInSeconds: number;
}

export interface BenefitCheckin {
  enabled: boolean;
  checkedInToday: boolean;
  requiredForFree: boolean;
  captchaRequired: boolean;
  nextMilestoneIn: number;
  pendingRewards: number;
  portalUrl: string;
}

export interface BenefitModelItem {
  id: string;
  title: string;
  status: 'active' | 'upcoming' | 'exhausted';
  hasBudget: boolean;
  budgetRemainingPercent: number;
  dailyRequestLimit: number;
  usedRequests: number;
  dailyTokenLimit: number;
  usedTokens: number;
}

export interface BenefitInvite {
  enabled: boolean;
  affCode: string;
  inviteUrl: string;
  bonusTokensPerInvite: number;
  inviteCount: number;
  heldCount: number;
  grantedTotal: number;
  remaining: number;
}

export interface AccountBenefits {
  state: 'ready' | 'signed_out' | 'disabled';
  portalUrl: string;
  freeKey: BenefitFreeKey | null;
  usage: BenefitUsage | null;
  checkin: BenefitCheckin | null;
  models: BenefitModelItem[];
  invite: BenefitInvite | null;
}

type RawRecord = Record<string, unknown>;

const asRecord = (value: unknown): RawRecord | null =>
  value !== null && typeof value === 'object' ? (value as RawRecord) : null;

const asText = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const asBool = (value: unknown): boolean => value === true;

const asNonNegNumber = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;

const parseFreeKey = (raw: unknown): BenefitFreeKey | null => {
  const rec = asRecord(raw);
  if (!rec) return null;
  const maskedKey = asText(rec.maskedKey);
  if (!maskedKey) return null;
  return {
    maskedKey,
    active: rec.active !== false,
    apiBaseUrl: asText(rec.apiBaseUrl),
    ineligibleReason: asText(rec.ineligibleReason),
    eligibleAt: asNonNegNumber(rec.eligibleAt),
  };
};

const parseUsage = (raw: unknown): BenefitUsage | null => {
  const rec = asRecord(raw);
  if (!rec) return null;
  return {
    available: rec.available !== false,
    todayRequests: asNonNegNumber(rec.todayRequests),
    dailyRequestLimit: asNonNegNumber(rec.dailyRequestLimit),
    todayTokens: asNonNegNumber(rec.todayTokens),
    dailyTokenLimit: asNonNegNumber(rec.dailyTokenLimit),
    todayAttempts: asNonNegNumber(rec.todayAttempts),
    dailyAttemptLimit: asNonNegNumber(rec.dailyAttemptLimit),
    bonusGranted: asNonNegNumber(rec.bonusGranted),
    bonusRemaining: asNonNegNumber(rec.bonusRemaining),
    resetInSeconds: asNonNegNumber(rec.resetInSeconds),
  };
};

const parseCheckin = (raw: unknown): BenefitCheckin | null => {
  const rec = asRecord(raw);
  if (!rec || !asBool(rec.enabled)) return null;
  return {
    enabled: true,
    checkedInToday: asBool(rec.checkedInToday),
    requiredForFree: asBool(rec.requiredForFree),
    captchaRequired: asBool(rec.captchaRequired),
    nextMilestoneIn: asNonNegNumber(rec.nextMilestoneIn),
    pendingRewards: asNonNegNumber(rec.pendingRewards),
    portalUrl: asText(rec.portalUrl),
  };
};

const parseModels = (raw: unknown): BenefitModelItem[] => {
  if (!Array.isArray(raw)) return [];
  const items: BenefitModelItem[] = [];
  for (const entry of raw) {
    const rec = asRecord(entry);
    if (!rec) continue;
    const id = asText(rec.id);
    if (!id) continue;
    const rawStatus = asText(rec.status);
    const status = rawStatus === 'upcoming' || rawStatus === 'exhausted' ? rawStatus : 'active';
    items.push({
      id,
      title: asText(rec.title) || id,
      status,
      hasBudget: asBool(rec.hasBudget),
      budgetRemainingPercent: Math.min(100, Math.round(asNonNegNumber(rec.budgetRemainingPercent))),
      dailyRequestLimit: asNonNegNumber(rec.dailyRequestLimit),
      usedRequests: asNonNegNumber(rec.usedRequests),
      dailyTokenLimit: asNonNegNumber(rec.dailyTokenLimit),
      usedTokens: asNonNegNumber(rec.usedTokens),
    });
  }
  return items;
};

const parseInvite = (raw: unknown): BenefitInvite | null => {
  const rec = asRecord(raw);
  if (!rec || !asBool(rec.enabled)) return null;
  const inviteUrl = asText(rec.inviteUrl);
  if (!inviteUrl) return null;
  return {
    enabled: true,
    affCode: asText(rec.affCode),
    inviteUrl,
    bonusTokensPerInvite: asNonNegNumber(rec.bonusTokensPerInvite),
    inviteCount: asNonNegNumber(rec.inviteCount),
    heldCount: asNonNegNumber(rec.heldCount),
    grantedTotal: asNonNegNumber(rec.grantedTotal),
    remaining: asNonNegNumber(rec.remaining),
  };
};

export const parseAccountBenefits = (raw: unknown): AccountBenefits | null => {
  const data = asRecord(raw);
  if (!data) return null;
  const rawState = asText(data.state);
  const state = rawState === 'ready' || rawState === 'signed_out' || rawState === 'disabled' ? rawState : null;
  if (!state) return null;
  return {
    state,
    portalUrl: asText(data.portalUrl),
    freeKey: parseFreeKey(data.freeKey),
    usage: parseUsage(data.usage),
    checkin: parseCheckin(data.checkin),
    models: parseModels(data.models),
    invite: parseInvite(data.invite),
  };
};

export const parseBenefitCredential = (raw: unknown): string | null => {
  const key = asText(asRecord(raw)?.key);
  return key || null;
};

export const parseBenefitCheckinResult = (raw: unknown): { checkedIn: boolean } | null => {
  const rec = asRecord(raw);
  if (!rec) return null;
  return { checkedIn: asBool(rec.checkedIn) };
};

export const fetchAccountBenefits = (pluginId: string): Promise<AccountOutcome<AccountBenefits>> =>
  invokeAccountCommand(pluginId, 'account.benefits', parseAccountBenefits);

export const fetchBenefitCredential = (pluginId: string): Promise<AccountOutcome<string>> =>
  invokeAccountCommand(pluginId, 'account.benefitsCredential', parseBenefitCredential);

export const performBenefitCheckin = (pluginId: string): Promise<AccountOutcome<{ checkedIn: boolean }>> =>
  invokeAccountCommand(pluginId, 'account.benefitsCheckin', parseBenefitCheckinResult);

export const formatBenefitCount = (value: number): string =>
  Math.max(0, Math.floor(Number.isFinite(value) ? value : 0)).toLocaleString('en-US');

export const formatCompactTokens = (value: number, locale = 'zh-CN'): string => {
  const n = Math.max(0, Math.floor(Number.isFinite(value) ? value : 0));
  if (locale.toLowerCase().startsWith('zh')) {
    if (n >= 1e8 && (n * 10) % 1e8 === 0) return `${n / 1e8}${locale === 'zh-TW' ? ' 億' : ' 亿'}`;
    if (n >= 1e4 && (n * 10) % 1e4 === 0) return `${n / 1e4}${locale === 'zh-TW' ? ' 萬' : ' 万'}`;
    return n.toLocaleString('zh-CN');
  }
  if (n >= 1e9 && (n * 10) % 1e9 === 0) return `${n / 1e9}B`;
  if (n >= 1e6 && (n * 10) % 1e6 === 0) return `${n / 1e6}M`;
  if (n >= 1e3 && (n * 10) % 1e3 === 0) return `${n / 1e3}K`;
  return n.toLocaleString('en-US');
};

export const formatResetCountdown = (seconds: number): string => {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const pad = (part: number) => String(part).padStart(2, '0');
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  return `${pad(hours)}:${pad(minutes)}:${pad(secs)}`;
};

export const safeExternalHttpUrl = (raw: string): string => {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    return parsed.toString();
  } catch {
    return '';
  }
};
