import { useState } from 'react';
import { Alert, Button, Input, Rate, Typography, message } from 'antd';
import { useI18n } from '../i18n/provider';

export interface MarketRatingComposerProps {
  saving: boolean;
  error: string;
  onSubmit: (stars: number, body: string) => Promise<boolean>;
}

const byteLength = (value: string): number => new TextEncoder().encode(value).length;

export function MarketRatingComposer({ saving, error, onSubmit }: MarketRatingComposerProps) {
  const { t } = useI18n();
  const [stars, setStars] = useState(0);
  const [body, setBody] = useState('');
  const [validationError, setValidationError] = useState('');
  const bodyBytes = byteLength(body);

  const submit = async () => {
    if (saving) return;
    if (stars < 1 || stars > 5) {
      setValidationError(t('plugin.market.anonymous_rating_required'));
      return;
    }
    if (bodyBytes > 4000) {
      setValidationError(t('plugin.market.anonymous_rating_too_long'));
      return;
    }
    setValidationError('');
    if (await onSubmit(stars, body)) {
      setStars(0);
      setBody('');
      void message.success(t('plugin.market.anonymous_rating_saved'));
    }
  };

  return <section className="market-detail-rating-compose" aria-label={t('plugin.market.anonymous_rating_title')}>
    <Typography.Title level={5}>{t('plugin.market.anonymous_rating_title')}</Typography.Title>
    <Typography.Text type="secondary" className="market-detail-rating-compose-hint">
      {t('plugin.market.anonymous_rating_hint')}
    </Typography.Text>
    <div className="market-detail-rating-compose-stars">
      <Rate value={stars} onChange={setStars} disabled={saving} aria-label={t('plugin.market.rating_stars')} />
      <span>{stars > 0 ? t('plugin.market.rating_stars_value', { count: stars }) : t('plugin.market.rating_stars_empty')}</span>
    </div>
    <Input.TextArea
      value={body}
      onChange={(event) => setBody(event.target.value)}
      placeholder={t('plugin.market.anonymous_rating_placeholder')}
      autoSize={{ minRows: 3, maxRows: 7 }}
      disabled={saving}
    />
    <div className="market-detail-rating-compose-footer">
      <span className={bodyBytes > 4000 ? 'is-over-limit' : ''}>{bodyBytes}/4000</span>
      <Button type="primary" loading={saving} onClick={() => void submit()}>
        {t('plugin.market.save_rating')}
      </Button>
    </div>
    {(validationError || error) && <Alert type="error" showIcon message={validationError || error} />}
  </section>;
}
