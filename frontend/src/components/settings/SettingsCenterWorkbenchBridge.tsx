import React, { useLayoutEffect, useSyncExternalStore } from 'react';

type SettingsCenterWorkbenchRenderer = (() => React.ReactNode) | null;

let renderer: SettingsCenterWorkbenchRenderer = null;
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
  renderer = next;
  rendererOwner = next ? owner : null;
  rendererDirtyWhileInactive = false;
  emit();
};

export const setSettingsCenterWorkbenchActive = (active: boolean): void => {
  const changed = workbenchActive !== active;
  workbenchActive = active;
  if (active && rendererDirtyWhileInactive && renderer) {
    rendererDirtyWhileInactive = false;
    const latest = renderer;
    renderer = () => latest();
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

const getSnapshot = (): SettingsCenterWorkbenchRenderer => renderer;
const getActiveSnapshot = (): boolean => workbenchActive;

export const useSettingsCenterWorkbenchRenderer = (): SettingsCenterWorkbenchRenderer => (
  useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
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
  const ownerRef = React.useRef<symbol>(Symbol('SettingsCenterWorkbenchRegistrar'));

  useLayoutEffect(() => {
    const owner = ownerRef.current;
    setSettingsCenterWorkbenchRenderer(() => childrenRef.current, owner);
    return () => {
      // Only clear the global bridge slot if this registrar still owns it.
      if (rendererOwner === owner) {
        setSettingsCenterWorkbenchRenderer(null);
      }
    };
  }, []);

  // Avoid forcing hidden Settings Center re-renders on unrelated App.tsx updates;
  // mark dirty so reactivating the tab flushes the latest children immediately.
  useLayoutEffect(() => {
    if (!workbenchActive) {
      rendererDirtyWhileInactive = true;
      return;
    }
    setSettingsCenterWorkbenchRenderer(() => childrenRef.current, ownerRef.current);
  });

  return null;
};
