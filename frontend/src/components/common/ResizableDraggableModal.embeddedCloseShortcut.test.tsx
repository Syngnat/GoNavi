// @vitest-environment jsdom
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import ResizableDraggableModal from './ResizableDraggableModal';
import { isCloseShortcutInteractionBlocked } from '../../utils/closeTabShortcut';

describe('ResizableDraggableModal embedded mode close shortcut', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  afterEach(() => {
    if (root) {
      act(() => {
        root!.unmount();
      });
      root = null;
    }
    container?.remove();
    container = null;
  });

  it('does not block Cmd/Ctrl+W when rendered embedded inside a workbench tab such as Settings Center', () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    act(() => {
      root!.render(
        <ResizableDraggableModal embedded open title={null} closable={false} footer={null}>
          <button type="button" data-testid="embedded-inner-button">Inside Settings Tab</button>
        </ResizableDraggableModal>,
      );
    });

    const embeddedRoot = container.querySelector('.gn-embedded-modal');
    expect(embeddedRoot).not.toBeNull();
    expect(embeddedRoot?.getAttribute('data-gonavi-close-shortcut-guard')).toBeNull();
    expect(embeddedRoot?.getAttribute('data-gonavi-close-shortcut-blocks-background')).toBeNull();

    const innerButton = container.querySelector('[data-testid="embedded-inner-button"]');
    expect(isCloseShortcutInteractionBlocked(innerButton, document)).toBe(false);
  });
});
