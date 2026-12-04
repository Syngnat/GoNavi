import React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedConnection } from '../../types';
import { DEFAULT_CONNECTION_PROFILE_ID } from '../../utils/connectionProfiles';
import { t } from '../../i18n';

const modalConfirmMock = vi.hoisted(() => vi.fn());

vi.mock('@ant-design/icons', async () => {
  const ReactModule = await import('react');
  const Icon = (props: Record<string, unknown>) => ReactModule.createElement('i', props);
  return {
    CheckOutlined: Icon,
    CopyOutlined: Icon,
    DeleteOutlined: Icon,
    EditOutlined: Icon,
    PlusOutlined: Icon,
  };
});

vi.mock('antd', async () => {
  const ReactModule = await import('react');
  const Modal: any = ({ open, children, title, footer }: any) =>
    open
      ? ReactModule.createElement('div', { 'data-modal': true }, ReactModule.createElement('div', null, title), children, footer)
      : null;
  Modal.confirm = modalConfirmMock;
  const Button = ({ children, icon, onClick, ...props }: any) =>
    ReactModule.createElement('button', { ...props, onClick }, icon, children);
  const Tag = ({ children }: any) => ReactModule.createElement('span', { 'data-tag': true }, children);
  const Spin = ({ children }: any) => ReactModule.createElement('div', null, children);
  const Typography = {
    Text: ({ children, className }: any) => ReactModule.createElement('span', { className }, children),
  };
  return { Button, Modal, Spin, Tag, Typography };
});

import ConnectionProfilesModal from './ConnectionProfilesModal';

const buildConn = (activeProfileId = ''): SavedConnection => ({
  id: 'conn-1',
  name: 'Conn A',
  createdAt: 1_700_000_000_000,
  activeProfileId,
  activeProfileName: activeProfileId === 'prof-1' ? 'A_user1' : '',
  config: {
    type: 'mysql',
    host: '10.0.0.10',
    port: 3306,
    user: 'root',
    password: '',
    database: 'main_db',
  },
  profiles: [
    {
      id: 'prof-1',
      name: 'A_user1',
      createdAt: 1_700_000_001_000,
      config: {
        type: 'mysql',
        host: '10.0.0.11',
        port: 3307,
        user: 'a_user1',
        password: '',
        database: 'sub_db',
      },
    },
  ],
});

const getCardByProfileId = (root: ReactTestInstance, profileId: string) =>
  root.find((node) => node.type === 'div' && node.props['data-profile-id'] === profileId);

const findCardButton = (card: ReactTestInstance, label: string) =>
  card.find((node) => node.type === 'button' && node.children.includes(label));

describe('ConnectionProfilesModal', () => {
  beforeEach(() => {
    modalConfirmMock.mockReset();
  });

  it('renders default and sub-profile cards with active/default markers and invokes callbacks', () => {
    const callbacks = {
      onClose: vi.fn(),
      onCreateProfile: vi.fn(),
      onEditDefault: vi.fn(),
      onEditProfile: vi.fn(),
      onDuplicateProfile: vi.fn(),
      onDeleteProfile: vi.fn(),
      onSwitchProfile: vi.fn(),
    };

    let renderer: ReactTestRenderer;
    act(() => {
      renderer = create(
        <ConnectionProfilesModal open connection={buildConn('')} {...callbacks} />,
      );
    });

    const root = renderer!.root;
    const defaultCard = getCardByProfileId(root, DEFAULT_CONNECTION_PROFILE_ID);
    const subCard = getCardByProfileId(root, 'prof-1');

    expect(defaultCard.props['data-active']).toBe('true');
    expect(subCard.props['data-active']).toBe('false');

    const createBtn = root.find(
      (node) => node.type === 'button' && node.children.includes(t('connection.profile.modal.create')),
    );
    const switchSubBtn = findCardButton(subCard, t('connection.profile.modal.action.switch'));
    const editDefaultBtn = findCardButton(defaultCard, t('connection.profile.modal.action.edit_default'));
    const editSubBtn = findCardButton(subCard, t('connection.profile.modal.action.edit'));
    const dupSubBtn = findCardButton(subCard, t('connection.profile.modal.action.duplicate'));

    act(() => {
      createBtn.props.onClick();
      switchSubBtn.props.onClick();
      editDefaultBtn.props.onClick();
      editSubBtn.props.onClick();
      dupSubBtn.props.onClick();
    });

    expect(callbacks.onCreateProfile).toHaveBeenCalledTimes(1);
    expect(callbacks.onSwitchProfile).toHaveBeenCalledWith('prof-1');
    expect(callbacks.onEditDefault).toHaveBeenCalledTimes(1);
    expect(callbacks.onEditProfile).toHaveBeenCalledWith('prof-1');
    expect(callbacks.onDuplicateProfile).toHaveBeenCalledWith('prof-1');

    act(() => {
      renderer!.unmount();
    });
  });

  it('shows active fallback notice in delete confirmation when deleting active sub-profile', () => {
    const onDeleteProfile = vi.fn();
    let renderer: ReactTestRenderer;
    act(() => {
      renderer = create(
        <ConnectionProfilesModal
          open
          connection={buildConn('prof-1')}
          onClose={vi.fn()}
          onCreateProfile={vi.fn()}
          onEditDefault={vi.fn()}
          onEditProfile={vi.fn()}
          onDuplicateProfile={vi.fn()}
          onDeleteProfile={onDeleteProfile}
          onSwitchProfile={vi.fn()}
        />,
      );
    });

    const subCard = getCardByProfileId(renderer!.root, 'prof-1');
    const delBtn = findCardButton(subCard, t('connection.profile.modal.action.delete'));

    act(() => {
      delBtn.props.onClick();
    });

    expect(modalConfirmMock).toHaveBeenCalledTimes(1);
    const confirmConfig = modalConfirmMock.mock.calls[0][0];
    expect(confirmConfig.content).toContain(t('connection.profile.modal.delete_active_notice'));
    confirmConfig.onOk();
    expect(onDeleteProfile).toHaveBeenCalledWith('prof-1');

    act(() => {
      renderer!.unmount();
    });
  });
});
