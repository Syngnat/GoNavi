// @vitest-environment jsdom
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/provider';

vi.mock('./common/ResizableDraggableModal', () => ({
  default: ({ open, title, children, footer }: any) => (
    open ? (
      <div data-mock-modal="true" data-modal-title={title}>
        <div data-mock-modal-body="true">{children}</div>
        <div data-mock-modal-footer="true">{footer}</div>
      </div>
    ) : null
  ),
}));

vi.mock('antd', () => ({
  Alert: ({ type, message }: any) => <div data-mock-alert={type}>{message}</div>,
  Button: ({ children, onClick, ...rest }: any) => (
    <button type="button" onClick={onClick} {...rest}>{children}</button>
  ),
  Input: {
    Password: ({ value, onChange, onPressEnter, placeholder }: any) => (
      <input
        data-mock-password-input="true"
        value={value}
        placeholder={placeholder}
        onChange={onChange}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onPressEnter?.();
        }}
      />
    ),
  },
  Select: ({ value, options = [], onChange }: any) => (
    <select data-mock-group-select="true" value={value} onChange={(e) => onChange?.(e.target.value)}>
      {options.map((opt: any) => (
        <option key={opt.value} value={opt.value}>{opt.label}</option>
      ))}
    </select>
  ),
}));

import ConnectionImportModal from './ConnectionImportModal';

describe('ConnectionImportModal', () => {
  const baseProps = {
    open: true,
    source: 'dbeaver' as const,
    targetGroupId: '',
    groupOptions: [
      { value: 'tag-prod', label: 'Production' },
    ],
    loading: false,
    error: '',
    notice: null,
    requiresPassword: false,
    password: '',
    onSourceChange: vi.fn(),
    onTargetGroupChange: vi.fn(),
    onPickFile: vi.fn(),
    onDropFile: vi.fn(),
    onPasswordChange: vi.fn(),
    onConfirmPassword: vi.fn(),
    onClearPendingPassword: vi.fn(),
    onCancel: vi.fn(),
  };

  it('renders all 6 source cards, updates source selection, picks files, and accepts drag-and-drop', () => {
    const onSourceChange = vi.fn();
    const onPickFile = vi.fn();
    const onDropFile = vi.fn();
    const onTargetGroupChange = vi.fn();

    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(
        <I18nProvider preference="zh-CN" onPreferenceChange={() => {}}>
          <ConnectionImportModal
            {...baseProps}
            onSourceChange={onSourceChange}
            onPickFile={onPickFile}
            onDropFile={onDropFile}
            onTargetGroupChange={onTargetGroupChange}
          />
        </I18nProvider>,
      );
    });

    const cards = renderer.root.findAll((node) => typeof node.props?.['data-import-source'] === 'string');
    expect(cards.map((c) => c.props['data-import-source'])).toEqual([
      'gonavi',
      'navicat',
      'dbeaver',
      'datagrip',
      'workbench',
      'excel',
    ]);

    const datagripCard = renderer.root.findByProps({ 'data-import-source': 'datagrip' });
    act(() => {
      datagripCard.props.onClick();
    });
    expect(onSourceChange).toHaveBeenCalledWith('datagrip');

    const groupSelect = renderer.root.findByProps({ 'data-mock-group-select': 'true' });
    act(() => {
      groupSelect.props.onChange({ target: { value: 'tag-prod' } });
    });
    expect(onTargetGroupChange).toHaveBeenCalledWith('tag-prod');

    const dropzone = renderer.root.findByProps({ 'data-conn-import-dropzone': 'true' });
    act(() => {
      dropzone.props.onClick();
    });
    expect(onPickFile).toHaveBeenCalledWith('dbeaver');

    const fakeFile = new File(['{}'], 'data-sources.json', { type: 'application/json' });
    act(() => {
      dropzone.props.onDrop({
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        dataTransfer: { files: [fakeFile] },
      });
    });
    expect(onDropFile).toHaveBeenCalledWith(fakeFile);
  });

  it('switches to inline password input when an encrypted GoNavi package requires a password', () => {
    const onPasswordChange = vi.fn();
    const onConfirmPassword = vi.fn();

    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(
        <I18nProvider preference="zh-CN" onPreferenceChange={() => {}}>
          <ConnectionImportModal
            {...baseProps}
            requiresPassword
            password="secret"
            error="密码错误"
            onPasswordChange={onPasswordChange}
            onConfirmPassword={onConfirmPassword}
          />
        </I18nProvider>,
      );
    });

    expect(renderer.root.findAllByProps({ 'data-conn-import-password-box': 'true' })).toHaveLength(1);
    expect(renderer.root.findAllByProps({ 'data-conn-import-dropzone': 'true' })).toHaveLength(0);
    expect(renderer.root.findByProps({ 'data-mock-alert': 'error' }).props.children).toBe('密码错误');

    const pwInput = renderer.root.findByProps({ 'data-mock-password-input': 'true' });
    act(() => {
      pwInput.props.onChange({ target: { value: 'new-pass' } });
    });
    expect(onPasswordChange).toHaveBeenCalledWith('new-pass');
  });
});
