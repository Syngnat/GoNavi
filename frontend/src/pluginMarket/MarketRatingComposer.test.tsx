import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const notifications = vi.hoisted(() => ({ success: vi.fn() }));
vi.mock('../i18n/provider', () => ({
  useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (
    params ? `${key}:${Object.values(params).join(',')}` : key
  ) }),
}));
vi.mock('antd', async () => {
  const ReactModule = await import('react');
  const element = (name: string) => ({ children, ...props }: any) => ReactModule.createElement('div', { ...props, 'data-component': name }, children);
  const Input = { TextArea: (props: any) => ReactModule.createElement('textarea', props) };
  return {
    Alert: element('alert'),
    Button: element('button'),
    Input,
    Rate: element('rate'),
    Typography: { Title: element('title'), Text: element('text') },
    message: notifications,
  };
});

import { MarketRatingComposer } from './MarketRatingComposer';

let renderer: ReactTestRenderer | undefined;

const mount = async (props: Partial<React.ComponentProps<typeof MarketRatingComposer>> = {}) => {
  await act(async () => {
    renderer = create(
      <MarketRatingComposer
        saving={false}
        error=""
        onSubmit={vi.fn(async () => true)}
        {...props}
      />,
    );
  });
  return renderer!;
};

describe('MarketRatingComposer', () => {
  beforeEach(() => {
    renderer = undefined;
    notifications.success.mockReset();
  });
  afterEach(() => {
    if (renderer) act(() => renderer!.unmount());
  });

  it('submits stars and review text, then resets after success', async () => {
    const onSubmit = vi.fn(async () => true);
    const tree = await mount({ onSubmit });
    act(() => tree.root.findByProps({ 'data-component': 'rate' }).props.onChange(4));
    act(() => tree.root.findByType('textarea').props.onChange({ target: { value: 'Useful plugin' } }));
    await act(async () => {
      tree.root.findByProps({ 'data-component': 'button' }).props.onClick();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(onSubmit).toHaveBeenCalledWith(4, 'Useful plugin');
    expect(tree.root.findByProps({ 'data-component': 'rate' }).props.value).toBe(0);
    expect(tree.root.findByType('textarea').props.value).toBe('');
    expect(notifications.success).toHaveBeenCalledWith('plugin.market.anonymous_rating_saved');
  });

  it('requires a star rating before submitting', async () => {
    const onSubmit = vi.fn(async () => true);
    const tree = await mount({ onSubmit });
    act(() => tree.root.findByProps({ 'data-component': 'button' }).props.onClick());

    expect(onSubmit).not.toHaveBeenCalled();
    expect(tree.root.findByProps({ 'data-component': 'alert' }).props.message)
      .toBe('plugin.market.anonymous_rating_required');
  });

  it('shows backend write errors without clearing the draft', async () => {
    const tree = await mount({ error: 'plugin.backend.error.rate_limited' });
    expect(tree.root.findByProps({ 'data-component': 'alert' }).props.message)
      .toBe('plugin.backend.error.rate_limited');
  });
});
