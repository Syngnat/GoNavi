import React, { useCallback, useEffect, useRef, useState } from 'react';

const LOG_PANEL_TOOLBAR_HEIGHT = 32;
const LOG_PANEL_SINGLE_ROW_HEIGHT = 39;
const LOG_PANEL_MIN_VISIBLE_ROWS = 1;
const LOG_PANEL_MIN_HEIGHT = LOG_PANEL_TOOLBAR_HEIGHT + (LOG_PANEL_SINGLE_ROW_HEIGHT * LOG_PANEL_MIN_VISIBLE_ROWS);
const LOG_PANEL_MAX_HEIGHT = 800;

type LogResizeListeners = {
  blur: () => void;
  move: (event: MouseEvent) => void;
  up: (event: MouseEvent) => void;
};

export const useAppLogPanelResize = () => {
  const [logPanelHeight, setLogPanelHeight] = useState(Math.max(200, LOG_PANEL_MIN_HEIGHT));
  const [isLogPanelOpen, setIsLogPanelOpen] = useState(false);
  const logResizeRef = useRef<{ startY: number; startHeight: number } | null>(null);
  const logGhostRef = useRef<HTMLDivElement>(null);
  const logResizeListenersRef = useRef<LogResizeListeners | null>(null);
  const logResizeRafRef = useRef<number | null>(null);
  const logResizeBodyStyleRef = useRef<{ cursor: string; userSelect: string } | null>(null);
  const latestMouseYRef = useRef(0);

  const handleToggleLogPanel = useCallback(() => {
    setIsLogPanelOpen((prev) => !prev);
  }, []);

  const handleCloseLogPanel = useCallback(() => {
    setIsLogPanelOpen(false);
  }, []);

  const applyGhostPosition = useCallback((clientY: number) => {
    if (!logGhostRef.current) return;
    logGhostRef.current.style.transform = `translate3d(0, ${clientY}px, 0)`;
  }, []);

  const detachLogResizeListeners = useCallback(() => {
    if (logResizeRafRef.current !== null && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(logResizeRafRef.current);
    }
    logResizeRafRef.current = null;
    const listeners = logResizeListenersRef.current;
    if (listeners) {
      logResizeListenersRef.current = null;
      if (typeof document !== 'undefined') {
        document.removeEventListener('mousemove', listeners.move);
        document.removeEventListener('mouseup', listeners.up);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('blur', listeners.blur);
      }
    }
    const previousStyles = logResizeBodyStyleRef.current;
    logResizeBodyStyleRef.current = null;
    if (previousStyles && typeof document !== 'undefined' && document.body?.style) {
      document.body.style.cursor = previousStyles.cursor;
      document.body.style.userSelect = previousStyles.userSelect;
    }
  }, []);

  const finishLogResize = useCallback((clientY?: number, commit = true) => {
    const dragState = logResizeRef.current;
    logResizeRef.current = null;

    if (logGhostRef.current) {
      logGhostRef.current.style.display = 'none';
    }
    detachLogResizeListeners();

    if (commit && dragState) {
      const finalMouseY = Number.isFinite(clientY) ? clientY as number : latestMouseYRef.current;
      const delta = dragState.startY - finalMouseY;
      const newHeight = Math.max(
        LOG_PANEL_MIN_HEIGHT,
        Math.min(LOG_PANEL_MAX_HEIGHT, dragState.startHeight + delta),
      );
      setLogPanelHeight(newHeight);
    }
  }, [detachLogResizeListeners]);

  const handleLogResizeStart = useCallback((e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();

    finishLogResize(undefined, false);
    logResizeRef.current = { startY: e.clientY, startHeight: logPanelHeight };
    latestMouseYRef.current = e.clientY;

    if (logGhostRef.current) {
      applyGhostPosition(e.clientY);
      logGhostRef.current.style.display = 'block';
    }
    if (typeof document !== 'undefined' && document.body?.style) {
      logResizeBodyStyleRef.current = {
        cursor: document.body.style.cursor,
        userSelect: document.body.style.userSelect,
      };
      document.body.style.cursor = 'row-resize';
      document.body.style.userSelect = 'none';
    }

    const canRaf = typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function';

    const handleMove = (event: MouseEvent) => {
      if (!logResizeRef.current) return;
      latestMouseYRef.current = event.clientY;
      if (event.buttons === 0) {
        finishLogResize(event.clientY);
        return;
      }
      if (!canRaf) {
        applyGhostPosition(event.clientY);
        return;
      }
      if (logResizeRafRef.current !== null) return;
      logResizeRafRef.current = window.requestAnimationFrame(() => {
        logResizeRafRef.current = null;
        if (!logResizeRef.current) return;
        applyGhostPosition(latestMouseYRef.current);
      });
    };
    const handleUp = (event: MouseEvent) => finishLogResize(event.clientY);
    const handleBlur = () => finishLogResize();

    logResizeListenersRef.current = {
      blur: handleBlur,
      move: handleMove,
      up: handleUp,
    };
    document.addEventListener('mousemove', handleMove);
    document.addEventListener('mouseup', handleUp);
    window.addEventListener('blur', handleBlur);
  }, [applyGhostPosition, finishLogResize, logPanelHeight]);

  useEffect(() => () => {
    finishLogResize(undefined, false);
  }, [finishLogResize]);

  return {
    handleCloseLogPanel,
    handleLogResizeStart,
    handleToggleLogPanel,
    isLogPanelOpen,
    logGhostRef,
    logPanelHeight,
  };
};
