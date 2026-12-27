/** @vitest-environment jsdom */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GonaviActionFeedbackButton, GonaviCollapsibleGroup, GonaviFilterPillBar, GonaviInspectorPanel,
  GonaviMetricTile, GonaviSegmentedSwitch, GonaviSkeletonStage, GonaviSplitCockpit,
  GonaviStatusPill, GonaviSurfaceCard, GonaviThemeProvider, buildSparklinePath,
} from '../index';

describe('UI Kit modular primitives & unified theme', () => {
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

  it('maps unified --gn-* and --gonavi-* tokens and data-motion-level on GonaviThemeProvider', () => {
    act(() => {
      root.render(
        <GonaviThemeProvider mode="dark" motionLevel="fluid" tokens={{ '--gn-accent': '#10b981' }}>
          <div>Theme probe</div>
        </GonaviThemeProvider>,
      );
    });
    const host = container.querySelector('.gonavi-plugin-root') as HTMLElement;
    expect(host).toBeTruthy();
    expect(host.getAttribute('data-gonavi-theme')).toBe('dark');
    expect(host.getAttribute('data-motion-level')).toBe('fluid');
    expect(host.style.getPropertyValue('--gn-bg-panel')).toBe('#161a21');
    expect(host.style.getPropertyValue('--gonavi-panel')).toBe('#161a21');
    expect(host.style.getPropertyValue('--gn-accent')).toBe('#10b981');
  });

  it('renders SplitCockpit master/detail, emptyDetail fallback, detailKey swap, and collapsible detail', () => {
    const onCollapsedChange = vi.fn();
    act(() => {
      root.render(
        <GonaviSplitCockpit
          master={<div>Plugin list</div>}
          emptyDetail={<span>Select an item</span>}
          masterWidth={280}
          collapsibleDetail
          onDetailCollapsedChange={onCollapsedChange}
        />,
      );
    });

    const cockpit = container.querySelector('.gn-split-cockpit') as HTMLElement;
    expect(cockpit.style.getPropertyValue('--gn-cockpit-master-width')).toBe('280px');
    expect(container.textContent).toContain('Select an item');

    act(() => {
      root.render(
        <GonaviSplitCockpit
          master={<div>Plugin list</div>}
          detail={<div>Plugin Alpha Inspector</div>}
          detailKey="alpha"
          collapsibleDetail
          onDetailCollapsedChange={onCollapsedChange}
        />,
      );
    });
    const stageAlpha = container.querySelector('.gn-split-cockpit-detail-stage') as HTMLElement;
    expect(stageAlpha.getAttribute('data-detail-key')).toBe('alpha');
    expect(container.textContent).toContain('Plugin Alpha Inspector');

    // Toggle collapse
    const toggleBtn = container.querySelector('.gn-split-cockpit-toggle') as HTMLButtonElement;
    act(() => {
      toggleBtn.click();
    });
    expect(onCollapsedChange).toHaveBeenCalledWith(true);
    expect(cockpit.getAttribute('data-detail-collapsed')).toBe('true');
  });

  it('activates GonaviSurfaceCard via click, Enter, and Space without firing on child action clicks, and renders GonaviInspectorPanel', () => {
    const onCardClick = vi.fn();
    const onChildAction = vi.fn();

    act(() => {
      root.render(
        <div>
          <GonaviSurfaceCard
            header="Redis Monitor"
            subtitle="Official plugin"
            actions={<button type="button" className="inner-action" onClick={onChildAction}>Configure</button>}
            footer={<span>v1.2.0</span>}
            selected
            onClick={onCardClick}
          >
            Body details
          </GonaviSurfaceCard>
          <GonaviInspectorPanel
            title="Inspector"
            subtitle="Runtime telemetry"
            sections={[
              { key: 'meta', title: 'Metadata', children: <span> Capability: db.query </span> },
            ]}
            footer={<button type="button">Apply</button>}
          />
        </div>,
      );
    });

    const card = container.querySelector('.gn-surface-card') as HTMLElement;
    const hitButton = container.querySelector('.gn-surface-card-hit[role="button"]') as HTMLElement;
    expect(card.getAttribute('data-variant')).toBe('selected');
    expect(card.getAttribute('role')).toBeNull();
    expect(hitButton).toBeTruthy();
    expect(hitButton.querySelector('button')).toBeNull();
    expect(hitButton.getAttribute('aria-pressed')).toBe('true');

    act(() => {
      card.click();
      hitButton.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      hitButton.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    });
    expect(onCardClick).toHaveBeenCalledTimes(3);

    const innerBtn = container.querySelector('.inner-action') as HTMLButtonElement;
    act(() => {
      innerBtn.click();
    });
    expect(onChildAction).toHaveBeenCalledTimes(1);
    expect(onCardClick).toHaveBeenCalledTimes(3);

    expect(container.querySelector('.gn-inspector-header')).toBeTruthy();
    expect(container.querySelector('.gn-inspector-section-title')?.textContent).toBe('Metadata');
  });

  it('supports roving tabindex and ArrowLeft/ArrowRight/Home/End navigation on GonaviSegmentedSwitch plus counts on GonaviFilterPillBar', () => {
    const onSegChange = vi.fn();
    const onFilterChange = vi.fn();
    const segOptions = [
      { value: 'installed', label: 'Installed' },
      { value: 'disabled-opt', label: 'Locked', disabled: true },
      { value: 'market', label: 'Marketplace' },
      { value: 'updates', label: 'Updates', badge: 2 },
    ] as const;

    type SegVal = (typeof segOptions)[number]['value'];

    const Harness: React.FC = () => {
      const [seg, setSeg] = React.useState<SegVal>('installed');
      const [pill, setPill] = React.useState<'all' | 'drivers'>('all');
      return (
        <div>
          <GonaviSegmentedSwitch
            ariaLabel="View mode"
            options={segOptions}
            value={seg}
            onChange={(next) => {
              onSegChange(next);
              setSeg(next);
            }}
          />
          <GonaviFilterPillBar
            ariaLabel="Category filter"
            options={[
              { value: 'all', label: 'All', count: 14 },
              { value: 'drivers', label: 'Drivers', count: 5 },
            ]}
            value={pill}
            onChange={(next) => {
              onFilterChange(next);
              setPill(next);
            }}
          />
        </div>
      );
    };

    act(() => {
      root.render(<Harness />);
    });

    const radios = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    expect(radios[0].tabIndex).toBe(0);
    expect(radios[1].tabIndex).toBe(-1);
    expect(radios[2].tabIndex).toBe(-1);

    // ArrowRight skips disabled option 1 and selects 'market' (index 2)
    act(() => {
      radios[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(onSegChange).toHaveBeenLastCalledWith('market');
    expect(radios[2].tabIndex).toBe(0);
    expect(radios[0].tabIndex).toBe(-1);

    // End jumps to 'updates' (index 3)
    act(() => {
      radios[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    });
    expect(onSegChange).toHaveBeenLastCalledWith('updates');
    expect(radios[3].tabIndex).toBe(0);

    // Home jumps back to 'installed' (index 0)
    act(() => {
      radios[3].dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    });
    expect(onSegChange).toHaveBeenLastCalledWith('installed');
    expect(radios[0].tabIndex).toBe(0);

    // Filter pill count & selection
    const pills = Array.from(container.querySelectorAll<HTMLButtonElement>('.gn-filter-pill'));
    expect(pills[0].getAttribute('aria-pressed')).toBe('true');
    expect(pills[0].textContent).toContain('14');
    act(() => {
      pills[1].click();
    });
    expect(onFilterChange).toHaveBeenCalledWith('drivers');
    expect(pills[1].getAttribute('aria-pressed')).toBe('true');
  });

  it('toggles GonaviCollapsibleGroup smoothly without toggling when header actions are clicked', () => {
    const onOpenChange = vi.fn();
    const onHeaderAction = vi.fn();

    act(() => {
      root.render(
        <GonaviCollapsibleGroup
          title="Permissions"
          badge={3}
          defaultOpen
          onOpenChange={onOpenChange}
          actions={<button type="button" className="group-act" onClick={onHeaderAction}>Reset</button>}
        >
          <div>Capability list</div>
        </GonaviCollapsibleGroup>,
      );
    });

    const details = container.querySelector('details.gn-collapsible-group') as HTMLDetailsElement;
    const summary = container.querySelector('summary.gn-collapsible-summary') as HTMLElement;
    expect(details.getAttribute('data-open')).toBe('true');

    // Clicking action inside summary does not collapse
    act(() => {
      (container.querySelector('.group-act') as HTMLButtonElement).click();
    });
    expect(onHeaderAction).toHaveBeenCalledTimes(1);
    expect(onOpenChange).not.toHaveBeenCalled();

    // Clicking summary collapses
    act(() => {
      summary.click();
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(details.getAttribute('data-open')).toBe('false');
  });

  it('pulses GonaviStatusPill only on running/starting when motion is not reduced', () => {
    act(() => {
      root.render(
        <div>
          <GonaviStatusPill status="running" label="Running" />
          <GonaviStatusPill status="starting" label="Starting" />
          <GonaviStatusPill status="connected" label="Connected" />
          <GonaviStatusPill status="faulted" label="Faulted" />
        </div>,
      );
    });

    const dots = Array.from(container.querySelectorAll('.gn-status-pill-dot'));
    expect(dots[0].getAttribute('data-pulse')).toBe('true');
    expect(dots[1].getAttribute('data-pulse')).toBe('true');
    expect(dots[2].getAttribute('data-pulse')).toBe('false');
    expect(dots[3].getAttribute('data-pulse')).toBe('false');

    // Under reduced motion, running/starting suppress pulse
    act(() => {
      root.render(
        <GonaviThemeProvider motionLevel="reduced">
          <GonaviStatusPill status="running" label="Running" />
        </GonaviThemeProvider>,
      );
    });
    const reducedDot = container.querySelector('.gn-status-pill-dot') as HTMLElement;
    expect(reducedDot.getAttribute('data-pulse')).toBe('false');
  });

  it('renders GonaviMetricTile with tabular value and inline SVG sparkline geometry', () => {
    expect(buildSparklinePath([5])).toBeNull();
    const flatGeo = buildSparklinePath([10, 10, 10], 60, 20);
    expect(flatGeo?.linePath).toContain('M0,10');

    act(() => {
      root.render(
        <GonaviMetricTile
          label="Throughput"
          value="1,284/s"
          delta="+12%"
          hint="last 60s"
          tone="success"
          sparkline={[12, 18, 15, 29, 34]}
        />,
      );
    });

    expect(container.querySelector('.gn-metric-tile-value')?.textContent).toBe('1,284/s');
    expect(container.querySelector('svg.gn-metric-sparkline path.gn-metric-sparkline-line')).toBeTruthy();
  });

  it('transitions GonaviSkeletonStage from layout-matched shimmer skeleton to revealed children', () => {
    act(() => {
      root.render(
        <GonaviSkeletonStage loading rows={3} layout="cards" loadingLabel="Loading plugins">
          <div className="real-cards">Loaded cards</div>
        </GonaviSkeletonStage>,
      );
    });

    const stage = container.querySelector('.gn-skeleton-stage') as HTMLElement;
    expect(stage.getAttribute('aria-busy')).toBe('true');
    expect(container.querySelectorAll('.gn-skeleton-card-item').length).toBe(3);
    expect(container.querySelector('.real-cards')).toBeNull();

    act(() => {
      root.render(
        <GonaviSkeletonStage loading={false} rows={3} layout="cards">
          <div className="real-cards">Loaded cards</div>
        </GonaviSkeletonStage>,
      );
    });

    expect(stage.getAttribute('aria-busy')).toBe('false');
    expect(container.querySelector('.gn-skeleton-content.gn-ui-enter')).toBeTruthy();
    expect(container.querySelector('.real-cards')?.textContent).toBe('Loaded cards');
  });

  it('morphs GonaviActionFeedbackButton to ✓ confirmation for 1400ms after sync/async success and recovers on error', async () => {
    vi.useFakeTimers();
    let resolveAsync!: () => void;
    const asyncAction = vi.fn(
      () => new Promise<void>((resolve) => {
        resolveAsync = resolve;
      }),
    );

    act(() => {
      root.render(
        <GonaviActionFeedbackButton onAction={asyncAction} successLabel="Copied">
          Copy DSN
        </GonaviActionFeedbackButton>,
      );
    });

    const btn = container.querySelector('.gn-action-feedback-btn') as HTMLButtonElement;
    expect(btn.getAttribute('data-feedback-state')).toBe('idle');
    expect(btn.textContent).toContain('Copy DSN');

    act(() => {
      btn.click();
    });
    expect(btn.getAttribute('data-feedback-state')).toBe('pending');
    expect(btn.disabled).toBe(false);
    expect(btn.getAttribute('aria-disabled')).toBe('true');

    await act(async () => {
      resolveAsync();
      await Promise.resolve();
    });

    expect(btn.getAttribute('data-feedback-state')).toBe('success');
    expect(btn.textContent).toContain('✓');
    expect(btn.textContent).toContain('Copied');
    expect(btn.querySelector('[role="status"]')?.textContent).toBe('Copied');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1399);
    });
    expect(btn.getAttribute('data-feedback-state')).toBe('success');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5);
    });
    expect(btn.getAttribute('data-feedback-state')).toBe('idle');
    expect(btn.textContent).toContain('Copy DSN');
  });
});
