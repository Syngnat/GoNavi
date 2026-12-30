import { useEffect, useMemo, useRef, useState } from 'react';
import { useOptionalI18n } from '../../i18n/provider';
import { t as translate } from '../../i18n';
import { GonaviSlidingActivePill } from '../../ui-kit/primitives/SlidingActivePill';
import {
  contextTierOptions,
  formatContextTier,
  parseContextTier,
  snapContextTier,
  type ModelCatalogEntry,
} from '../../utils/modelsDevCatalog';

// Context window as tier bubbles instead of a free number: the models.dev catalog
// (plus whatever the plugin declares) decides the tiers a selected model can
// reach, and a typed 1M / 1000000 lands on the same tier.
export default function AIPluginProviderContextPicker({
  modelIds, value, onChange, catalog,
}: {
  modelIds: string[];
  value?: number;
  onChange: (value: number) => void;
  // Optional models.dev public catalog index; falls back to common tiers when absent.
  catalog?: Map<string, ModelCatalogEntry>;
}) {
  const t = useOptionalI18n()?.t ?? translate;
  const trackRef = useRef<HTMLDivElement>(null);
  const tiers = useMemo(() => contextTierOptions(catalog, modelIds), [catalog, modelIds]);
  const current = snapContextTier(value ?? 0);
  const [draft, setDraft] = useState(formatContextTier(value));
  useEffect(() => { setDraft(formatContextTier(value)); }, [value]);

  const commit = () => {
    const parsed = parseContextTier(draft);
    if (parsed === null) {
      setDraft(formatContextTier(value));
      return;
    }
    setDraft(formatContextTier(parsed));
    onChange(parsed);
  };

  return (
    <div className="gn-context-picker">
      <span className="gn-context-label">{t('plugin.ai_provider.context')}</span>
      <div className="gn-context-chips">
        <div
          ref={trackRef}
          className="gn-plugin-context-tier-switch"
          role="radiogroup"
          aria-label={t('plugin.ai_provider.context')}
        >
          <GonaviSlidingActivePill
            containerRef={trackRef}
            activeSelector=".gn-context-chip.is-on"
            deps={[current, tiers.join(',')]}
            className="gn-plugin-context-tier-pill"
          />
          {tiers.map((tier) => {
            const active = current === tier;
            return (
              <button
                type="button"
                role="radio"
                key={tier}
                className={active ? 'gn-context-chip is-on' : 'gn-context-chip'}
                aria-checked={active}
                aria-pressed={active}
                onClick={() => onChange(tier)}
              >
                {formatContextTier(tier)}
              </button>
            );
          })}
        </div>
        <input
          className="gn-context-input"
          value={draft}
          placeholder={t('plugin.ai_provider.context_placeholder')}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); commit(); } }}
        />
      </div>
    </div>
  );
}
