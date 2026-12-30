import { memo, useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  BoltGlyphIcon,
  CheckGlyphIcon,
  ClockGlyphIcon,
  CopyGlyphIcon,
  ExternalGlyphIcon,
  EyeGlyphIcon,
  EyeOffGlyphIcon,
  ReloadGlyphIcon,
} from './AIPluginProviderIcons';
import { RollingNumber } from '../common/RollingNumber';
import { useOptionalI18n } from '../../i18n/provider';
import { t as translate } from '../../i18n';
import {
  formatBenefitCount,
  formatCompactTokens,
  formatResetCountdown,
  safeExternalHttpUrl,
  type BenefitCheckin,
  type BenefitInvite,
  type BenefitModelItem,
  type BenefitUsage,
} from './aiPluginProviderBenefitsApi';
import type { AccountBenefitsController } from './useAccountBenefits';
import './AIPluginProviderBenefitsCard.css';

type CopyFn = (key: string, params?: Record<string, string | number>) => string;

interface AIPluginProviderBenefitsCardProps {
  benefits: AccountBenefitsController;
  onApplyFreeKey?: (key: string, apiBaseUrl?: string) => void;
  onSelectModel?: (modelId: string) => void;
  onOpenExternalUrl?: (url: string) => void;
}

const writeClipboard = async (text: string): Promise<boolean> => {
  const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard;
  if (!text || typeof clipboard?.writeText !== 'function') return false;
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
};

const zeroMaskDigits = (formatted: string): string => formatted.replace(/\d/g, '0');

function useOdometerSettled(): boolean {
  const shouldSkipAnimation = (): boolean => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return true;
    const body = document.body;
    if (body?.dataset?.motionLevel === 'reduced' || body?.classList?.contains('gn-low-spec')) return true;
    if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return true;
    }
    return typeof window.requestAnimationFrame !== 'function';
  };
  const [settled, setSettled] = useState(shouldSkipAnimation);

  useEffect(() => {
    if (settled) return undefined;
    let frame2 = 0;
    const frame1 = window.requestAnimationFrame(() => {
      frame2 = window.requestAnimationFrame(() => setSettled(true));
    });
    return () => {
      window.cancelAnimationFrame(frame1);
      if (frame2) window.cancelAnimationFrame(frame2);
    };
  }, [settled]);

  return settled;
}

function UsageBar({
  label,
  used,
  limit,
  unlimitedLabel,
  settled,
  bonus = false,
}: {
  label: string;
  used: number;
  limit: number;
  unlimitedLabel: string;
  settled: boolean;
  bonus?: boolean;
}) {
  const ratio = limit > 0 ? Math.min(1, Math.max(0, used / limit)) : 0;
  const full = limit > 0 && ratio >= 1 && !bonus;
  const formattedUsed = formatBenefitCount(used);
  return (
    <div className={`gn-benefit-meter${bonus ? ' is-bonus' : ''}`}>
      <div className="gn-benefit-meter-head">
        <span className="gn-benefit-meter-label">{label}</span>
        <span className="gn-benefit-meter-nums">
          <strong>
            <RollingNumber value={settled ? formattedUsed : zeroMaskDigits(formattedUsed)} />
          </strong>
          <em> / {limit > 0 ? formatBenefitCount(limit) : unlimitedLabel}</em>
        </span>
      </div>
      <div className="gn-benefit-meter-track" aria-hidden="true">
        <span
          className={`gn-benefit-meter-fill${full ? ' is-full' : ''}`}
          style={{ transform: `scaleX(${settled ? ratio : 0})` }}
        />
      </div>
    </div>
  );
}

function CheckinStrip({
  checkin,
  portalUrl,
  checkingIn,
  notice,
  t,
  onCheckin,
  onOpenPortal,
}: {
  checkin: BenefitCheckin;
  portalUrl: string;
  checkingIn: boolean;
  notice: string;
  t: CopyFn;
  onCheckin: () => void;
  onOpenPortal?: (url: string) => void;
}) {
  const targetUrl = safeExternalHttpUrl(checkin.portalUrl || portalUrl);
  const hints: string[] = [
    t(
      checkin.checkedInToday
        ? 'plugin.ai_provider.benefits.checkin_unlocked'
        : checkin.requiredForFree
          ? 'plugin.ai_provider.benefits.checkin_need'
          : 'plugin.ai_provider.benefits.checkin_todo',
    ),
  ];
  if (checkin.nextMilestoneIn > 0) {
    hints.push(t('plugin.ai_provider.benefits.checkin_milestone', { days: checkin.nextMilestoneIn }));
  }
  if (checkin.pendingRewards > 0) {
    hints.push(t('plugin.ai_provider.benefits.checkin_pending_rewards', { count: checkin.pendingRewards }));
  }
  const canDirectCheckin = !checkin.checkedInToday && !checkin.captchaRequired;

  return (
    <div className={`gn-benefit-checkin${checkin.checkedInToday ? ' is-done' : ''}`}>
      <div className="gn-benefit-checkin-copy">
        <div className="gn-benefit-checkin-title">
          <strong>{t('plugin.ai_provider.benefits.checkin_title')}</strong>
          <span className={`gn-benefit-pill${checkin.checkedInToday ? ' is-ok' : ' is-warn'}`}>
            {t(
              checkin.checkedInToday
                ? 'plugin.ai_provider.benefits.checkin_done'
                : 'plugin.ai_provider.benefits.checkin_todo',
            )}
          </span>
        </div>
        <span className="gn-benefit-checkin-hint">{notice || hints.join(' · ')}</span>
      </div>
      <div className="gn-benefit-checkin-actions">
        {canDirectCheckin ? (
          <button
            type="button"
            className="gn-benefit-btn is-primary"
            disabled={checkingIn}
            onClick={onCheckin}
          >
            <span>{t('plugin.ai_provider.benefits.checkin_action')}</span>
          </button>
        ) : targetUrl && onOpenPortal ? (
          <button
            type="button"
            className={`gn-benefit-btn${checkin.checkedInToday ? ' is-secondary' : ' is-primary'}`}
            onClick={() => onOpenPortal(targetUrl)}
          >
            <span>
              {t(
                checkin.checkedInToday
                  ? 'plugin.ai_provider.benefits.checkin_view_portal'
                  : 'plugin.ai_provider.benefits.checkin_open_portal',
              )}
            </span>
            <ExternalGlyphIcon />
          </button>
        ) : null}
      </div>
    </div>
  );
}

// Isolated 1-second leaf timer so ticking never re-renders the surrounding
// benefits card or plugin provider editor, pauses while hidden, and stops at 0.
const ResetCountdown = memo(function ResetCountdown({
  resetDeadline,
  t,
}: {
  resetDeadline: number;
  t: CopyFn;
}) {
  const computeRemaining = (deadline: number) =>
    deadline > 0 ? Math.max(0, Math.round((deadline - Date.now()) / 1000)) : 0;
  const [remaining, setRemaining] = useState(() => computeRemaining(resetDeadline));

  useEffect(() => {
    const initial = computeRemaining(resetDeadline);
    setRemaining(initial);
    if (initial <= 0) return undefined;

    let timer: number | null = null;
    const stopTimer = () => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    };
    const tick = () => {
      const next = computeRemaining(resetDeadline);
      setRemaining(next);
      if (next <= 0) stopTimer();
    };
    const startTimer = () => {
      if (timer !== null) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (computeRemaining(resetDeadline) <= 0) return;
      timer = window.setInterval(tick, 1000);
    };
    const handleVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        stopTimer();
      } else {
        tick();
        startTimer();
      }
    };

    startTimer();
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', handleVisibility);
    }
    return () => {
      stopTimer();
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('visibilitychange', handleVisibility);
      }
    };
  }, [resetDeadline]);

  if (remaining <= 0) return null;
  const countdownMarker = '__COUNTDOWN__';
  const countdownTemplate = t('plugin.ai_provider.benefits.reset_countdown', { time: countdownMarker });
  const [countdownPrefix, countdownSuffix = ''] = countdownTemplate.split(countdownMarker);
  return (
    <span className="gn-benefit-countdown">
      <ClockGlyphIcon />
      <span className="gn-benefit-countdown-text">
        {countdownPrefix}
        <RollingNumber value={formatResetCountdown(remaining)} />
        {countdownSuffix}
      </span>
    </span>
  );
});

function UsageGrid({
  usage,
  resetDeadline,
  settled,
  t,
}: {
  usage: BenefitUsage;
  resetDeadline: number;
  settled: boolean;
  t: CopyFn;
}) {
  const unlimited = t('plugin.ai_provider.account.keys_unlimited');
  return (
    <div className="gn-benefit-usage-wrap">
      <div className="gn-benefit-usage-grid">
        <UsageBar
          label={t('plugin.ai_provider.benefits.today_requests')}
          used={usage.todayRequests}
          limit={usage.dailyRequestLimit}
          unlimitedLabel={unlimited}
          settled={settled}
        />
        <UsageBar
          label={t('plugin.ai_provider.benefits.today_tokens')}
          used={usage.todayTokens}
          limit={usage.dailyTokenLimit}
          unlimitedLabel={unlimited}
          settled={settled}
        />
        {usage.dailyAttemptLimit > 0 && (
          <UsageBar
            label={t('plugin.ai_provider.benefits.today_attempts')}
            used={usage.todayAttempts}
            limit={usage.dailyAttemptLimit}
            unlimitedLabel={unlimited}
            settled={settled}
          />
        )}
        {usage.bonusGranted > 0 && (
          <UsageBar
            bonus
            label={t('plugin.ai_provider.benefits.bonus_tokens')}
            used={usage.bonusRemaining}
            limit={usage.bonusGranted}
            unlimitedLabel={unlimited}
            settled={settled}
          />
        )}
      </div>
      <div className="gn-benefit-reset-bar">
        <span>{t('plugin.ai_provider.benefits.reset_hint')}</span>
        <ResetCountdown resetDeadline={resetDeadline} t={t} />
      </div>
    </div>
  );
}

function FreeModelsRow({
  models,
  copiedTag,
  t,
  onSelectModel,
  onCopyText,
}: {
  models: BenefitModelItem[];
  copiedTag: string;
  t: CopyFn;
  onSelectModel?: (modelId: string) => void;
  onCopyText: (tag: string, text: string) => void;
}) {
  if (!models.length) return null;
  return (
    <div className="gn-benefit-models">
      <span className="gn-benefit-subhead">{t('plugin.ai_provider.benefits.active_models')}</span>
      <div className="gn-benefit-model-list">
        {models.map((item, index) => {
          const statusKey =
            item.status === 'upcoming'
              ? 'plugin.ai_provider.benefits.model_upcoming'
              : item.status === 'exhausted'
                ? 'plugin.ai_provider.benefits.model_exhausted'
                : 'plugin.ai_provider.benefits.model_active';
          const copied = copiedTag === `model:${item.id}`;
          return (
            <div
              key={item.id}
              className="gn-benefit-model-row"
              style={{ '--gn-stagger-index': Math.min(index, 6) } as CSSProperties}
            >
              <div className="gn-benefit-model-info">
                <code className="gn-benefit-model-id" title={item.id}>{item.id}</code>
                <span className={`gn-benefit-pill is-${item.status}`}>{t(statusKey)}</span>
                {item.hasBudget && (
                  <span className="gn-benefit-model-budget">
                    {t('plugin.ai_provider.benefits.model_budget', { percent: item.budgetRemainingPercent })}
                  </span>
                )}
              </div>
              <div className="gn-benefit-model-actions">
                {onSelectModel && item.status === 'active' && (
                  <button
                    type="button"
                    className="gn-benefit-btn is-secondary is-compact"
                    onClick={() => onSelectModel(item.id)}
                  >
                    <BoltGlyphIcon />
                    <span>{t('plugin.ai_provider.benefits.model_use')}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="gn-benefit-btn is-ghost is-compact"
                  onClick={() => onCopyText(`model:${item.id}`, item.id)}
                >
                  {copied ? <CheckGlyphIcon /> : <CopyGlyphIcon />}
                  <span>{t(copied ? 'plugin.ai_provider.account.keys_copied' : 'plugin.ai_provider.account.keys_copy')}</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function InviteSubpanel({
  invite,
  locale,
  copied,
  settled,
  t,
  onCopyLink,
}: {
  invite: BenefitInvite;
  locale: string;
  copied: boolean;
  settled: boolean;
  t: CopyFn;
  onCopyLink: () => void;
}) {
  const perInvite = formatCompactTokens(invite.bonusTokensPerInvite, locale);
  const formattedCount = formatBenefitCount(invite.inviteCount);
  const formattedGranted = formatBenefitCount(invite.grantedTotal);
  return (
    <div className="gn-benefit-invite">
      <div className="gn-benefit-invite-head">
        <span className="gn-benefit-invite-title">
          <strong>{t('plugin.ai_provider.benefits.invite_title')}</strong>
          <span className="gn-benefit-pill is-gold">{t('plugin.ai_provider.benefits.invite_permanent')}</span>
        </span>
      </div>
      {invite.bonusTokensPerInvite > 0 && (
        <p className="gn-benefit-invite-desc">
          {t('plugin.ai_provider.benefits.invite_desc', { amount: perInvite })}
        </p>
      )}
      <div className="gn-benefit-invite-stats">
        <div className="gn-benefit-invite-stat" style={{ '--gn-stagger-index': 0 } as CSSProperties}>
          <span className="gn-benefit-invite-stat-label">{t('plugin.ai_provider.benefits.invite_count')}</span>
          <strong className="gn-benefit-invite-stat-value">
            <RollingNumber value={settled ? formattedCount : zeroMaskDigits(formattedCount)} />
            <small>{t('plugin.ai_provider.benefits.invite_people')}</small>
          </strong>
          {invite.heldCount > 0 && (
            <span className="gn-benefit-invite-held">
              {t('plugin.ai_provider.benefits.invite_held', { count: formatBenefitCount(invite.heldCount) })}
            </span>
          )}
        </div>
        <div className="gn-benefit-invite-stat" style={{ '--gn-stagger-index': 1 } as CSSProperties}>
          <span className="gn-benefit-invite-stat-label">{t('plugin.ai_provider.benefits.invite_granted')}</span>
          <strong className="gn-benefit-invite-stat-value is-gold">
            <RollingNumber value={settled ? formattedGranted : zeroMaskDigits(formattedGranted)} />
          </strong>
        </div>
      </div>
      <div className="gn-benefit-code-row">
        <code className="gn-benefit-code-value" title={invite.inviteUrl}>{invite.inviteUrl}</code>
        <button type="button" className="gn-benefit-btn is-primary is-compact" onClick={onCopyLink}>
          {copied ? <CheckGlyphIcon /> : <CopyGlyphIcon />}
          <span>{t(copied ? 'plugin.ai_provider.account.keys_copied' : 'plugin.ai_provider.benefits.invite_copy')}</span>
        </button>
      </div>
    </div>
  );
}

function AIPluginProviderBenefitsCardInner({
  benefits,
  onApplyFreeKey,
  onSelectModel,
  onOpenExternalUrl,
}: AIPluginProviderBenefitsCardProps) {
  const i18n = useOptionalI18n();
  const t = i18n?.t ?? translate;
  const locale = i18n?.language ?? 'zh-CN';
  const [copiedTag, setCopiedTag] = useState('');
  const [appliedFreeKey, setAppliedFreeKey] = useState(false);
  const [checkinNotice, setCheckinNotice] = useState('');
  const settled = useOdometerSettled();
  const mountedRef = useRef(true);
  const copiedTimerRef = useRef<number | null>(null);
  const appliedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
      if (appliedTimerRef.current !== null) window.clearTimeout(appliedTimerRef.current);
    };
  }, []);

  const checkedInToday = Boolean(benefits.data?.checkin?.checkedInToday);
  const benefitsScopeKey = `${benefits.data?.portalUrl ?? ''}|${benefits.data?.freeKey?.maskedKey ?? ''}`;

  useEffect(() => {
    if (checkedInToday) setCheckinNotice('');
  }, [checkedInToday]);

  useEffect(() => {
    setCheckinNotice('');
    setCopiedTag('');
    setAppliedFreeKey(false);
  }, [benefitsScopeKey]);

  if (!benefits.visible || !benefits.data || benefits.data.state !== 'ready') {
    return null;
  }

  const { data } = benefits;
  const freeKey = data.freeKey;
  const portalUrl = safeExternalHttpUrl(data.portalUrl);
  const checkinPortalUrl = data.checkin ? safeExternalHttpUrl(data.checkin.portalUrl || portalUrl) : '';
  const checkinShowsPortalAction = Boolean(
    data.checkin && (data.checkin.checkedInToday || data.checkin.captchaRequired) && checkinPortalUrl && onOpenExternalUrl,
  );
  const showToolbarPortalAction = Boolean(portalUrl && onOpenExternalUrl && !checkinShowsPortalAction);

  const flashCopied = (tag: string) => {
    if (!mountedRef.current) return;
    if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    setCopiedTag(tag);
    copiedTimerRef.current = window.setTimeout(() => {
      copiedTimerRef.current = null;
      if (mountedRef.current) {
        setCopiedTag((current) => (current === tag ? '' : current));
      }
    }, 1600);
  };

  const handleCopyText = async (tag: string, text: string) => {
    if (await writeClipboard(text)) flashCopied(tag);
  };

  const handleCopyFreeKey = async () => {
    const key = await benefits.revealKey();
    if (!mountedRef.current || !key) return;
    if (await writeClipboard(key)) flashCopied('free-key');
  };

  const handleToggleReveal = async () => {
    if (benefits.revealedKey) {
      benefits.hideKey();
      return;
    }
    await benefits.revealKey();
  };

  const handleApplyFreeKey = async () => {
    const key = await benefits.revealKey();
    if (!mountedRef.current || !key) return;
    onApplyFreeKey?.(key, freeKey?.apiBaseUrl || undefined);
    if (appliedTimerRef.current !== null) window.clearTimeout(appliedTimerRef.current);
    setAppliedFreeKey(true);
    appliedTimerRef.current = window.setTimeout(() => {
      appliedTimerRef.current = null;
      if (mountedRef.current) setAppliedFreeKey(false);
    }, 1800);
  };

  const handleCheckin = async () => {
    setCheckinNotice('');
    const result = await benefits.checkin();
    if (!mountedRef.current) return;
    if (!result.ok && result.needsPortal) {
      const target = safeExternalHttpUrl(data.checkin?.portalUrl || data.portalUrl);
      setCheckinNotice(t('plugin.ai_provider.benefits.checkin_captcha_hint'));
      if (target) onOpenExternalUrl?.(target);
    }
  };

  return (
    <div className="gn-benefits-stack" data-testid="plugin-provider-benefits-card">
      <div className="gn-benefits-toolbar">
        <button
          type="button"
          className="gn-benefit-btn is-ghost is-compact"
          disabled={benefits.loading}
          onClick={() => void benefits.refresh()}
        >
          <ReloadGlyphIcon spinning={benefits.loading} />
          <span>{t('plugin.ai_provider.account.refresh')}</span>
        </button>
        {showToolbarPortalAction && (
          <button
            type="button"
            className="gn-benefit-btn is-ghost is-compact"
            onClick={() => onOpenExternalUrl?.(portalUrl)}
          >
            <ExternalGlyphIcon />
            <span>{t('plugin.ai_provider.benefits.checkin_view_portal')}</span>
          </button>
        )}
      </div>

      {data.checkin && (
        <CheckinStrip
          checkin={data.checkin}
          portalUrl={portalUrl}
          checkingIn={benefits.checkingIn}
          notice={checkinNotice}
          t={t}
          onCheckin={() => void handleCheckin()}
          onOpenPortal={onOpenExternalUrl}
        />
      )}

      {freeKey && (
        <div className="gn-benefit-key-panel">
          <div className="gn-benefit-key-head">
            <span className="gn-benefit-key-title">
              <strong>{t('plugin.ai_provider.benefits.free_key_title')}</strong>
              <span className="gn-benefit-pill is-ok">{t('plugin.ai_provider.benefits.free_tag')}</span>
            </span>
            {!freeKey.active && (
              <span className="gn-benefit-pill is-exhausted">
                {t('plugin.ai_provider.benefits.free_key_disabled')}
              </span>
            )}
          </div>

          <div className="gn-benefit-code-row">
            <code className="gn-benefit-code-value" title={benefits.revealedKey || freeKey.maskedKey}>
              {benefits.revealedKey || freeKey.maskedKey}
            </code>
            <div className="gn-benefit-code-actions">
              {onApplyFreeKey && freeKey.active && (
                <button
                  type="button"
                  className="gn-benefit-btn is-primary is-compact"
                  disabled={benefits.keyBusy}
                  onClick={() => void handleApplyFreeKey()}
                >
                  {appliedFreeKey ? <CheckGlyphIcon /> : <BoltGlyphIcon />}
                  <span>
                    {t(
                      appliedFreeKey
                        ? 'plugin.ai_provider.benefits.free_key_applied'
                        : 'plugin.ai_provider.benefits.free_key_apply',
                    )}
                  </span>
                </button>
              )}
              <button
                type="button"
                className="gn-benefit-btn is-secondary is-compact"
                disabled={benefits.keyBusy}
                onClick={() => void handleCopyFreeKey()}
              >
                {copiedTag === 'free-key' ? <CheckGlyphIcon /> : <CopyGlyphIcon />}
                <span>
                  {t(
                    copiedTag === 'free-key'
                      ? 'plugin.ai_provider.account.keys_copied'
                      : 'plugin.ai_provider.account.keys_copy',
                  )}
                </span>
              </button>
              <button
                type="button"
                className="gn-benefit-btn is-ghost is-compact"
                disabled={benefits.keyBusy}
                onClick={() => void handleToggleReveal()}
              >
                {benefits.revealedKey ? <EyeOffGlyphIcon /> : <EyeGlyphIcon />}
                <span>
                  {t(
                    benefits.revealedKey
                      ? 'plugin.ai_provider.account.keys_hide'
                      : 'plugin.ai_provider.account.keys_show',
                  )}
                </span>
              </button>
            </div>
          </div>

          {freeKey.apiBaseUrl && (
            <div className="gn-benefit-endpoint-row">
              <span className="gn-benefit-endpoint-label">
                <span>{t('plugin.ai_provider.benefits.api_base')}</span>
              </span>
              <code className="gn-benefit-code-value" title={freeKey.apiBaseUrl}>{freeKey.apiBaseUrl}</code>
              <button
                type="button"
                className="gn-benefit-btn is-ghost is-compact"
                onClick={() => void handleCopyText('api-base', freeKey.apiBaseUrl)}
              >
                {copiedTag === 'api-base' ? <CheckGlyphIcon /> : <CopyGlyphIcon />}
                <span>
                  {t(
                    copiedTag === 'api-base'
                      ? 'plugin.ai_provider.account.keys_copied'
                      : 'plugin.ai_provider.account.keys_copy',
                  )}
                </span>
              </button>
            </div>
          )}

          {data.usage && (
            <UsageGrid usage={data.usage} resetDeadline={benefits.resetDeadline} settled={settled} t={t} />
          )}
        </div>
      )}

      <FreeModelsRow
        models={data.models}
        copiedTag={copiedTag}
        t={t}
        onSelectModel={onSelectModel}
        onCopyText={(tag, text) => void handleCopyText(tag, text)}
      />

      {data.invite && (
        <InviteSubpanel
          invite={data.invite}
          locale={locale}
          copied={copiedTag === 'invite-link'}
          settled={settled}
          t={t}
          onCopyLink={() => void handleCopyText('invite-link', data.invite!.inviteUrl)}
        />
      )}

      {benefits.error && (
        <p className="gn-account-error" role="alert">{benefits.error}</p>
      )}
    </div>
  );
}

const AIPluginProviderBenefitsCard = memo(AIPluginProviderBenefitsCardInner);
export default AIPluginProviderBenefitsCard;
