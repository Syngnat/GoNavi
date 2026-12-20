import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../wailsjs/go/app/App', () => ({
  GetBrandIconDataURL: vi.fn(async () => {
    throw new Error('offline');
  }),
}));

import { BRAND_ICON_FALLBACK_SRC } from '../brand/brandIcons';
import BrandIconPicker from './BrandIconPicker';

describe('BrandIconPicker offline fallback', () => {
  it('replaces pending skeletons with fallback artwork when preview loading fails', async () => {
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(React.createElement(BrandIconPicker, { value: '02', onChange: () => {} }));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const images = renderer.root.findAll((node) => node.props.src !== undefined);
    expect(images).toHaveLength(16);
    expect(images.filter((node) => node.props.src === BRAND_ICON_FALLBACK_SRC)).toHaveLength(15);
    const skeletons = renderer.root.findAll(
      (node) => typeof node.props.className === 'string' && node.props.className.includes('ant-skeleton'),
    );
    expect(skeletons).toHaveLength(0);
  });
});
