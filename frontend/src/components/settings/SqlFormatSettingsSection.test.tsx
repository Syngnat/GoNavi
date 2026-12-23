/** @vitest-environment jsdom */

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../i18n/provider';
import { useStore } from '../../store';
import { DEFAULT_SQL_FORMAT_OPTIONS } from '../../utils/sqlFormatter/types';
import SqlFormatSettingsSection from './SqlFormatSettingsSection';

describe('SqlFormatSettingsSection', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    useStore.getState().setSqlFormatOptions({ ...DEFAULT_SQL_FORMAT_OPTIONS });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    useStore.getState().setSqlFormatOptions({ ...DEFAULT_SQL_FORMAT_OPTIONS });
    delete (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  });

  it('renders datagrip style by default and updates style and keyword case independently', async () => {
    await act(async () => {
      root.render(
        <I18nProvider preference="zh-CN" systemLanguages={['zh-CN']} onPreferenceChange={vi.fn()}>
          <SqlFormatSettingsSection
            renderThemeSettingsRow={({ label, hint, control }) => (
              <div>
                <div>{label}</div>
                {hint ? <div>{hint}</div> : null}
                <div>{control}</div>
              </div>
            )}
          />
        </I18nProvider>,
      );
    });

    expect(useStore.getState().sqlFormatOptions).toEqual({
      keywordCase: 'upper',
      style: 'datagrip',
    });
    expect(container.textContent).toContain('DataGrip 风格');
    expect(container.textContent).toContain('标准风格');

    const findSegmentedOption = (labelText: string): HTMLElement => {
      const items = Array.from(container.querySelectorAll('.ant-segmented-item')) as HTMLElement[];
      const match = items.find((el) => el.textContent?.trim() === labelText);
      if (!match) {
        throw new Error(`Segmented option not found: ${labelText}`);
      }
      return match;
    };

    const standardOption = findSegmentedOption('标准风格');
    await act(async () => {
      (standardOption.querySelector('input') as HTMLInputElement | null)?.click();
    });
    expect(useStore.getState().sqlFormatOptions).toEqual({
      keywordCase: 'upper',
      style: 'standard',
    });

    const lowerOption = findSegmentedOption('关键字小写');
    await act(async () => {
      (lowerOption.querySelector('input') as HTMLInputElement | null)?.click();
    });
    expect(useStore.getState().sqlFormatOptions).toEqual({
      keywordCase: 'lower',
      style: 'standard',
    });
  });
});
