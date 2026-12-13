import { describe, expect, it } from 'vitest';

import {
  MAX_SEEN_MESSAGE_IDENTITIES,
  MAX_TOTAL_RETAINED_MESSAGES,
  retainMessagesPerSubscription,
  type WorkbenchMessage,
} from './messageQueueWorkbenchModel';

const message = (id: string, subscriptionId: string): WorkbenchMessage => ({
  id,
  subscriptionId,
  direction: 'received',
  destination: 'orders.events',
  receivedAt: 0,
  preview: '',
  row: {},
});

describe('retainMessagesPerSubscription', () => {
  it('keeps each subscription up to its own limit', () => {
    const messages = [
      message('a1', 'a'), message('b1', 'b'), message('a2', 'a'), message('b2', 'b'),
      message('a3', 'a'),
    ];
    const retained = retainMessagesPerSubscription(messages, new Map([['a', 2], ['b', 1]]));

    expect(retained.map((item) => item.id)).toEqual(['a2', 'b2', 'a3']);
  });

  it('does not let a small subscription evict a large one', () => {
    // 这正是固定 1000 上限的问题：订阅 A 只要 50 条，不应把订阅 B 的 5000 条挤掉。
    const messages = Array.from({ length: 300 }, (_, index) => message(`b${index}`, 'b'))
      .concat(Array.from({ length: 10 }, (_, index) => message(`a${index}`, 'a')));
    const retained = retainMessagesPerSubscription(messages, new Map([['a', 50], ['b', 5000]]));

    expect(retained.filter((item) => item.subscriptionId === 'b')).toHaveLength(300);
    expect(retained.filter((item) => item.subscriptionId === 'a')).toHaveLength(10);
  });

  it('treats an unknown subscription as unlimited', () => {
    const messages = [message('x1', 'x'), message('x2', 'x')];
    expect(retainMessagesPerSubscription(messages, new Map())).toHaveLength(2);
  });

  it('returns the same array when nothing needs trimming', () => {
    // 持续订阅每轮 append 都走这里：未超配额时应零分配直接返回，
    // 否则大列表每轮都要重建一次数组。
    const messages = [message('a1', 'a'), message('a2', 'a')];
    expect(retainMessagesPerSubscription(messages, new Map([['a', 10]]))).toBe(messages);
  });

  it('keeps global arrival order instead of grouping by subscription', () => {
    const messages = [
      message('a1', 'a'), message('b1', 'b'), message('a2', 'a'), message('b2', 'b'),
    ];
    const retained = retainMessagesPerSubscription(messages, new Map([['a', 5], ['b', 5]]));
    expect(retained.map((item) => item.id)).toEqual(['a1', 'b1', 'a2', 'b2']);
  });

  it('keeps a retention ceiling well above the old fixed 1000', () => {
    expect(MAX_TOTAL_RETAINED_MESSAGES).toBeGreaterThan(1000);
    expect(MAX_SEEN_MESSAGE_IDENTITIES).toBe(MAX_TOTAL_RETAINED_MESSAGES);
  });
});
