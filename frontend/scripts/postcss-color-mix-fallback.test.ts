import { describe, expect, it } from 'vitest';
import postcss from 'postcss';
import postcssColorMixFallback, { replaceColorMixInValue } from './postcss-color-mix-fallback.mjs';

describe('postcss-color-mix-fallback', () => {
  it('computes exact rgba for static color-mix values', () => {
    expect(replaceColorMixInValue('color-mix(in srgb, #1677ff 20%, transparent)')).toBe('rgba(22, 119, 255, 0.2)');
    expect(replaceColorMixInValue('color-mix(in srgb, #ffffff 50%, #000000)')).toBe('rgba(128, 128, 128, 1)');
  });

  it('uses translucent rgba from CSS var fallback for low-opacity accent tints', () => {
    expect(
      replaceColorMixInValue('color-mix(in srgb, var(--gn-accent, #15803d) 12%, transparent)'),
    ).toBe('rgba(21, 128, 61, 0.12)');
  });

  it('preserves CSS variable solid fill for high-opacity panel backgrounds', () => {
    expect(
      replaceColorMixInValue('color-mix(in srgb, var(--gn-bg-panel, #fff) 94%, transparent)'),
    ).toBe('var(--gn-bg-panel, #fff)');
  });

  it('picks dominant color operand when mixing two theme variables', () => {
    expect(
      replaceColorMixInValue('1px solid color-mix(in srgb, var(--gn-accent) 24%, var(--gn-br-2))'),
    ).toBe('1px solid var(--gn-br-2)');
  });

  it('maps semantic theme variables without static fallback to safe rgba tints', () => {
    expect(
      replaceColorMixInValue('color-mix(in srgb, var(--gn-danger) 12%, transparent)'),
    ).toBe('rgba(239, 68, 68, 0.12)');
  });

  it('returns null when value does not contain color-mix', () => {
    expect(replaceColorMixInValue('var(--gn-bg-panel, #fff)')).toBeNull();
  });

  it('guards CSS custom properties behind @supports so Chromium 109 never hits IACVT', async () => {
    const input = `
      body[data-ui-version="v2"] {
        --gn-bg-selected: color-mix(in srgb, var(--gn-accent) 16%, transparent);
        background: color-mix(in srgb, var(--gn-bg-panel, #fff) 94%, transparent);
      }
    `;
    const result = await postcss([postcssColorMixFallback()]).process(input, { from: undefined });
    // Base rule has safe fallback for --gn-bg-selected without trailing color-mix override.
    expect(result.css).toContain('--gn-bg-selected: rgba(22, 119, 255, 0.16);');
    expect(result.css).toContain('@supports (color: color-mix(in srgb, red 50%, blue))');
    // Normal property keeps fallback-before-color-mix cascade.
    expect(result.css).toContain('background: var(--gn-bg-panel, #fff);');
    expect(result.css).toContain('background: color-mix(in srgb, var(--gn-bg-panel, #fff) 94%, transparent);');
  });
});
