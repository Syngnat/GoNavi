import React, { useCallback, useEffect, useState } from "react";
import { Modal, message } from "antd";
import type { SavedConnection } from "../../types";
import { useStore } from "../../store";
import { t } from "../../i18n";
import { normalizeConnectionSecretErrorMessage } from "../../utils/connectionModalPresentation";
import {
  DEFAULT_CONNECTION_PROFILE_ID,
  OPEN_CONNECTION_PROFILES_EVENT,
  normalizeConnectionProfileId,
  notifyConnectionProfileSwitched,
} from "../../utils/connectionProfiles";
import type { ConnectionModalProfileMode } from "./connectionProfileTypes";

// 连接配置弹窗与配置方案管理弹窗仅在打开时按需加载，避免冷启动解析 20+ 数据源表单模块。
const LazyConnectionModal = React.lazy(() => import("../ConnectionModal"));
const LazyConnectionProfilesModal = React.lazy(() => import("./ConnectionProfilesModal"));

export interface ConnectionProfileManagerHostProps {
  connections: SavedConnection[];
  shellStyle?: React.CSSProperties;
  modalZIndex: number;
}

interface ProfileEditorState {
  open: boolean;
  initialValues: SavedConnection | null;
  profileMode: ConnectionModalProfileMode | null;
}

const CLOSED_EDITOR_STATE: ProfileEditorState = {
  open: false,
  initialValues: null,
  profileMode: null,
};

export const ConnectionProfileManagerHost: React.FC<
  ConnectionProfileManagerHostProps
> = ({ connections, shellStyle, modalZIndex }) => {
  const [open, setOpen] = useState(false);
  const [connectionId, setConnectionId] = useState("");
  const [editableConnection, setEditableConnection] =
    useState<SavedConnection | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyProfileId, setBusyProfileId] = useState<string | null>(null);
  const [editorState, setEditorState] =
    useState<ProfileEditorState>(CLOSED_EDITOR_STATE);

  const reloadEditable = useCallback(
    async (targetConnId: string): Promise<SavedConnection | null> => {
      const backendApp = (window as any).go?.app?.App;
      if (typeof backendApp?.GetEditableSavedConnection === "function") {
        const fresh = await backendApp.GetEditableSavedConnection(targetConnId);
        if (fresh) {
          setEditableConnection(fresh);
          return fresh;
        }
      }
      const fallback = connections.find((item) => item.id === targetConnId) || null;
      setEditableConnection(fallback);
      return fallback;
    },
    [connections],
  );

  useEffect(() => {
    const handleOpenEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ connectionId?: string }>).detail;
      const targetConnId = String(detail?.connectionId || "").trim();
      if (!targetConnId) {
        return;
      }
      const fallback = connections.find((item) => item.id === targetConnId) || null;
      setConnectionId(targetConnId);
      setEditableConnection(fallback);
      setOpen(true);
      setLoading(true);
      void reloadEditable(targetConnId)
        .catch((error: unknown) => {
          message.error(
            t("connection.profile.message.action_failed", {
              detail: normalizeConnectionSecretErrorMessage(
                (error as any)?.message || error,
                t("connection.modal.error.unknown"),
              ),
            }),
          );
        })
        .finally(() => {
          setLoading(false);
        });
    };

    window.addEventListener(OPEN_CONNECTION_PROFILES_EVENT, handleOpenEvent);
    return () => {
      window.removeEventListener(
        OPEN_CONNECTION_PROFILES_EVENT,
        handleOpenEvent,
      );
    };
  }, [connections, reloadEditable]);

  const handleCloseManager = () => {
    setOpen(false);
    setBusyProfileId(null);
  };

  const handleCreateProfile = () => {
    if (!editableConnection) return;
    setEditorState({
      open: true,
      initialValues: {
        ...editableConnection,
        name: "",
        activeProfileId: "",
        activeProfileName: "",
      },
      profileMode: {
        connectionId: editableConnection.id,
        connectionName: editableConnection.name,
        cloneSecretsFromProfileId: DEFAULT_CONNECTION_PROFILE_ID,
      },
    });
  };

  const handleEditDefault = () => {
    if (!editableConnection) return;
    setEditorState({
      open: true,
      initialValues: editableConnection,
      profileMode: null,
    });
  };

  const handleEditProfile = async (profileId: string) => {
    if (!editableConnection) return;
    const backendApp = (window as any).go?.app?.App;
    setBusyProfileId(profileId);
    try {
      const editableProfileView: SavedConnection | undefined =
        await backendApp?.GetEditableConnectionProfile?.(
          editableConnection.id,
          profileId,
        );
      if (!editableProfileView) {
        throw new Error(t("connection.modal.save.backendUnavailable"));
      }
      const matched = editableConnection.profiles?.find(
        (p) => p.id === profileId,
      );
      setEditorState({
        open: true,
        initialValues: editableProfileView,
        profileMode: {
          connectionId: editableConnection.id,
          connectionName: editableConnection.name,
          profileId,
          profileName: editableProfileView.name,
          createdAt: matched?.createdAt,
        },
      });
    } catch (error: unknown) {
      message.error(
        t("connection.profile.message.action_failed", {
          detail: normalizeConnectionSecretErrorMessage(
            (error as any)?.message || error,
            t("connection.modal.error.unknown"),
          ),
        }),
      );
    } finally {
      setBusyProfileId(null);
    }
  };

  const handleDuplicateProfile = async (sourceProfileId: string) => {
    if (!editableConnection) return;
    const backendApp = (window as any).go?.app?.App;
    setBusyProfileId(`dup:${sourceProfileId}`);
    try {
      const saved: SavedConnection | undefined =
        await backendApp?.DuplicateConnectionProfile?.(
          editableConnection.id,
          sourceProfileId,
        );
      if (!saved) {
        throw new Error(t("connection.modal.save.backendUnavailable"));
      }
      useStore.getState().updateConnection(saved);
      await reloadEditable(editableConnection.id);
      message.success(t("connection.profile.message.duplicated"));
    } catch (error: unknown) {
      message.error(
        t("connection.profile.message.action_failed", {
          detail: normalizeConnectionSecretErrorMessage(
            (error as any)?.message || error,
            t("connection.modal.error.unknown"),
          ),
        }),
      );
    } finally {
      setBusyProfileId(null);
    }
  };

  const handleDeleteProfile = async (profileId: string) => {
    if (!editableConnection) return;
    const backendApp = (window as any).go?.app?.App;
    const wasActive =
      normalizeConnectionProfileId(editableConnection.activeProfileId) ===
      normalizeConnectionProfileId(profileId);
    setBusyProfileId(`del:${profileId}`);
    try {
      const saved: SavedConnection | undefined =
        await backendApp?.DeleteConnectionProfile?.(
          editableConnection.id,
          profileId,
        );
      if (!saved) {
        throw new Error(t("connection.modal.save.backendUnavailable"));
      }
      useStore.getState().updateConnection(saved);
      await reloadEditable(editableConnection.id);
      if (wasActive) {
        notifyConnectionProfileSwitched(saved);
      }
      message.success(t("connection.profile.message.deleted"));
    } catch (error: unknown) {
      message.error(
        t("connection.profile.message.action_failed", {
          detail: normalizeConnectionSecretErrorMessage(
            (error as any)?.message || error,
            t("connection.modal.error.unknown"),
          ),
        }),
      );
    } finally {
      setBusyProfileId(null);
    }
  };

  const executeSwitch = async (
    targetConnId: string,
    profileId: string,
    rollbackPendingTransactions: boolean,
  ): Promise<void> => {
    const backendApp = (window as any).go?.app?.App;
    const result = await backendApp?.SwitchConnectionProfile?.(
      targetConnId,
      profileId,
      rollbackPendingTransactions,
    );
    if (!result) {
      throw new Error(t("connection.modal.save.backendUnavailable"));
    }
    if (result.requiresTxConfirmation) {
      return new Promise((resolve, reject) => {
        Modal.confirm({
          title: t("connection.profile.switch.tx_confirm_title"),
          content: t("connection.profile.switch.tx_confirm_content", {
            count: Number(result.pendingTxCount || 1),
          }),
          okText: t("connection.profile.switch.tx_confirm_ok"),
          cancelText: t("common.action.cancel"),
          okType: "danger",
          zIndex: modalZIndex + 60,
          onOk: async () => {
            try {
              await executeSwitch(targetConnId, profileId, true);
              resolve();
            } catch (err) {
              reject(err);
            }
          },
          onCancel: () => resolve(),
        });
      });
    }
    if (result.connection) {
      useStore.getState().updateConnection(result.connection);
      await reloadEditable(targetConnId);
      notifyConnectionProfileSwitched(result.connection);
      const nextActiveName = String(
        result.connection.activeProfileName || "",
      ).trim();
      message.success(
        nextActiveName
          ? t("connection.profile.message.switched", { name: nextActiveName })
          : t("connection.profile.message.switched_default"),
      );
    }
  };

  const handleSwitchProfile = async (profileId: string) => {
    if (!editableConnection) return;
    setBusyProfileId(profileId);
    try {
      await executeSwitch(editableConnection.id, profileId, false);
    } catch (error: unknown) {
      message.error(
        t("connection.profile.message.switch_failed", {
          detail: normalizeConnectionSecretErrorMessage(
            (error as any)?.message || error,
            t("connection.modal.error.unknown"),
          ),
        }),
      );
    } finally {
      setBusyProfileId(null);
    }
  };

  const handleEditorSaved = async (savedConnection: SavedConnection) => {
    useStore.getState().updateConnection(savedConnection);
    const targetConnId = savedConnection.id || connectionId;
    if (targetConnId) {
      await reloadEditable(targetConnId);
    }
    const editedProfileId = normalizeConnectionProfileId(
      editorState.profileMode?.profileId,
    );
    const currentActiveId = normalizeConnectionProfileId(
      savedConnection.activeProfileId,
    );
    if (editedProfileId === currentActiveId) {
      notifyConnectionProfileSwitched(savedConnection);
    }
  };

  return (
    <>
      {open && (
        <React.Suspense fallback={null}>
          <LazyConnectionProfilesModal
            open={open}
            connection={editableConnection}
            loading={loading}
            busyProfileId={busyProfileId}
            shellStyle={shellStyle}
            modalZIndex={modalZIndex}
            onClose={handleCloseManager}
            onCreateProfile={handleCreateProfile}
            onEditDefault={handleEditDefault}
            onEditProfile={handleEditProfile}
            onDuplicateProfile={handleDuplicateProfile}
            onDeleteProfile={handleDeleteProfile}
            onSwitchProfile={handleSwitchProfile}
          />
        </React.Suspense>
      )}
      {editorState.open && (
        <React.Suspense fallback={null}>
          <LazyConnectionModal
            open={editorState.open}
            onClose={() => setEditorState(CLOSED_EDITOR_STATE)}
            initialValues={editorState.initialValues}
            profileMode={editorState.profileMode}
            modalZIndex={modalZIndex + 40}
            onSaved={handleEditorSaved}
          />
        </React.Suspense>
      )}
    </>
  );
};

export default ConnectionProfileManagerHost;
