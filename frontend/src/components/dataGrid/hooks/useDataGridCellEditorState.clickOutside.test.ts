// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { isDataGridOverlayPopupTarget } from './useDataGridCellEditorState';

describe('isDataGridOverlayPopupTarget', () => {
  it('recognizes Ant Design body-portaled select, dropdown, picker, and popover controls', () => {
    const selectors = [
      'ant-select-dropdown',
      'ant-dropdown',
      'ant-cascader-dropdown',
      'ant-tree-select-dropdown',
      'ant-popover',
      'ant-picker-dropdown',
    ];

    for (const cls of selectors) {
      const portal = document.createElement('div');
      portal.className = cls;
      const item = document.createElement('div');
      portal.appendChild(item);
      document.body.appendChild(portal);

      expect(isDataGridOverlayPopupTarget(item)).toBe(true);
      expect(isDataGridOverlayPopupTarget(portal)).toBe(true);
      portal.remove();
    }
  });

  it('recognizes text nodes inside overlay popups including temporal pickers', () => {
    for (const cls of ['ant-select-dropdown', 'ant-picker-dropdown', 'ant-picker-panel']) {
      const portal = document.createElement('div');
      portal.className = cls;
      const text = document.createTextNode('200 rows / page');
      portal.appendChild(text);
      document.body.appendChild(portal);

      expect(isDataGridOverlayPopupTarget(text)).toBe(true);
      portal.remove();
    }
  });

  it('returns false for ordinary elements outside popups and non-element targets', () => {
    const outside = document.createElement('button');
    document.body.appendChild(outside);

    expect(isDataGridOverlayPopupTarget(outside)).toBe(false);
    expect(isDataGridOverlayPopupTarget(null)).toBe(false);
    expect(isDataGridOverlayPopupTarget(undefined)).toBe(false);
    outside.remove();
  });
});
