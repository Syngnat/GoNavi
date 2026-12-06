import React, { type ReactNode } from "react";
import { Checkbox, Form, Input, InputNumber } from "antd";
import type { FormInstance } from "antd";

import { t } from "../../i18n";
import type { SavedConnection } from "../../types";
import { getStoredSecretPlaceholder } from "../../utils/connectionModalPresentation";
import { noAutoCapInputProps } from "../../utils/inputAutoCap";
import type { ConnectionSecretKey } from "./connectionModalConfig";

export interface ConnectionModalSSHFieldsProps {
  form: FormInstance;
  useSSH: boolean;
  initialValues?: SavedConnection | null;
  handleSelectSSHKeyFile: () => void;
  selectingSSHKey: boolean;
  renderPathPick: (
    fieldName: string,
    placeholder: string,
    onBrowse: () => void,
    loading: boolean,
  ) => ReactNode;
  renderStoredSecretControls: (params: {
    fieldName: string;
    clearKey: ConnectionSecretKey;
    hasStoredSecret?: boolean;
    clearLabel: string;
    description: string;
  }) => ReactNode;
  denseLabel: (shortText: string, fullTitle?: string) => ReactNode;
}

export const ConnectionModalSSHFields: React.FC<ConnectionModalSSHFieldsProps> = ({
  form,
  useSSH,
  initialValues,
  handleSelectSSHKeyFile,
  selectingSSHKey,
  renderPathPick,
  renderStoredSecretControls,
  denseLabel,
}) => {
  const sshKeyPath = Form.useWatch("sshKeyPath", { form, preserve: true });
  // Only show the passphrase field when a private key path is present; clearing sshKeyPath
  // forces the stored passphrase to clear on save, so keeping it visible would contradict save behavior.
  const showSSHKeyPassphrase =
    String(sshKeyPath ?? form.getFieldValue("sshKeyPath") ?? "").trim() !== "";

  return (
    <>
      <div className="gn-conn-f-row">
        {denseLabel(
          t("connection.modal.dense.host"),
          t("connection.modal.network.ssh.host"),
        )}
        <div className="gn-conn-f-ctrl gn-conn-f-inline">
          <div className="gn-conn-w gn-conn-w-host">
            <Form.Item
              name="sshHost"
              rules={[
                {
                  required: useSSH,
                  message: t("connection.modal.network.ssh.hostRequired"),
                },
              ]}
              style={{ marginBottom: 0 }}
            >
              <Input
                {...noAutoCapInputProps}
                placeholder={t("connection.modal.example.or", {
                  first: "ssh.example.com",
                  second: "192.168.1.100",
                })}
              />
            </Form.Item>
          </div>
          <div className="gn-conn-w gn-conn-w-port">
            <Form.Item
              name="sshPort"
              rules={[
                {
                  required: useSSH,
                  message: t("connection.modal.network.ssh.portRequired"),
                },
              ]}
              style={{ marginBottom: 0 }}
            >
              <InputNumber
                style={{ width: "100%" }}
                controls={false}
                aria-label={t("connection.modal.field.port.label")}
              />
            </Form.Item>
          </div>
        </div>
      </div>
      <div className="gn-conn-f-row">
        {denseLabel(
          t("connection.modal.dense.user"),
          t("connection.modal.network.ssh.user"),
        )}
        <div className="gn-conn-f-ctrl gn-conn-f-inline">
          <div className="gn-conn-w gn-conn-w-user">
            <Form.Item
              name="sshUser"
              rules={[
                {
                  required: useSSH,
                  message: t("connection.modal.network.ssh.userRequired"),
                },
              ]}
              style={{ marginBottom: 0 }}
            >
              <Input
                {...noAutoCapInputProps}
                placeholder={t("connection.modal.example", { value: "root" })}
              />
            </Form.Item>
          </div>
        </div>
      </div>
      <div className="gn-conn-f-row">
        {denseLabel(
          t("connection.modal.dense.password"),
          t("connection.modal.network.ssh.password"),
        )}
        <div className="gn-conn-f-ctrl gn-conn-f-inline">
          <div className="gn-conn-w gn-conn-w-pass">
            <Form.Item name="sshPassword" style={{ marginBottom: 0 }}>
              <Input.Password
                {...noAutoCapInputProps}
                placeholder={getStoredSecretPlaceholder({
                  hasStoredSecret: initialValues?.hasSSHPassword,
                  emptyPlaceholder: t(
                    "connection.modal.field.password.placeholder",
                  ),
                  retainedLabel: t("connection.modal.network.ssh.retained"),
                })}
              />
            </Form.Item>
          </div>
        </div>
      </div>
      <div className="gn-conn-f-row">
        {denseLabel(
          t("connection.modal.dense.key"),
          t("connection.modal.network.ssh.keyPath"),
        )}
        <div className="gn-conn-f-ctrl">
          {renderPathPick(
            "sshKeyPath",
            t("connection.modal.network.ssh.keyPathPlaceholder"),
            handleSelectSSHKeyFile,
            Boolean(selectingSSHKey),
          )}
        </div>
      </div>
      {showSSHKeyPassphrase ? (
        <div className="gn-conn-f-row">
          {denseLabel(
            t("connection.modal.dense.keyPassphrase"),
            t("connection.modal.network.ssh.keyPassphrase"),
          )}
          <div className="gn-conn-f-ctrl gn-conn-f-inline">
            <div className="gn-conn-w gn-conn-w-pass">
              <Form.Item name="sshKeyPassphrase" style={{ marginBottom: 0 }}>
                <Input.Password
                  {...noAutoCapInputProps}
                  placeholder={getStoredSecretPlaceholder({
                    hasStoredSecret: initialValues?.hasSSHKeyPassphrase,
                    emptyPlaceholder: t(
                      "connection.modal.network.ssh.keyPassphrasePlaceholder",
                    ),
                    retainedLabel: t(
                      "connection.modal.network.ssh.keyPassphraseRetained",
                    ),
                  })}
                />
              </Form.Item>
            </div>
          </div>
        </div>
      ) : null}
      <div className="gn-conn-field-hint gn-ssh-host-key-automatic-hint">
        {t("connection.modal.network.ssh.hostKeyAutomaticHint")}
      </div>
      <div className="gn-conn-check-line" style={{ paddingLeft: 0 }}>
        <Form.Item
          name="sshExecFallback"
          valuePropName="checked"
          style={{ marginBottom: 0 }}
        >
          <Checkbox className="gn-check">
            {t("connection.modal.network.ssh.execFallback")}
          </Checkbox>
        </Form.Item>
      </div>
      <div className="gn-conn-field-hint">
        {t("connection.modal.network.ssh.execFallbackHint")}
      </div>
      {renderStoredSecretControls({
        fieldName: "sshPassword",
        clearKey: "sshPassword",
        hasStoredSecret: initialValues?.hasSSHPassword,
        clearLabel: t("connection.modal.network.ssh.clearPassword"),
        description: t("connection.modal.network.ssh.savedDescription"),
      })}
      {showSSHKeyPassphrase
        ? renderStoredSecretControls({
            fieldName: "sshKeyPassphrase",
            clearKey: "sshKeyPassphrase",
            hasStoredSecret: initialValues?.hasSSHKeyPassphrase,
            clearLabel: t("connection.modal.network.ssh.clearKeyPassphrase"),
            description: t(
              "connection.modal.network.ssh.keyPassphraseSavedDescription",
            ),
          })
        : null}
    </>
  );
};
