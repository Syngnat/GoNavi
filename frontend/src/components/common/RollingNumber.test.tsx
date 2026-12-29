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
        expect(reels[0].props.style.transform).toBe('translate3d(0, -30%, 0)');
        expect(reels[1].props.style.transform).toBe('translate3d(0, -70%, 0)');
        expect(reels[2].props.style.transform).toBe('translate3d(0, -50%, 0)');

        act(() => {
            renderer!.update(<RollingNumber value="3.82 MB" />);
        });
        const updatedReels = renderer!.root.findAllByProps({ className: 'gn-rolling-number-reel' });
        expect(updatedReels.map((node) => node.props['data-digit'])).toEqual([3, 8, 2]);
        expect(updatedReels[1].props.style.transform).toBe('translate3d(0, -80%, 0)');
        expect(updatedReels[2].props.style.transform).toBe('translate3d(0, -20%, 0)');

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
    });
});
