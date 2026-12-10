// @vitest-environment jsdom
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/provider';

vi.mock('./common/ResizableDraggableModal', () => ({
  default: ({ open, children }: any) => (open ? <div data-mock-modal="true">{children}</div> : null),
}));

vi.mock('./ConnectionSelectionPanel', () => ({
  default: () => <div data-mock-selection-panel="true" />,
}));

vi.mock('../store', () => ({
  useStore: (selector: (state: any) => unknown) => selector({
    connections: [{ id: 'c1', name: 'Prod', config: { type: 'mysql' } }],
    connectionTags: [],
  }),
}));

vi.mock('antd', () => ({
  Button: ({ children, onClick, disabled }: any) => (
    <button type="button" onClick={onClick} disabled={disabled}>{children}</button>
  ),
  Checkbox: ({ checked, disabled, onChange, children }: any) => (
    <label>
      <input
        type="checkbox"
        checked={Boolean(checked)}
        disabled={disabled}
        onChange={onChange}
      />
      <span>{children}</span>
    </label>
  ),
  Input: {
    Password: ({ value, onChange }: any) => <input data-mock-pw="true" value={value} onChange={onChange} />,
  },
  Typography: {
    Text: ({ children }: any) => <span>{children}</span>,
  },
}));

import ConnectionPackagePasswordModal from './ConnectionPackagePasswordModal';

describe('ConnectionPackagePasswordModal export format selection', () => {
  it('switches between encrypted package and excel workbook and hides file password for excel', () => {
    const onExportFormatChange = vi.fn();

    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(
        <I18nProvider preference="zh-CN" onPreferenceChange={() => {}}>
          <ConnectionPackagePasswordModal
            open
            title="导出连接"
            mode="export"
            exportFormat="package"
            includeSecrets
            useFilePassword
            password=""
            connectionOptions={[{ value: 'c1', label: 'Prod' }]}
            selectedConnectionIds={['c1']}
            onExportFormatChange={onExportFormatChange}
            onPasswordChange={vi.fn()}
            onConfirm={vi.fn()}
            onCancel={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    expect(renderer.root.findAllByProps({ 'data-mock-pw': 'true' })).toHaveLength(1);

    const excelBtn = renderer.root.findByProps({ 'data-export-format': 'excel' });
    act(() => {
      excelBtn.props.onClick();
    });
    expect(onExportFormatChange).toHaveBeenCalledWith('excel');

    act(() => {
      renderer.update(
        <I18nProvider preference="zh-CN" onPreferenceChange={() => {}}>
          <ConnectionPackagePasswordModal
            open
            title="导出连接"
            mode="export"
            exportFormat="excel"
            includeSecrets
            useFilePassword={false}
            password=""
            connectionOptions={[{ value: 'c1', label: 'Prod' }]}
            selectedConnectionIds={['c1']}
            onExportFormatChange={onExportFormatChange}
            onPasswordChange={vi.fn()}
            onConfirm={vi.fn()}
            onCancel={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    expect(renderer.root.findAllByProps({ 'data-mock-pw': 'true' })).toHaveLength(0);
    expect(JSON.stringify(renderer.toJSON())).toContain('.xlsx');
  });
});
