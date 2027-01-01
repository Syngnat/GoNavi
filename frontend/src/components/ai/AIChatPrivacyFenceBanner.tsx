import React, { useEffect, useRef, useState } from 'react';

import type { I18nParams } from '../../i18n/types';
import { useStore } from '../../store';
import type { OverlayWorkbenchTheme } from '../../utils/overlayWorkbenchTheme';
import {
  getPhase5Revision,
  resolveAIConnectionFence,
  subscribePhase5Change,
  type AIEffectiveConnectionFence,
} from './aiPhase5Client';

interface AIChatPrivacyFenceBannerProps {
  connectionId?: string | null;
  darkMode: boolean;
  overlayTheme: OverlayWorkbenchTheme;
  copy: (key: string, params?: I18nParams) => string;
}

export const AIChatPrivacyFenceBanner: React.FC<AIChatPrivacyFenceBannerProps> = ({
  connectionId,
  darkMode,
  overlayTheme,
  copy,
}) => {
  const phase5Revision = React.useSyncExternalStore(
    subscribePhase5Change,
    getPhase5Revision,
    getPhase5Revision,
  );
  const environmentType = useStore((state) => {
    if (!connectionId || !Array.isArray(state?.connections)) return '';
    return state.connections.find((item) => item.id === connectionId)?.environmentType || '';
  });
  const [fence, setFence] = useState<AIEffectiveConnectionFence | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const id = String(connectionId || '').trim();
    if (!id) {
      setFence(null);
      return undefined;
    }
    let cancelled = false;
    void resolveAIConnectionFence(id, environmentType)
      .then((resolved) => {
        if (!cancelled && mountedRef.current) setFence(resolved);
      })
      .catch(() => {
        if (!cancelled && mountedRef.current) setFence(null);
      });
    return () => {
      cancelled = true;
    };
  }, [connectionId, environmentType, phase5Revision]);

  if (
    !fence ||
    (!fence.mode && !fence.forceReadOnly && !fence.forceValueMasking && !fence.blockExternalMcp)
  ) {
    return null;
  }

  let messageText = '';
  let isBlocked = false;
  if (fence.mode === 'disabled') {
    messageText = copy('ai_chat.privacy_fence.banner.disabled');
    isBlocked = true;
  } else if (fence.mode === 'local_only') {
    messageText = copy('ai_chat.privacy_fence.banner.local_only');
  } else if (fence.mode === 'schema_only') {
    messageText = copy('ai_chat.privacy_fence.banner.schema_only');
  } else if (fence.productionAutoApplied) {
    messageText = copy('ai_chat.privacy_fence.banner.prod_auto');
  } else if (fence.forceValueMasking) {
    messageText = copy('ai_chat.privacy_fence.banner.value_masking');
  } else if (fence.blockExternalMcp) {
    messageText = copy('ai_chat.privacy_fence.banner.block_external_mcp');
  }

  if (!messageText) {
    return null;
  }

  return (
    <div
      role="status"
      data-testid="ai-privacy-fence-banner"
      style={{
        display: 'flex',
        alignItems: 'center',
        padding: '6px 10px',
        borderRadius: 6,
        fontSize: 12,
        lineHeight: '16px',
        color: isBlocked ? (darkMode ? '#fca5a5' : '#b91c1c') : overlayTheme.mutedText,
        background: isBlocked
          ? darkMode
            ? 'rgba(220, 38, 38, 0.14)'
            : 'rgba(220, 38, 38, 0.08)'
          : darkMode
            ? 'rgba(255, 255, 255, 0.04)'
            : 'rgba(15, 23, 42, 0.04)',
      }}
    >
      <span>{messageText}</span>
    </div>
  );
};

export default AIChatPrivacyFenceBanner;
