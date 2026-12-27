import { useI18n } from '../i18n/provider';

interface Props {
  count?: number;
}

export function MarketSkeletonGrid({ count = 6 }: Props) {
  const { t } = useI18n();
  const slots = Array.from({ length: count }, (_, index) => index);

  return (
    <div
      className="plugin-market-loading"
      aria-busy="true"
      role="status"
      aria-label={t('plugin.market.loading_skeleton', { defaultValue: 'Loading marketplace catalog...' })}
    >
      <div className="plugin-market-skeleton-grid" data-testid="market-skeleton-grid">
        {slots.map((slot) => (
          <div key={slot} className="plugin-market-skeleton-card" data-testid="market-skeleton-card" aria-hidden="true">
            <div className="plugin-market-skeleton-head">
              <span className="plugin-market-skeleton-avatar plugin-market-shimmer" />
              <div className="plugin-market-skeleton-titles">
                <span className="plugin-market-skeleton-line is-title plugin-market-shimmer" />
                <span className="plugin-market-skeleton-line is-sub plugin-market-shimmer" />
              </div>
              <span className="plugin-market-skeleton-pill plugin-market-shimmer" />
            </div>
            <div className="plugin-market-skeleton-body">
              <span className="plugin-market-skeleton-line plugin-market-shimmer" />
              <span className="plugin-market-skeleton-line plugin-market-shimmer" />
              <span className="plugin-market-skeleton-line is-short plugin-market-shimmer" />
            </div>
            <div className="plugin-market-skeleton-foot">
              <span className="plugin-market-skeleton-line is-meta plugin-market-shimmer" />
              <span className="plugin-market-skeleton-btn plugin-market-shimmer" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
