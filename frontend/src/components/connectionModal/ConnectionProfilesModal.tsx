import React from "react";
import { Button, Modal, Spin, Tag, Typography } from "antd";
import {
  CheckOutlined,
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
} from "@ant-design/icons";
import type { SavedConnection } from "../../types";
import { t } from "../../i18n";
import { APP_FOREGROUND_MODAL_Z_INDEX } from "../../utils/overlayZIndex";
import { getConnectionEnvironmentMeta } from "../../utils/connectionEnvironment";
import {
  DEFAULT_CONNECTION_PROFILE_ID,
  buildConnectionProfileSummary,
  normalizeConnectionProfileId,
} from "../../utils/connectionProfiles";
import "./ConnectionProfilesModal.css";

export interface ConnectionProfilesModalProps {
  open: boolean;
  connection: SavedConnection | null;
  loading?: boolean;
  busyProfileId?: string | null;
  shellStyle?: React.CSSProperties;
  modalZIndex?: number;
  onClose: () => void;
  onCreateProfile: () => void;
  onEditDefault: () => void;
  onEditProfile: (profileId: string) => void;
  onDuplicateProfile: (sourceProfileId: string) => void;
  onDeleteProfile: (profileId: string) => void;
  onSwitchProfile: (profileId: string) => void;
}

const ConnectionProfilesModal: React.FC<ConnectionProfilesModalProps> = ({
  open,
  connection,
  loading = false,
  busyProfileId = null,
  shellStyle,
  modalZIndex = APP_FOREGROUND_MODAL_Z_INDEX,
  onClose,
  onCreateProfile,
  onEditDefault,
  onEditProfile,
  onDuplicateProfile,
  onDeleteProfile,
  onSwitchProfile,
}) => {
  const connectionName =
    String(connection?.name || "").trim() ||
    String(connection?.config?.host || "").trim() ||
    t("connection.profile.default_name");
  const activeProfileId = normalizeConnectionProfileId(
    connection?.activeProfileId,
  );
  const profiles = Array.isArray(connection?.profiles) ? connection.profiles : [];
  const defaultSummary = connection
    ? buildConnectionProfileSummary(connection.config)
    : "";
  const isBusy = Boolean(busyProfileId);

  const handleConfirmDelete = (profileId: string, profileName: string) => {
    const isActive = activeProfileId === profileId;
    const baseContent = t("connection.profile.modal.delete_confirm_content", {
      name: profileName,
    });
    const content = isActive
      ? `${baseContent}\n${t("connection.profile.modal.delete_active_notice")}`
      : baseContent;

    Modal.confirm({
      title: t("connection.profile.modal.delete_confirm_title"),
      content,
      okType: "danger",
      okText: t("connection.profile.modal.action.delete"),
      cancelText: t("common.action.cancel"),
      zIndex: modalZIndex + 20,
      onOk: () => onDeleteProfile(profileId),
    });
  };

  return (
    <Modal
      open={open}
      onCancel={onClose}
      zIndex={modalZIndex}
      width={680}
      title={t("connection.profile.modal.title", { name: connectionName })}
      footer={[
        <Button key="close" onClick={onClose}>
          {t("common.action.close")}
        </Button>,
      ]}
      styles={
        shellStyle
          ? {
              content: shellStyle,
              header: { background: "transparent" },
              footer: { background: "transparent" },
            }
          : undefined
      }
    >
      <Spin spinning={loading}>
        <div className="gn-conn-profiles-body">
          <div className="gn-conn-profiles-header">
            <Typography.Text className="gn-conn-profiles-subtitle">
              {t("connection.profile.modal.subtitle")}
            </Typography.Text>
            <Button
              type="primary"
              size="small"
              icon={<PlusOutlined />}
              disabled={!connection || isBusy}
              onClick={onCreateProfile}
            >
              {t("connection.profile.modal.create")}
            </Button>
          </div>

          {connection ? (
            <div className="gn-conn-profiles-list">
              <div
                className="gn-conn-profile-card"
                data-profile-id={DEFAULT_CONNECTION_PROFILE_ID}
                data-active={activeProfileId === "" ? "true" : "false"}
              >
                <div className="gn-conn-profile-info">
                  <div className="gn-conn-profile-title-row">
                    <span className="gn-conn-profile-name">
                      {t("connection.profile.default_name")}
                    </span>
                    <Tag>{t("connection.profile.modal.default_tag")}</Tag>
                    {activeProfileId === "" && (
                      <Tag color="blue">
                        {t("connection.profile.modal.active_tag")}
                      </Tag>
                    )}
                    {connection.environmentType && (
                      <Tag color={getConnectionEnvironmentMeta(connection.environmentType).color}>
                        {t(getConnectionEnvironmentMeta(connection.environmentType).labelKey)}
                      </Tag>
                    )}
                  </div>
                  {defaultSummary ? (
                    <div className="gn-conn-profile-summary">
                      {defaultSummary}
                    </div>
                  ) : null}
                </div>
                <div className="gn-conn-profile-actions">
                  {activeProfileId !== "" && (
                    <Button
                      size="small"
                      type="primary"
                      icon={<CheckOutlined />}
                      loading={busyProfileId === DEFAULT_CONNECTION_PROFILE_ID}
                      disabled={isBusy}
                      onClick={() =>
                        onSwitchProfile(DEFAULT_CONNECTION_PROFILE_ID)
                      }
                    >
                      {t("connection.profile.modal.action.switch")}
                    </Button>
                  )}
                  <Button
                    size="small"
                    icon={<EditOutlined />}
                    disabled={isBusy}
                    onClick={onEditDefault}
                  >
                    {t("connection.profile.modal.action.edit_default")}
                  </Button>
                  <Button
                    size="small"
                    icon={<CopyOutlined />}
                    loading={busyProfileId === `dup:${DEFAULT_CONNECTION_PROFILE_ID}`}
                    disabled={isBusy}
                    onClick={() =>
                      onDuplicateProfile(DEFAULT_CONNECTION_PROFILE_ID)
                    }
                  >
                    {t("connection.profile.modal.action.duplicate")}
                  </Button>
                </div>
              </div>

              {profiles.map((profile) => {
                const isActive = activeProfileId === profile.id;
                const summary = buildConnectionProfileSummary(profile.config);
                return (
                  <div
                    key={profile.id}
                    className="gn-conn-profile-card"
                    data-profile-id={profile.id}
                    data-active={isActive ? "true" : "false"}
                  >
                    <div className="gn-conn-profile-info">
                      <div className="gn-conn-profile-title-row">
                        <span className="gn-conn-profile-name">
                          {profile.name}
                        </span>
                        {isActive && (
                          <Tag color="blue">
                            {t("connection.profile.modal.active_tag")}
                          </Tag>
                        )}
                        {profile.environmentType && (
                          <Tag color={getConnectionEnvironmentMeta(profile.environmentType).color}>
                            {t(getConnectionEnvironmentMeta(profile.environmentType).labelKey)}
                          </Tag>
                        )}
                      </div>
                      {summary ? (
                        <div className="gn-conn-profile-summary">{summary}</div>
                      ) : null}
                    </div>
                    <div className="gn-conn-profile-actions">
                      {!isActive && (
                        <Button
                          size="small"
                          type="primary"
                          icon={<CheckOutlined />}
                          loading={busyProfileId === profile.id}
                          disabled={isBusy}
                          onClick={() => onSwitchProfile(profile.id)}
                        >
                          {t("connection.profile.modal.action.switch")}
                        </Button>
                      )}
                      <Button
                        size="small"
                        icon={<EditOutlined />}
                        disabled={isBusy}
                        onClick={() => onEditProfile(profile.id)}
                      >
                        {t("connection.profile.modal.action.edit")}
                      </Button>
                      <Button
                        size="small"
                        icon={<CopyOutlined />}
                        loading={busyProfileId === `dup:${profile.id}`}
                        disabled={isBusy}
                        onClick={() => onDuplicateProfile(profile.id)}
                      >
                        {t("connection.profile.modal.action.duplicate")}
                      </Button>
                      <Button
                        size="small"
                        danger
                        icon={<DeleteOutlined />}
                        loading={busyProfileId === `del:${profile.id}`}
                        disabled={isBusy}
                        onClick={() =>
                          handleConfirmDelete(profile.id, profile.name)
                        }
                      >
                        {t("connection.profile.modal.action.delete")}
                      </Button>
                    </div>
                  </div>
                );
              })}

              {profiles.length === 0 && (
                <div className="gn-conn-profiles-empty">
                  {t("connection.profile.modal.empty_hint")}
                </div>
              )}
            </div>
          ) : null}
        </div>
      </Spin>
    </Modal>
  );
};

export default ConnectionProfilesModal;
