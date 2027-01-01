import React, { useEffect, useState } from 'react';
import { Button, Empty, Spin } from 'antd';
import { useI18n } from '../../i18n/provider';
import { PluginPageHost } from '../../pluginPages/PluginPageHost';
import { pluginAPI } from '../../plugins/api';
import { PLUGIN_LIFECYCLE_EVENT } from '../../plugins/events';
import type { PluginStatus } from '../../plugins/types';
import { useStore } from '../../store';
import { buildPluginManagerWorkbenchTab } from '../../utils/pluginManagerTab';
import { resolveTranslatedMotionText } from './MotionLevelSettingsControl';

export type HostSettingsPluginSlot =
  | 'appearance.background'
  | 'ai.providers.extra'
  | 'editor.formatting'
  | 'security.audit'
  | 'diagnostics.tools';

export const HOST_SETTINGS_PLUGIN_SLOTS: readonly HostSettingsPluginSlot[] = [
  'appearance.background',
  'ai.providers.extra',
  'editor.formatting',
  'security.audit',
  'diagnostics.tools',
] as const;

interface SettingsSectionLike {
  id: string;
  slot: string;
  page: string;
  title?: string;
  description?: string;
  order?: number;
}

export interface ResolvedSettingsSlotMountTarget {
  key: string;
  pluginID: string;
  sectionID: string;
  pageID: string;
  title?: string;
  description?: string;
  order: number;
}

export const extractSettingsSlotTargets = (
  statuses: readonly PluginStatus[],
  slot: HostSettingsPluginSlot,
): ResolvedSettingsSlotMountTarget[] => {
  const matches: ResolvedSettingsSlotMountTarget[] = [];
  for (const status of statuses) {
    if (!status.desiredEnabled || status.state !== 'running' || status.manifestDegraded) {
      continue;
    }
    const contributes = status.manifest.contributes as
      | {
          pages?: ReadonlyArray<{ id: string }>;
          settingsSections?: ReadonlyArray<SettingsSectionLike>;
        }
      | undefined;
    const rawSections = contributes?.settingsSections;
    if (!Array.isArray(rawSections) || rawSections.length === 0) {
      continue;
    }
    const declaredPages = new Set((contributes?.pages ?? []).map((page) => page.id));
    for (const section of rawSections) {
      if (!section || typeof section !== 'object') continue;
      if (section.slot !== slot || typeof section.page !== 'string' || !section.page) continue;
      if (declaredPages.size > 0 && !declaredPages.has(section.page)) continue;
      matches.push({
        key: `${status.manifest.id}:${section.id}`,
        pluginID: status.manifest.id,
        sectionID: section.id,
        pageID: section.page,
        title: typeof section.title === 'string' && section.title.trim() ? section.title.trim() : undefined,
        description:
          typeof section.description === 'string' && section.description.trim()
            ? section.description.trim()
            : undefined,
        order: typeof section.order === 'number' && Number.isFinite(section.order) ? section.order : 0,
      });
    }
  }
  return matches.sort(
    (left, right) =>
      left.order - right.order ||
      left.pluginID.localeCompare(right.pluginID) ||
      left.sectionID.localeCompare(right.sectionID),
  );
};

export function useSettingsSlotPluginMounts(slot: HostSettingsPluginSlot): {
  targets: ResolvedSettingsSlotMountTarget[];
  loading: boolean;
} {
  const [targets, setTargets] = useState<ResolvedSettingsSlotMountTarget[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      try {
        const [statuses, runtime] = await Promise.all([pluginAPI.list(), pluginAPI.runtimeInfo()]);
        if (!alive) return;
        if (runtime.safeMode || !runtime.managementAllowed) {
          setTargets([]);
          return;
        }
        setTargets(extractSettingsSlotTargets(statuses, slot));
      } catch {
        if (alive) setTargets([]);
      } finally {
        if (alive) setLoading(false);
      }
    };
    void refresh();
    if (typeof window === 'undefined') {
      return () => {
        alive = false;
      };
    }
    const handleLifecycle = () => {
      void refresh();
    };
    window.addEventListener(PLUGIN_LIFECYCLE_EVENT, handleLifecycle);
    return () => {
      alive = false;
      window.removeEventListener(PLUGIN_LIFECYCLE_EVENT, handleLifecycle);
    };
  }, [slot]);

  return { targets, loading };
}

export interface SettingsSlotPluginMountProps {
  slot: HostSettingsPluginSlot;
  maxMounts?: number;
  showEmptyState?: boolean;
  showSectionHeader?: boolean;
  emptyFallback?: React.ReactNode;
}

export function SettingsSlotPluginMount({
  slot,
  maxMounts,
  showEmptyState = slot === 'appearance.background',
  showSectionHeader = slot !== 'appearance.background',
  emptyFallback = null,
}: SettingsSlotPluginMountProps) {
  const { t } = useI18n();
  const { targets, loading } = useSettingsSlotPluginMounts(slot);
  const visibleTargets =
    typeof maxMounts === 'number' && maxMounts > 0 ? targets.slice(0, maxMounts) : targets;

  if (loading) {
    return showEmptyState ? (
      <div aria-busy="true" style={{ padding: 12 }}>
        <Spin size="small" />
      </div>
    ) : null;
  }

  if (visibleTargets.length === 0) {
    if (!showEmptyState) {
      return <>{emptyFallback}</>;
    }
    const missingDescription =
      slot === 'appearance.background'
        ? t('app.theme.background.plugin.missing')
        : resolveTranslatedMotionText(
            t('app.settings.plugin_slot.missing', {
              defaultValue: 'No running plugin currently provides this settings extension.',
            }),
            'app.settings.plugin_slot.missing',
            'No running plugin currently provides this settings extension.',
          );
    const installButtonLabel =
      slot === 'appearance.background'
        ? t('app.theme.background.plugin.install')
        : resolveTranslatedMotionText(
            t('app.settings.plugin_slot.open_manager', {
              defaultValue: 'Open Plugin Manager',
            }),
            'app.settings.plugin_slot.open_manager',
            'Open Plugin Manager',
          );
    return (
      <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={missingDescription}>
        <Button
          onClick={() => {
            useStore.getState().addTab(buildPluginManagerWorkbenchTab());
          }}
        >
          {installButtonLabel}
        </Button>
      </Empty>
    );
  }

  return (
    <div
      data-plugin-settings-slot-group={slot}
      style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}
    >
      {visibleTargets.map((item) => (
        <div
          key={item.key}
          data-plugin-settings-slot={slot}
          data-plugin-id={item.pluginID}
          data-plugin-section-id={item.sectionID}
          style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}
        >
          {showSectionHeader && (item.title || item.description) ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              {item.title ? <div className="gonavi-settings-label">{item.title}</div> : null}
              {item.description ? (
                <div className="gonavi-settings-label-hint">{item.description}</div>
              ) : null}
            </div>
          ) : null}
          <PluginPageHost pluginID={item.pluginID} pageID={item.pageID} autoHeight />
        </div>
      ))}
    </div>
  );
}

export default SettingsSlotPluginMount;
