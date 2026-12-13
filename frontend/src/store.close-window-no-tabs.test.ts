import { describe, expect, it } from 'vitest';
import { DEFAULT_APPEARANCE } from './store/storeConstants';
import { sanitizeAppearance } from './store/storeSettingsSanitizers';

describe('closeWindowWhenNoTabs appearance preference', () => {
  it('defaults to false and persists boolean true cleanly', () => {
    expect(DEFAULT_APPEARANCE.closeWindowWhenNoTabs).toBe(false);
    expect(sanitizeAppearance({}, 99).closeWindowWhenNoTabs).toBe(false);
    expect(sanitizeAppearance({ closeWindowWhenNoTabs: true }, 99).closeWindowWhenNoTabs).toBe(true);
    expect(sanitizeAppearance({ closeWindowWhenNoTabs: 'yes' as unknown as boolean }, 99).closeWindowWhenNoTabs).toBe(false);
  });
});
