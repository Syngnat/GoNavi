/** @vitest-environment jsdom */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GonaviActionFeedbackButton,
  GonaviCollapsibleGroup,
  GonaviSurfaceCard,
  GonaviThemeProvider,
  useGonaviTheme,
} from '../index';

describe('UI Kit WCAG 4.1.2, exit transition, and reactive motion regressions', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    delete document.body.dataset.motionLevel;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    delete document.body.dataset.motionLevel;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('keeps actions outside <summary>, holds <details open> while exit animation settles, and syncs native onToggle', async () => {
    const onOpenChange = vi.fn();

    act(() => {
      root.render(
        <GonaviCollapsibleGroup
          title="Capabilities"
          defaultOpen
          onOpenChange={onOpenChange}
          actions={<button type="button" className="sibling-act">Grant</button>}
        >
          <div>db.query</div>
        </GonaviCollapsibleGroup>,
      );
    });

    const summary = container.querySelector('summary.gn-collapsible-summary') as HTMLElement;
    const details = container.querySelector('details.gn-collapsible-group') as HTMLDetailsElement;
    const grid = container.querySelector('.gn-ui-disclosure-grid') as HTMLDivElement;

    // WCAG 4.1.2: interactive action button is a sibling outside <summary>
    expect(summary.querySelector('button')).toBeNull();
    expect(container.querySelector('.gn-collapsible-actions .sibling-act')).toBeTruthy();

    let resolveAnim!: () => void;
    const finished = new Promise<Animation>((resolve) => {
      resolveAnim = () => resolve({} as Animation);
    });
    grid.getAnimations = vi.fn().mockReturnValue([{ finished } as unknown as Animation]);

    act(() => {
      summary.click();
    });

    // While exit animation is active, data-open is false but <details open> remains mounted!
    expect(grid.getAttribute('data-open')).toBe('false');
    expect(details.open).toBe(true);
    expect(grid.hasAttribute('data-closing')).toBe(true);

    await act(async () => {
      resolveAnim();
      await Promise.resolve();
    });

    expect(details.open).toBe(false);
    expect(grid.hasAttribute('data-closing')).toBe(false);

    // Native toggle event (e.g. find-in-page) syncs state back
    act(() => {
      details.open = true;
      details.dispatchEvent(new Event('toggle'));
    });
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    expect(details.getAttribute('data-open')).toBe('true');
  });

  it('emits aria-pressed="false" on unselected toggle GonaviSurfaceCard and sets tabIndex=-1 on disabled CollapsibleGroup', () => {
    act(() => {
      root.render(
        <div>
          <GonaviSurfaceCard header="Card A" selected={false} onClick={() => {}} />
          <GonaviCollapsibleGroup title="Locked group" disabled>
            <div>Hidden</div>
          </GonaviCollapsibleGroup>
        </div>,
      );
    });

    const cardBtn = container.querySelector('.gn-surface-card[role="button"]') as HTMLElement;
    expect(cardBtn.getAttribute('aria-pressed')).toBe('false');

    const disabledSummary = container.querySelector('summary.gn-collapsible-summary') as HTMLElement;
    expect(disabledSummary.getAttribute('tabindex')).toBe('-1');
    expect(disabledSummary.getAttribute('aria-disabled')).toBe('true');
  });

  it('clears prior success timer when GonaviActionFeedbackButton is re-clicked with a slow async action', async () => {
    vi.useFakeTimers();
    let callCount = 0;
    let resolveSecond!: () => void;

    const action = vi.fn(() => {
      callCount += 1;
      if (callCount === 1) return 'sync-ok';
      return new Promise<void>((resolve) => {
        resolveSecond = resolve;
      });
    });

    act(() => {
      root.render(
        <GonaviActionFeedbackButton onAction={action} feedbackDurationMs={1400}>
          Apply
        </GonaviActionFeedbackButton>,
      );
    });

    const btn = container.querySelector('.gn-action-feedback-btn') as HTMLButtonElement;

    // First click enters success immediately (1400ms timer starts)
    act(() => {
      btn.click();
    });
    expect(btn.getAttribute('data-feedback-state')).toBe('success');

    // At 1000ms, click again to start slow async action
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    act(() => {
      btn.click();
    });
    expect(btn.getAttribute('data-feedback-state')).toBe('pending');

    // Advancing past the first click's 1400ms mark MUST NOT reset pending -> idle!
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(btn.getAttribute('data-feedback-state')).toBe('pending');

    await act(async () => {
      resolveSecond();
      await Promise.resolve();
    });
    expect(btn.getAttribute('data-feedback-state')).toBe('success');
  });

  it('observes document.body[data-motion-level] dynamically when GonaviThemeProvider omits motionLevel', async () => {
    const Probe: React.FC = () => {
      const { motionLevel } = useGonaviTheme();
      return <span className="motion-probe">{motionLevel}</span>;
    };

    act(() => {
      root.render(
        <GonaviThemeProvider>
          <Probe />
        </GonaviThemeProvider>,
      );
    });

    const host = container.querySelector('.gonavi-plugin-root') as HTMLElement;
    expect(host.getAttribute('data-motion-level')).toBe('fluid');
    expect(container.querySelector('.motion-probe')?.textContent).toBe('fluid');

    await act(async () => {
      document.body.dataset.motionLevel = 'snappy';
      await Promise.resolve();
    });

    expect(host.getAttribute('data-motion-level')).toBe('snappy');
    expect(container.querySelector('.motion-probe')?.textContent).toBe('snappy');

    await act(async () => {
      document.body.dataset.motionLevel = 'reduced';
      await Promise.resolve();
    });

    expect(host.getAttribute('data-motion-level')).toBe('reduced');
    expect(container.querySelector('.motion-probe')?.textContent).toBe('reduced');
  });
});
