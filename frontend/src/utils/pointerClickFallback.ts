// macOS 27.2 有一批系统级丢点击的反馈：鼠标按下了（尤其 mousedown 调用了 preventDefault 后，
// 如 rc-select OptionList），页面收不到 click，只有轻微移动或改用触控板才正常。
// 这里在 pointerup 后补发一次 click；正常浏览器已经发出 click 时不会重复。

const CLICKABLE_SELECTOR = [
  'button',
  '[role="button"]',
  'a[href]',
  '.ant-dropdown-trigger',
  '.ant-select-item-option',
  '[role="option"]',
  '.ant-dropdown-menu-item',
  '.ant-dropdown-menu-submenu-title',
  '[role="menuitem"]',
  '[role="menuitemcheckbox"]',
  '[role="menuitemradio"]',
  '.ant-cascader-menu-item',
  '.ant-select-tree-node-content-wrapper',
  '.ant-picker-cell-inner',
].join(', ');

const DISABLED_ANCESTOR_SELECTOR = [
  '.ant-btn-disabled',
  '.ant-select-item-option-disabled',
  '.ant-dropdown-menu-item-disabled',
  '.ant-dropdown-menu-submenu-disabled',
  '.ant-cascader-menu-item-disabled',
  '.ant-select-tree-treenode-disabled',
  '.ant-picker-cell-disabled',
  '[aria-disabled="true"]',
].join(', ');

const HIDDEN_POPUP_ANCESTOR_SELECTOR = [
  '.ant-select-dropdown-hidden',
  '.ant-dropdown-hidden',
  '.ant-picker-dropdown-hidden',
  '.ant-cascader-dropdown-hidden',
  '.ant-tree-select-dropdown-hidden',
  '.ant-slide-up-leave',
  '.ant-slide-down-leave',
  '.ant-zoom-leave',
  '.ant-zoom-big-leave',
].join(', ');

const FALLBACK_DELAY_MS = 30;
const SUPPRESS_WINDOW_MS = 500;
const MAX_POINTER_DRAG_DISTANCE_PX = 12;

type SyntheticMouseEvent = MouseEvent & { __gnSynthetic?: boolean };

interface PointerDownSnapshot {
  target: Element | null;
  pointerId: number | null;
  x: number;
  y: number;
}

interface ClickSuppression {
  target: Element;
  until: number;
}

const getPointerId = (event: PointerEvent): number | null => (
  typeof event.pointerId === 'number' ? event.pointerId : null
);

const resolveEventElement = (target: EventTarget | null | undefined): Element | null => {
  if (!target) return null;
  if (typeof (target as Element).closest === 'function') {
    return target as Element;
  }
  const node = target as Node;
  const parent = node.parentElement ?? (node.parentNode as Element | ShadowRoot | null);
  if (!parent) return null;
  if (typeof (parent as Element).closest === 'function') {
    return parent as Element;
  }
  const host = (parent as ShadowRoot).host;
  return host && typeof host.closest === 'function' ? host : null;
};

const resolveClickableTarget = (target: EventTarget | null | undefined): Element | null => (
  resolveEventElement(target)?.closest(CLICKABLE_SELECTOR) ?? null
);

const isDisabledElement = (element: Element): boolean => (
  element.matches(':disabled')
  || Boolean(element.closest(DISABLED_ANCESTOR_SELECTOR))
);

const isHiddenPopupTarget = (element: Element): boolean => Boolean(
  element.closest(HIDDEN_POPUP_ANCESTOR_SELECTOR),
);

const isKeyboardLikeClick = (event: MouseEvent): boolean => (
  event.detail === 0 && event.clientX === 0 && event.clientY === 0
);

const isMatchingPointer = (down: PointerDownSnapshot | null, event: PointerEvent): boolean => (
  Boolean(down && (down.pointerId === null || getPointerId(event) === down.pointerId))
);

const createPointerDownSnapshot = (event: PointerEvent): PointerDownSnapshot => ({
  target: resolveClickableTarget(event.target),
  pointerId: getPointerId(event),
  x: event.clientX,
  y: event.clientY,
});

const isPointerGestureMatch = (
  down: PointerDownSnapshot | null,
  target: Element,
  event: PointerEvent,
): boolean => {
  if (!down || down.target !== target || !isMatchingPointer(down, event)) return false;
  return Math.hypot(event.clientX - down.x, event.clientY - down.y) <= MAX_POINTER_DRAG_DISTANCE_PX;
};

const isWithinTarget = (container: Element, eventTarget: EventTarget | null): boolean => {
  const element = resolveEventElement(eventTarget);
  return Boolean(element && (container === element || container.contains(element)));
};

const shouldSuppressNativeClick = (
  event: MouseEvent,
  suppression: ClickSuppression | null,
): boolean => (
  Boolean(suppression)
  && !isKeyboardLikeClick(event)
  && performance.now() < suppression!.until
  && isWithinTarget(suppression!.target, event.target)
);

const dispatchSyntheticClick = (target: Element, clientX: number, clientY: number): void => {
  const eventView = target.ownerDocument?.defaultView ?? null;
  const MouseEventCtor = eventView?.MouseEvent ?? MouseEvent;
  const eventInit: MouseEventInit = {
    bubbles: true,
    cancelable: true,
    composed: true,
    button: 0,
    clientX,
    clientY,
  };
  let synthetic: SyntheticMouseEvent;
  try {
    synthetic = new MouseEventCtor('click', eventView ? { ...eventInit, view: eventView } : eventInit);
  } catch {
    synthetic = new MouseEventCtor('click', eventInit);
  }
  synthetic.__gnSynthetic = true;
  target.dispatchEvent(synthetic);
};

export const shouldFallbackClick = (input: {
  button: number;
  targetIsClickable: boolean;
  targetDisabled: boolean;
  targetInEditor: boolean;
}): boolean => (
  input.button === 0
  && input.targetIsClickable
  && !input.targetDisabled
  && !input.targetInEditor
);

const canFallbackTarget = (target: Element, button: number): boolean => (
  !isHiddenPopupTarget(target)
  && shouldFallbackClick({
    button,
    targetIsClickable: true,
    targetDisabled: isDisabledElement(target),
    targetInEditor: Boolean(target.closest('.monaco-editor')),
  })
);

export const installPointerClickFallback = (): (() => void) => {
  if (typeof document === 'undefined') return () => undefined;

  let sequence = 0;
  let clickSeenFor = 0;
  let suppression: ClickSuppression | null = null;
  let pointerDown: PointerDownSnapshot | null = null;
  let pendingTimer: number | null = null;

  const clearPendingTimer = () => {
    if (pendingTimer === null) return;
    window.clearTimeout(pendingTimer);
    pendingTimer = null;
  };

  const handlePointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    // A new primary pointer gesture means any subsequent click belongs to this gesture,
    // never a late native click left over from the previous fallback.
    suppression = null;
    pointerDown = createPointerDownSnapshot(event);
  };

  const handlePointerCancel = (event: PointerEvent) => {
    if (isMatchingPointer(pointerDown, event)) pointerDown = null;
  };

  const handlePointerUp = (event: PointerEvent) => {
    if (event.button !== 0) return;
    const down = pointerDown;
    if (down && !isMatchingPointer(down, event)) return;
    pointerDown = null;

    const target = resolveClickableTarget(event.target);
    if (!target || !isPointerGestureMatch(down, target, event) || !canFallbackTarget(target, event.button)) {
      return;
    }

    const id = ++sequence;
    const { clientX, clientY } = event;
    clearPendingTimer();
    pendingTimer = window.setTimeout(() => {
      pendingTimer = null;
      if (id !== sequence || clickSeenFor === id) return;
      if (!target.isConnected || isHiddenPopupTarget(target) || isDisabledElement(target)) return;
      suppression = { target, until: performance.now() + SUPPRESS_WINDOW_MS };
      dispatchSyntheticClick(target, clientX, clientY);
    }, FALLBACK_DELAY_MS);
  };

  const handleClick = (event: MouseEvent) => {
    if ((event as SyntheticMouseEvent).__gnSynthetic) return;
    if (shouldSuppressNativeClick(event, suppression)) {
      suppression = null;
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    clickSeenFor = sequence;
  };

  document.addEventListener('pointerdown', handlePointerDown, true);
  document.addEventListener('pointercancel', handlePointerCancel, true);
  document.addEventListener('pointerup', handlePointerUp, true);
  document.addEventListener('click', handleClick, true);
  return () => {
    sequence += 1;
    clearPendingTimer();
    suppression = null;
    pointerDown = null;
    document.removeEventListener('pointerdown', handlePointerDown, true);
    document.removeEventListener('pointercancel', handlePointerCancel, true);
    document.removeEventListener('pointerup', handlePointerUp, true);
    document.removeEventListener('click', handleClick, true);
  };
};
