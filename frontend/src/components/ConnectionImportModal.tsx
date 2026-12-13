import React, { useState } from 'react';
import { Alert, Button, Input, Select } from 'antd';
import {
  DatabaseOutlined,
  FileExcelOutlined,
  FileTextOutlined,
  FolderOpenOutlined,
  InboxOutlined,
  InfoCircleOutlined,
  KeyOutlined,
  SafetyCertificateOutlined,
} from '@ant-design/icons';
import Modal from './common/ResizableDraggableModal';
import { useI18n } from '../i18n/provider';
import type { ConnectionImportSource } from '../utils/connectionExport';
import type {
  ConnectionImportGroupOption,
  ConnectionImportNotice,
} from './settings/connectionImportPlacement';
import './ConnectionImportModal.css';

export interface ConnectionImportModalProps {
  open: boolean;
  source: ConnectionImportSource;
  targetGroupId: string;
  groupOptions: ConnectionImportGroupOption[];
  loading: boolean;
  error: string;
  notice: ConnectionImportNotice | null;
  requiresPassword: boolean;
  password: string;
  onSourceChange: (source: ConnectionImportSource) => void;
  onTargetGroupChange: (groupId: string) => void;
  onPickFile: (source: ConnectionImportSource) => void;
  onDropFile: (file: File) => void;
  onPasswordChange: (password: string) => void;
  onConfirmPassword: () => void;
  onClearPendingPassword: () => void;
  onCancel: () => void;
}

type ImportSourceCardDef = {
  id: Exclude<ConnectionImportSource, 'all'>;
  titleKey: string;
  descKey: string;
  guideKey: string;
  badge: string;
  icon: React.ReactNode;
};

const IMPORT_SOURCE_CARDS: ImportSourceCardDef[] = [
  {
    id: 'gonavi',
    titleKey: 'app.connection_package.import.source.gonavi.title',
    descKey: 'app.connection_package.import.source.gonavi.desc',
    guideKey: 'app.connection_package.import.source.gonavi.guide',
    badge: '.gonavi-conn',
    icon: <SafetyCertificateOutlined />,
  },
  {
    id: 'navicat',
    titleKey: 'app.connection_package.import.source.navicat.title',
    descKey: 'app.connection_package.import.source.navicat.desc',
    guideKey: 'app.connection_package.import.source.navicat.guide',
    badge: '.ncx',
    icon: <DatabaseOutlined />,
  },
  {
    id: 'dbeaver',
    titleKey: 'app.connection_package.import.source.dbeaver.title',
    descKey: 'app.connection_package.import.source.dbeaver.desc',
    guideKey: 'app.connection_package.import.source.dbeaver.guide',
    badge: '.json',
    icon: <FileTextOutlined />,
  },
  {
    id: 'datagrip',
    titleKey: 'app.connection_package.import.source.datagrip.title',
    descKey: 'app.connection_package.import.source.datagrip.desc',
    guideKey: 'app.connection_package.import.source.datagrip.guide',
    badge: '.xml',
    icon: <FileTextOutlined />,
  },
  {
    id: 'workbench',
    titleKey: 'app.connection_package.import.source.workbench.title',
    descKey: 'app.connection_package.import.source.workbench.desc',
    guideKey: 'app.connection_package.import.source.workbench.guide',
    badge: '.xml',
    icon: <DatabaseOutlined />,
  },
  {
    id: 'excel',
    titleKey: 'app.connection_package.import.source.excel.title',
    descKey: 'app.connection_package.import.source.excel.desc',
    guideKey: 'app.connection_package.import.source.excel.guide',
    badge: '.xlsx',
    icon: <FileExcelOutlined />,
  },
];

export default function ConnectionImportModal({
  open,
  source,
  targetGroupId,
  groupOptions,
  loading,
  error,
  notice,
  requiresPassword,
  password,
  onSourceChange,
  onTargetGroupChange,
  onPickFile,
  onDropFile,
  onPasswordChange,
  onConfirmPassword,
  onClearPendingPassword,
  onCancel,
}: ConnectionImportModalProps) {
  const { t } = useI18n();
  const [dragActive, setDragActive] = useState(false);

  const activeSource: Exclude<ConnectionImportSource, 'all'> = source === 'all' ? 'gonavi' : source;
  const activeCard = IMPORT_SOURCE_CARDS.find((card) => card.id === activeSource) ?? IMPORT_SOURCE_CARDS[0];

  const handleDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (!dragActive) {
      setDragActive(true);
    }
  };

  const handleDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setDragActive(false);
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setDragActive(false);
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      onDropFile(file);
    }
  };

  const selectOptions = [
    {
      value: '',
      label: t('app.connection_package.import.root_level'),
    },
    ...groupOptions.map((option) => ({
      value: option.value,
      label: option.label,
    })),
  ];

  return (
    <Modal
      open={open}
      title={t('app.connection_package.import.modal_title')}
      onCancel={onCancel}
      maskClosable={false}
      width={680}
      footer={requiresPassword ? [
        <Button key="reselect" onClick={onClearPendingPassword} disabled={loading}>
          {t('app.connection_package.import.choose_another_file')}
        </Button>,
        <Button key="cancel" onClick={onCancel} disabled={loading}>
          {t('common.cancel')}
        </Button>,
        <Button key="confirm" type="primary" loading={loading} onClick={onConfirmPassword}>
          {t('app.connection_package.action.start_import')}
        </Button>,
      ] : [
        <Button key="close" onClick={onCancel} disabled={loading}>
          {t('common.close')}
        </Button>,
        <Button
          key="choose"
          type="primary"
          icon={<FolderOpenOutlined />}
          loading={loading}
          onClick={() => onPickFile(source)}
        >
          {t('app.connection_package.import.choose_file')}
        </Button>,
      ]}
    >
      <div className="gn-conn-import-modal" data-conn-import-modal="true">
        <div className="gn-conn-import-section">
          <div className="gn-conn-import-section__label">
            {t('app.connection_package.import.source_label')}
          </div>
          <div className="gn-conn-import-sources" role="radiogroup" aria-label={t('app.connection_package.import.source_label')}>
            {IMPORT_SOURCE_CARDS.map((card) => {
              const selected = activeSource === card.id;
              return (
                <button
                  key={card.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  data-import-source={card.id}
                  className={`gn-conn-import-source-card${selected ? ' is-selected' : ''}`}
                  onClick={() => onSourceChange(card.id)}
                >
                  <div className="gn-conn-import-source-card__top">
                    <span className="gn-conn-import-source-card__icon" aria-hidden="true">
                      {card.icon}
                    </span>
                    <span className="gn-conn-import-source-card__badge">{card.badge}</span>
                  </div>
                  <div className="gn-conn-import-source-card__title">{t(card.titleKey)}</div>
                  <div className="gn-conn-import-source-card__desc">{t(card.descKey)}</div>
                </button>
              );
            })}
          </div>
          <div className="gn-conn-import-guide" data-import-source-guide={activeCard.id}>
            <InfoCircleOutlined aria-hidden="true" />
            <span>{t(activeCard.guideKey)}</span>
          </div>
        </div>

        <div className="gn-conn-import-row">
          <div className="gn-conn-import-row__label">
            <span>{t('app.connection_package.import.target_group')}</span>
            <span className="gn-conn-import-row__hint">{t('app.connection_package.import.target_group_help')}</span>
          </div>
          <Select
            className="gn-conn-import-row__select"
            value={targetGroupId}
            options={selectOptions}
            onChange={(value) => onTargetGroupChange(String(value ?? ''))}
            disabled={loading}
          />
        </div>

        {requiresPassword ? (
          <div className="gn-conn-import-password-box" data-conn-import-password-box="true">
            <div className="gn-conn-import-password-box__header">
              <KeyOutlined aria-hidden="true" />
              <strong>{t('app.connection_package.import.protected_ready')}</strong>
            </div>
            <p className="gn-conn-import-password-box__desc">
              {t('app.connection_package.import.protected_help')}
            </p>
            <Input.Password
              autoFocus
              value={password}
              placeholder={t('app.connection_package.dialog.restore_password_placeholder')}
              onChange={(event) => onPasswordChange(event.target.value)}
              onPressEnter={onConfirmPassword}
              disabled={loading}
            />
          </div>
        ) : (
          <div
            role="button"
            tabIndex={0}
            data-conn-import-dropzone="true"
            className={`gn-conn-import-dropzone${dragActive ? ' is-dragging' : ''}${loading ? ' is-loading' : ''}`}
            onClick={() => {
              if (!loading) {
                onPickFile(source);
              }
            }}
            onKeyDown={(event) => {
              if (!loading && (event.key === 'Enter' || event.key === ' ')) {
                event.preventDefault();
                onPickFile(source);
              }
            }}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
          >
            <InboxOutlined className="gn-conn-import-dropzone__icon" aria-hidden="true" />
            <div className="gn-conn-import-dropzone__title">
              {t('app.connection_package.import.drop_title')}
            </div>
            <div className="gn-conn-import-dropzone__hint">
              {t('app.connection_package.import.drop_hint')}
            </div>
          </div>
        )}

        {error ? (
          <Alert type="error" showIcon message={error} />
        ) : null}

        {!error && notice ? (
          <Alert type={notice.type} showIcon message={notice.message} />
        ) : null}
      </div>
    </Modal>
  );
}
