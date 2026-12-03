import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TOOLBAR_CUSTOMIZATION,
  QUERY_TOOLBAR_ITEMS,
  QUERY_TOOLBAR_LOCKED_IDS,
  TOP_TOOLBAR_ITEMS,
  TOP_TOOLBAR_PLUGIN_ID_PREFIX,
  hasCustomToolbarOrder,
  hasToolbarCustomizationChanges,
  isCustomizableTopToolbarPluginId,
  isToolbarItemVisible,
  reorderToolbarItems,
  resolveOrderedToolbarIds,
  resolveTopToolbarItemCssOrder,
  resolveVisibleToolbarIds,
  sanitizeQueryToolbarCustomization,
  sanitizeTopToolbarCustomization,
  toggleToolbarItemVisibility,
} from './toolbarButtonConfig';

describe('toolbarButtonConfig', () => {
  it('defines expected top and query toolbar catalogs', () => {
    expect(TOP_TOOLBAR_ITEMS.map((item) => item.id)).toEqual([
      'create-connection',
      'connection-groups',
      'new-query',
      'tables',
      'views',
      'routines',
      'events',
      'saved-queries',
      'backup',
      'more',
      'connection-tools',
      'data-workflow',
      'sql-tools',
      'table-ddl',
      'session-workbench',
      'user-management',
      'ai',
    ]);
    expect(QUERY_TOOLBAR_ITEMS.map((item) => item.id)).toEqual([
      'run',
      'execution-log',
      'save',
      'ai',
      'analysis',
      'more',
      'find',
      'word-wrap',
      'format',
      'format-settings',
      'fullscreen',
    ]);
    expect(QUERY_TOOLBAR_LOCKED_IDS).toEqual(['run']);
    expect(TOP_TOOLBAR_PLUGIN_ID_PREFIX).toBe('plugin-window-');
  });

  it('validates customizable top toolbar plugin IDs', () => {
    expect(isCustomizableTopToolbarPluginId('plugin-window-ssh')).toBe(true);
    expect(isCustomizableTopToolbarPluginId('plugin-window-com.gonavi.nginx')).toBe(true);
    expect(isCustomizableTopToolbarPluginId('plugin-window-failure')).toBe(false);
    expect(isCustomizableTopToolbarPluginId('plugin-window-retry')).toBe(false);
    expect(isCustomizableTopToolbarPluginId('plugin-window-')).toBe(false);
    expect(isCustomizableTopToolbarPluginId('plugin-window-bad id')).toBe(false);
    expect(isCustomizableTopToolbarPluginId('ai')).toBe(false);
  });

  it('sanitizes top toolbar customization with deduping, trimming, and plugin ID support', () => {
    expect(sanitizeTopToolbarCustomization(null)).toEqual(DEFAULT_TOOLBAR_CUSTOMIZATION);
    expect(sanitizeTopToolbarCustomization('bad')).toEqual(DEFAULT_TOOLBAR_CUSTOMIZATION);
    expect(sanitizeTopToolbarCustomization([])).toEqual(DEFAULT_TOOLBAR_CUSTOMIZATION);

    expect(
      sanitizeTopToolbarCustomization({
        hidden: [
          ' ai ',
          'ai',
          'unknown-btn',
          '',
          123,
          'plugin-window-ssh',
          'plugin-window-failure',
          'plugin-window-retry',
        ],
        order: [
          'plugin-window-ssh',
          'new-query',
          'new-query',
          'invalid-item',
          'plugin-window-failure',
          'tables',
        ],
      }),
    ).toEqual({
      hidden: ['ai', 'plugin-window-ssh'],
      order: ['plugin-window-ssh', 'new-query', 'tables'],
    });
  });

  it('sanitizes query toolbar customization and enforces locked run button', () => {
    expect(sanitizeQueryToolbarCustomization(undefined)).toEqual(DEFAULT_TOOLBAR_CUSTOMIZATION);

    expect(
      sanitizeQueryToolbarCustomization({
        hidden: ['run', 'save', 'save', 'unknown', 'plugin-window-ssh', 'fullscreen'],
        order: ['save', 'ai', 'run', 'save', 'unknown', 'format'],
      }),
    ).toEqual({
      hidden: ['save', 'fullscreen'],
      order: ['run', 'save', 'ai', 'format'],
    });

    // When run is not present in order, keep the provided order sanitized without injecting run.
    expect(
      sanitizeQueryToolbarCustomization({
        hidden: ['run'],
        order: ['format', 'save'],
      }),
    ).toEqual({
      hidden: [],
      order: ['format', 'save'],
    });
  });

  it('resolves ordered and visible IDs, keeping locked items first and appending new/future IDs', () => {
    const available = ['run', 'execution-log', 'save', 'ai', 'future-btn'];
    const customization = {
      hidden: ['run', 'save'],
      order: ['ai', 'run', 'stale-btn', 'execution-log'],
    };

    expect(resolveOrderedToolbarIds(available, customization, QUERY_TOOLBAR_LOCKED_IDS)).toEqual([
      'run',
      'ai',
      'execution-log',
      'save',
      'future-btn',
    ]);

    expect(resolveVisibleToolbarIds(available, customization, QUERY_TOOLBAR_LOCKED_IDS)).toEqual([
      'run',
      'ai',
      'execution-log',
      'future-btn',
    ]);

    expect(isToolbarItemVisible('run', customization, QUERY_TOOLBAR_LOCKED_IDS)).toBe(true);
    expect(isToolbarItemVisible('save', customization, QUERY_TOOLBAR_LOCKED_IDS)).toBe(false);
    expect(isToolbarItemVisible('ai', customization, QUERY_TOOLBAR_LOCKED_IDS)).toBe(true);
  });

  it('resolves CSS flex order values with safe offset and fallback', () => {
    const resolved = ['new-query', 'tables', 'ai'];
    expect(resolveTopToolbarItemCssOrder('new-query', resolved)).toBe(100);
    expect(resolveTopToolbarItemCssOrder('tables', resolved)).toBe(101);
    expect(resolveTopToolbarItemCssOrder('ai', resolved)).toBe(102);
    expect(resolveTopToolbarItemCssOrder('missing', resolved)).toBe(999);
  });

  it('detects custom order and customization changes', () => {
    expect(hasCustomToolbarOrder(DEFAULT_TOOLBAR_CUSTOMIZATION)).toBe(false);
    expect(hasToolbarCustomizationChanges(DEFAULT_TOOLBAR_CUSTOMIZATION)).toBe(false);

    expect(hasCustomToolbarOrder({ hidden: ['ai'], order: [] })).toBe(false);
    expect(hasToolbarCustomizationChanges({ hidden: ['ai'], order: [] })).toBe(true);

    expect(hasCustomToolbarOrder({ hidden: [], order: ['ai'] })).toBe(true);
    expect(hasToolbarCustomizationChanges({ hidden: [], order: ['ai'] })).toBe(true);
  });

  it('toggles visibility while refusing to hide locked items', () => {
    const hiddenSave = toggleToolbarItemVisibility(
      DEFAULT_TOOLBAR_CUSTOMIZATION,
      'save',
      false,
      QUERY_TOOLBAR_LOCKED_IDS,
    );
    expect(hiddenSave).toEqual({ hidden: ['save'], order: [] });

    // Refuses to hide locked run
    const lockedAttempt = toggleToolbarItemVisibility(
      hiddenSave,
      'run',
      false,
      QUERY_TOOLBAR_LOCKED_IDS,
    );
    expect(lockedAttempt).toBe(hiddenSave);

    // Deduplicates hiding already-hidden item
    expect(
      toggleToolbarItemVisibility(hiddenSave, 'save', false, QUERY_TOOLBAR_LOCKED_IDS),
    ).toBe(hiddenSave);

    // Restores hidden item
    expect(
      toggleToolbarItemVisibility(hiddenSave, 'save', true, QUERY_TOOLBAR_LOCKED_IDS),
    ).toEqual({ hidden: [], order: [] });
  });

  it('reorders items while keeping locked items pinned at front and preserving unseen IDs', () => {
    const base = { hidden: ['more'], order: [] };
    const queryIds = ['run', 'execution-log', 'save', 'ai'];

    // Move ai before execution-log
    const movedUp = reorderToolbarItems(base, queryIds, 'ai', 'execution-log', QUERY_TOOLBAR_LOCKED_IDS);
    expect(movedUp).toEqual({
      hidden: ['more'],
      order: ['run', 'ai', 'execution-log', 'save'],
    });

    // Moving onto locked item puts activeId right after locked prefix
    const ontoLocked = reorderToolbarItems(base, queryIds, 'save', 'run', QUERY_TOOLBAR_LOCKED_IDS);
    expect(ontoLocked).toEqual({
      hidden: ['more'],
      order: ['run', 'save', 'execution-log', 'ai'],
    });

    // Cannot move locked item itself
    const lockedDrag = reorderToolbarItems(base, queryIds, 'run', 'ai', QUERY_TOOLBAR_LOCKED_IDS);
    expect(lockedDrag).toBe(base);

    // Preserves IDs in saved order that are not currently visible in currentIds (e.g., unloaded plugin)
    const withUnseen = {
      hidden: [],
      order: ['ai', 'plugin-window-offline', 'new-query'],
    };
    const reordered = reorderToolbarItems(withUnseen, ['new-query', 'ai'], 'new-query', 'ai');
    expect(reordered).toEqual({
      hidden: [],
      order: ['new-query', 'ai', 'plugin-window-offline'],
    });
  });
});
