import React from 'react';
import { readFileSync } from 'node:fs';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it } from 'vitest';
import { RollingNumber } from './RollingNumber';
import { resolveChartMotionConfig } from '../../utils/chartMotion';

describe('RollingNumber & chartMotion', () => {
    it('renders vertical digit reels with right-anchored keys and translates each digit slot', () => {
        let renderer: ReactTestRenderer;
        act(() => {
            renderer = create(<RollingNumber value="3.75 MB" dataStatisticValue="3.75" />);
        });

        const host = renderer!.root.findByProps({ 'data-rolling-value': '3.75 MB' });
        expect(host.props['aria-label']).toBe('3.75 MB');
        expect(host.props['data-statistic-value']).toBe('3.75');

        const reels = renderer!.root.findAllByProps({ className: 'gn-rolling-number-reel' });
        expect(reels.map((node) => node.props['data-digit'])).toEqual([3, 7, 5]);
        expect(reels[0].props.style.transform).toBe('translateY(-30%)');
        expect(reels[1].props.style.transform).toBe('translateY(-70%)');
        expect(reels[2].props.style.transform).toBe('translateY(-50%)');

        act(() => {
            renderer!.update(<RollingNumber value="3.82 MB" />);
        });
        const updatedReels = renderer!.root.findAllByProps({ className: 'gn-rolling-number-reel' });
        expect(updatedReels.map((node) => node.props['data-digit'])).toEqual([3, 8, 2]);
        expect(updatedReels[1].props.style.transform).toBe('translateY(-80%)');
        expect(updatedReels[2].props.style.transform).toBe('translateY(-20%)');

        renderer!.unmount();
    });

    it('resolves three-tier chart motion config for fluid, snappy, reduced, and live polling modes', () => {
        expect(resolveChartMotionConfig('fluid')).toEqual({
            level: 'fluid',
            mode: 'static',
            isAnimationActive: true,
            animationDuration: 420,
            animationEasing: 'ease-out',
            showLiveTipPulse: false,
        });
        expect(resolveChartMotionConfig('snappy')).toEqual({
            level: 'snappy',
            mode: 'static',
            isAnimationActive: true,
            animationDuration: 220,
            animationEasing: 'ease-out',
            showLiveTipPulse: false,
        });
        expect(resolveChartMotionConfig('reduced')).toEqual({
            level: 'reduced',
            mode: 'static',
            isAnimationActive: false,
            animationDuration: 0,
            animationEasing: 'linear',
            showLiveTipPulse: false,
        });
        expect(resolveChartMotionConfig('fluid', { mode: 'live' })).toEqual({
            level: 'fluid',
            mode: 'live',
            isAnimationActive: false,
            animationDuration: 0,
            animationEasing: 'linear',
            showLiveTipPulse: false,
        });
    });

    it('aligns rolling digit slots and decimal points on the same center axis instead of baseline', () => {
        const css = readFileSync(
            new URL('../../styles/v2ThemeWorkbench/v2-theme-workbench-08-v2-redis-motion.css', import.meta.url),
            'utf8',
        );
        const containerRule = css.match(/\.gn-rolling-number\s*\{([^}]+)\}/);
        expect(containerRule).not.toBeNull();
        expect(containerRule![1]).toContain('align-items: center;');
        expect(containerRule![1]).not.toContain('align-items: baseline');
        expect(css).toContain('.gn-rolling-number::before');

        // Lock 10-track grid reel geometry to 1000% of slot height so WebKit
        // fractional line-height rounding never shifts higher digits (e.g. 5/6)
        // below lower digits (e.g. 0) when translated by -digit * 10%.
        const reelRule = css.match(/\.gn-rolling-number-reel\s*\{([^}]+)\}/);
        expect(reelRule).not.toBeNull();
        expect(reelRule![1]).toContain('display: grid;');
        expect(reelRule![1]).toContain('grid-template-rows: repeat(10, minmax(0, 1fr));');
        expect(reelRule![1]).toContain('height: 1000%;');

        const digitRule = css.match(/\.gn-rolling-number-digit\s*\{([^}]+)\}/);
        expect(digitRule).not.toBeNull();
        expect(digitRule![1]).toContain('min-height: 0;');
        expect(digitRule![1]).toContain('line-height: 1;');

        const staticRule = css.match(/\.gn-rolling-number-static\s*\{([^}]+)\}/);
        expect(staticRule).not.toBeNull();
        expect(staticRule![1]).toContain('display: inline-flex;');
        expect(staticRule![1]).toContain('line-height: 1;');
    });
});
