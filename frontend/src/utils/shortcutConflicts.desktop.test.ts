import { describe, expect, it } from 'vitest';
import {
  findReservedConflicts,
  findReservedConflictsForAction,
} from './shortcutConflicts';

describe('shortcutConflicts desktop vs web runtime', () => {
  it('excludes browser-only reserved shortcuts when running in desktop shell (includeBrowserReserved=false)', () => {
    expect(
      findReservedConflictsForAction('newQueryTab', 'Ctrl+Shift+N', 'mac', { includeBrowserReserved: false }),
    ).toEqual([]);
    expect(
      findReservedConflictsForAction('newQueryTab', 'Ctrl+Shift+N', 'windows', { includeBrowserReserved: false }),
    ).toEqual([]);
    expect(
      findReservedConflictsForAction('newConnection', 'Meta+N', 'mac', { includeBrowserReserved: false }),
    ).toEqual([]);

    // In-app Monaco / DataGrid reserved shortcuts still report conflicts in desktop mode.
    expect(
      findReservedConflicts('Meta+F', 'mac', { includeBrowserReserved: false }).some((c) => c.context === 'monaco'),
    ).toBe(true);
    expect(
      findReservedConflicts('Meta+C', 'mac', { includeBrowserReserved: false }).some((c) => c.context === 'datagrid'),
    ).toBe(true);
  });

  it('scopes browser reserved shortcuts by platform in web mode so macOS Ctrl+Shift+N does not false-positive', () => {
    expect(
      findReservedConflictsForAction('newQueryTab', 'Ctrl+Shift+N', 'mac', { includeBrowserReserved: true }),
    ).toEqual([]);
    expect(
      findReservedConflictsForAction('newQueryTab', 'Meta+Shift+N', 'mac', { includeBrowserReserved: true }),
    ).toHaveLength(1);
    expect(
      findReservedConflictsForAction('newQueryTab', 'Ctrl+Shift+N', 'windows', { includeBrowserReserved: true }),
    ).toHaveLength(1);
  });
});
