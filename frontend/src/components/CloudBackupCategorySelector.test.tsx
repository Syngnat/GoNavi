import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

import CloudBackupCategorySelector, { CLOUD_BACKUP_CATEGORY_IDS } from './CloudBackupCategorySelector';

vi.mock('antd', () => {
  const Checkbox: any = ({ children, value }: any) => <label data-value={value}>{children}</label>;
  Checkbox.Group = ({ children }: any) => <div>{children}</div>;
  return {
    Button: ({ children, disabled, onClick }: any) => (
      <button type="button" disabled={disabled} onClick={onClick}>{children}</button>
    ),
    Checkbox,
    Space: ({ children }: any) => <div>{children}</div>,
    Tooltip: ({ children }: any) => children,
    Typography: {
      Text: ({ children }: any) => <span>{children}</span>,
    },
  };
});

describe('CloudBackupCategorySelector', () => {
  it('supports selecting every category and clearing the selection', async () => {
    const onChange = vi.fn();
    let renderer: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <CloudBackupCategorySelector
          categories={CLOUD_BACKUP_CATEGORY_IDS.map((id) => ({ id }))}
          selected={['connections']}
          title="Backup content"
          t={(key) => key}
          onChange={onChange}
        />,
      );
    });

    const buttons = renderer!.root.findAllByType('button');
    expect(buttons).toHaveLength(2);
    await act(async () => buttons[0].props.onClick());
    expect(onChange).toHaveBeenLastCalledWith([...CLOUD_BACKUP_CATEGORY_IDS]);

    await act(async () => buttons[1].props.onClick());
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it('renders Bento restore tiles with counts, strategy badges, and restart badges', async () => {
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <CloudBackupCategorySelector
          categories={[
            { id: 'connections', itemCount: 8, restartRequired: false },
            { id: 'ai_settings', itemCount: 1, restartRequired: true },
          ]}
          selected={['connections', 'ai_settings']}
          title="Choose what to restore"
          t={(key) => key}
          variant="bento"
          showCounts
          showRestoreBadges
          staggerEntrance
          onChange={vi.fn()}
        />,
      );
    });

    const output = JSON.stringify(renderer.toJSON());
    expect(output).toContain('8 connections');
    expect(output).toContain('1 files');
    expect(output).toContain('Merge by ID');
    expect(output).toContain('Replace local');
    expect(output).toContain('Restart required');
  });
});
