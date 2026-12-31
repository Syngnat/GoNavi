import type { PluginManifest } from '../../plugins/types';
import { publicPluginCommands } from '../../plugins/dataSource/reservedCommands';
import type { MarketInspectionRequest, MarketPlugin, MarketSource } from '../../pluginMarket/types';
import type { MarketFilterState } from '../../pluginMarket/catalogFilters';

export type PluginHubMode = 'market' | 'installed';

export interface MarketPluginSelection {
  id: string;
  source: MarketSource;
  // Snapshot from catalog list for instant zero-flicker hero rendering while detail loads.
  preview?: MarketPlugin;
}

export interface PluginHubReviewSession {
  request: MarketInspectionRequest;
  plugin: MarketPlugin;
  source: MarketSource;
  installedVersion?: string;
  installedPermissions?: readonly string[];
  returnTo: PluginHubMode;
}

export interface PluginCapabilityBadgeItem {
  key: string;
  kind: 'datasource' | 'ai' | 'skill' | 'exporter' | 'page' | 'command';
  title: string;
  subtitle?: string;
}

export function activeMarketFilterCount(filters: MarketFilterState): number {
  let count = 0;
  if (filters.sourceIds.length > 0) count += 1;
  if (filters.categories.length > 0) count += 1;
  if (filters.official !== '') count += 1;
  if (filters.platforms.length > 0) count += 1;
  if (filters.author.trim().length > 0) count += 1;
  return count;
}

export function formatPlatformSummary(platforms: readonly string[] | undefined): string {
  if (!platforms || platforms.length === 0) return '';
  const unique = Array.from(new Set(platforms.map((item) => item.trim()).filter(Boolean)));
  if (unique.length === 0) return '';
  if (unique.includes('any') || unique.includes('all')) return 'macOS · Windows · Linux';
  const labels = new Set<string>();
  for (const raw of unique) {
    const lower = raw.toLowerCase();
    if (lower.startsWith('darwin') || lower.includes('macos')) labels.add('macOS');
    else if (lower.startsWith('windows') || lower.startsWith('win')) labels.add('Windows');
    else if (lower.startsWith('linux')) labels.add('Linux');
    else labels.add(raw);
  }
  return Array.from(labels).join(' · ');
}

export function stripUrlScheme(raw: string | undefined): string {
  if (!raw) return '';
  return raw.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
}

export function extractManifestCapabilityItems(manifest: PluginManifest | undefined): PluginCapabilityBadgeItem[] {
  if (!manifest) return [];
  const items: PluginCapabilityBadgeItem[] = [];
  const contributes = manifest.contributes;
  for (const ds of contributes?.dataSources ?? []) {
    items.push({
      key: `ds:${ds.id}`,
      kind: 'datasource',
      title: ds.name || ds.id,
      subtitle: ds.dialect,
    });
  }
  for (const ai of contributes?.aiProviders ?? []) {
    items.push({
      key: `ai:${ai.id}`,
      kind: 'ai',
      title: ai.name || ai.id,
      subtitle: `${ai.models.length} models`,
    });
  }
  for (const skill of contributes?.skills ?? []) {
    items.push({
      key: `skill:${skill.id}`,
      kind: 'skill',
      title: skill.name || skill.id,
      subtitle: skill.entry,
    });
  }
  for (const exporter of contributes?.exporters ?? []) {
    items.push({
      key: `exp:${exporter.id}`,
      kind: 'exporter',
      title: exporter.name || exporter.id,
      subtitle: exporter.extension,
    });
  }
  for (const page of contributes?.pages ?? []) {
    items.push({
      key: `page:${page.id}`,
      kind: 'page',
      title: page.title || page.id,
      subtitle: page.html?.source ?? page.id,
    });
  }
  for (const panel of contributes?.panels ?? []) {
    items.push({
      key: `panel:${panel.id}`,
      kind: 'page',
      title: panel.title || panel.id,
      subtitle: panel.html?.source ?? panel.id,
    });
  }
  if (manifest.window) {
    items.push({
      key: `window:${manifest.window.entry}`,
      kind: 'page',
      title: manifest.window.title || manifest.name,
      subtitle: manifest.window.entry,
    });
  }
  // Hide internal provider/datasource/exporter handlers and account.* panel RPC plumbing
  // from the Overview capability card so users see high-signal user-facing features.
  const userCommands = publicPluginCommands(manifest).filter((cmd) => !cmd.id.startsWith('account.'));
  for (const cmd of userCommands.slice(0, 6)) {
    items.push({
      key: `cmd:${cmd.id}`,
      kind: 'command',
      title: cmd.title || cmd.id,
      subtitle: cmd.id,
    });
  }
  return items;
}
