import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PluginAPIError, pluginErrorText } from '../plugins/apiResult';
import { marketAPI } from './api';
import { sourceMarketAPI } from './sourceApi';
import type { MarketPlugin, MarketRating } from './types';

export function useMarketDetail(id: string, sourceId?: string, scoped = false) {
  const client = useMemo(() => scoped && sourceId ? sourceMarketAPI(sourceId) : marketAPI, [scoped, sourceId]);
  const [plugin, setPlugin] = useState<MarketPlugin | null>(null);
  const [ratings, setRatings] = useState<MarketRating[]>([]);
  const [error, setError] = useState('');
  const [ratingsError, setRatingsError] = useState('');
  const [ratingWriteError, setRatingWriteError] = useState('');
  const [ratingSaving, setRatingSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const request = useRef(0);
  const load = useCallback(async (silent = false) => {
    const token = ++request.current;
    if (!silent) setLoading(true);
    setError(''); setRatingsError('');
    try {
      const [detail, reviews] = await Promise.allSettled([client.detail(id), client.ratings(id)]);
      if (detail.status === 'rejected') throw detail.reason;
      if (sourceId && detail.value.sourceId !== sourceId) throw new PluginAPIError('plugin.market.error.source_changed');
      if (request.current === token) {
        setPlugin(detail.value);
        if (reviews.status === 'fulfilled') setRatings(reviews.value);
        else setRatingsError(pluginErrorText(reviews.reason));
      }
    } catch (cause) { if (request.current === token) setError(pluginErrorText(cause)); }
    finally { if (!silent && request.current === token) setLoading(false); }
  }, [id, sourceId, client]);
  useEffect(() => {
    setPlugin(null);
    setRatings([]);
    setRatingWriteError('');
    setRatingSaving(false);
    void load();
    return () => { request.current++; };
  }, [load]);
  const saveRating = useCallback(async (stars: number, body: string, version: string) => {
    setRatingSaving(true);
    setRatingWriteError('');
    try {
      await client.rateAnonymous(id, stars, body, version);
      await load(true);
      return true;
    } catch (cause) {
      setRatingWriteError(pluginErrorText(cause));
      return false;
    } finally {
      setRatingSaving(false);
    }
  }, [client, id, load]);
  return { plugin, ratings, error, ratingsError, ratingWriteError, ratingSaving, loading, load, saveRating };
}
