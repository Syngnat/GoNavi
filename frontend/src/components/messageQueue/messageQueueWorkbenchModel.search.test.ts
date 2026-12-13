import { describe, expect, it } from 'vitest';

import { messageMatchesSearch } from './messageQueueWorkbenchModel';

const message = (destination: string, row: Record<string, any>) => ({ destination, row });

describe('messageMatchesSearch', () => {
  it('matches a Kafka payload prefix carried by the metadata list', () => {
    const item = message('orders.events', {
      partition: 2,
      offset: 10,
      key: 'k1',
      value_preview: '{"deviceId":"x","batteryVol":"3.58"}',
    });
    expect(messageMatchesSearch(item, 'batteryVol')).toBe(true);
    expect(messageMatchesSearch(item, 'BATTERYVOL')).toBe(true);
    expect(messageMatchesSearch(item, 'missing-token')).toBe(false);
  });

  it('matches the destination and a fully loaded payload', () => {
    expect(messageMatchesSearch(message('orders.events', {}), 'orders')).toBe(true);
    expect(messageMatchesSearch(message('orders.events', { payload: '{"weight":9.5}' }), '9.5')).toBe(true);
  });

  it('treats an empty query as no filter', () => {
    expect(messageMatchesSearch(message('anything', {}), '   ')).toBe(true);
  });
});
