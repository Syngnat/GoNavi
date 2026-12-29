import React, { useCallback, useLayoutEffect, useSyncExternalStore } from 'react';

type SettingsCenterWorkbenchRenderer = (() => React.ReactNode) | null;

interface RendererSnapshot {
  renderer: SettingsCenterWorkbenchRenderer;
  version: number;
}

let snapshot: RendererSnapshot = { renderer: null, version: 0 };
let rendererOwner: symbol | null = null;
let workbenchActive = true;
let rendererDirtyWhileInactive = false;
const listeners = new Set<() => void>();
const activeListeners = new Set<() => void>();

const emit = () => {
  listeners.forEach((listener) => listener());
};

const emitActive = () => {
  activeListeners.forEach((listener) => listener());
};

export const setSettingsCenterWorkbenchRenderer = (
  next: SettingsCenterWorkbenchRenderer,
  owner: symbol | null = null,
): void => {
  snapshot = {
    renderer: next,
    version: snapshot.version + 1,
  };
  rendererOwner = next ? owner : null;
  rendererDirtyWhileInactive = false;
  emit();
};

export const setSettingsCenterWorkbenchActive = (active: boolean): void => {
  const changed = workbenchActive !== active;
  workbenchActive = active;
  if (active && rendererDirtyWhileInactive && snapshot.renderer) {
    rendererDirtyWhileInactive = false;
    // Increment snapshot version instead of wrapping renderer in nested closures.
    snapshot = {
      renderer: snapshot.renderer,
      version: snapshot.version + 1,
    };
    emit();
  }
  if (changed) {
    emitActive();
  }
};

const subscribe = (onStoreChange: () => void): (() => void) => {
  listeners.add(onStoreChange);
  return () => {
    listeners.delete(onStoreChange);
  };
};

const subscribeActive = (onStoreChange: () => void): (() => void) => {
  activeListeners.add(onStoreChange);
  return () => {
    activeListeners.delete(onStoreChange);
  };
};

const getSnapshot = (): RendererSnapshot => snapshot;
const getActiveSnapshot = (): boolean => workbenchActive;

export const useSettingsCenterWorkbenchRenderer = (): SettingsCenterWorkbenchRenderer => (
  useSyncExternalStore(subscribe, getSnapshot, getSnapshot).renderer
);

export const useSettingsCenterWorkbenchActive = (): boolean => (
  useSyncExternalStore(subscribeActive, getActiveSnapshot, getActiveSnapshot)
);

interface SettingsCenterWorkbenchRegistrarProps {
  children: React.ReactNode;
}

// App mounts this while the settings-center tab exists; host reads via the bridge.
export const SettingsCenterWorkbenchRegistrar: React.FC<SettingsCenterWorkbenchRegistrarProps> = ({
  children,
}) => {
  const childrenRef = React.useRef(children);
  childrenRef.current = children;
  const ownerRef = React.useRef<symbol | null>(null);
  if (ownerRef.current === null) {
    ownerRef.current = Symbol('SettingsCenterWorkbenchRegistrar');
  }
  const mountedRef = React.useRef(false);
  const renderChildren = useCallback(() => childrenRef.current, []);

  // Consolidate initial registration and active updates into a single emit path;
  // defer updates while inactive until the workbench tab becomes active again.
  useLayoutEffect(() => {
    const owner = ownerRef.current!;
    if (!mountedRef.current) {
      mountedRef.current = true;
      setSettingsCenterWorkbenchRenderer(renderChildren, owner);
      return;
    }
    if (!workbenchActive) {
      rendererDirtyWhileInactive = true;
      return;
    }
    setSettingsCenterWorkbenchRenderer(renderChildren, owner);
  });

  useLayoutEffect(() => {
    const owner = ownerRef.current!;
    return () => {
      mountedRef.current = false;
      // Only clear the global bridge slot if this registrar still owns it.
      if (rendererOwner === owner) {
        setSettingsCenterWorkbenchRenderer(null);
      }
    };
  }, []);

  return null;
};
