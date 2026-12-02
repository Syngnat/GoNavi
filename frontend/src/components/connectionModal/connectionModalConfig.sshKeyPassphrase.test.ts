import { describe, expect, it } from "vitest";

import type { ConnectionConfig, SavedConnection } from "../../types";
import { buildRpcConnectionConfig } from "../../utils/connectionRpcConfig";
import {
  buildConnectionConfig,
  buildSavedConnectionInput,
  createEmptyConnectionSecretClearState,
  getBlockingSecretClearMessage,
} from "./connectionModalConfig";

const translate = (key: string) => key;

const baseValues = (overrides: Record<string, unknown> = {}) => ({
  type: "mysql",
  name: "SSH Key Conn",
  environmentType: "local",
  host: "db.internal",
  port: 3306,
  user: "root",
  password: "",
  database: "app",
  useSSL: false,
  useSSH: true,
  sshHost: "jump.internal",
  sshPort: 22,
  sshUser: "ops",
  sshPassword: "",
  sshKeyPath: "/Users/ops/.ssh/id_ed25519",
  sshKeyPassphrase: "key-passphrase-secret",
  sshKnownHostsPath: "",
  sshHostKeyFingerprint: "",
  sshExecFallback: false,
  useProxy: false,
  useHttpTunnel: false,
  timeout: 30,
  savePassword: true,
  uri: "",
  connectionParams: "",
  sslMode: "preferred",
  mysqlTopology: "single",
  mysqlReplicaHosts: [],
  ...overrides,
});

const createSavedConnection = (
  configOverrides: Partial<ConnectionConfig> = {},
  savedOverrides: Partial<SavedConnection> = {},
): SavedConnection => ({
  id: "conn-ssh-passphrase",
  name: "SSH Key Conn",
  environmentType: "local",
  hasSSHKeyPassphrase: true,
  config: {
    id: "conn-ssh-passphrase",
    type: "mysql",
    host: "db.internal",
    port: 3306,
    user: "root",
    password: "",
    useSSH: true,
    ssh: {
      host: "jump.internal",
      port: 22,
      user: "ops",
      password: "",
      keyPath: "/Users/ops/.ssh/id_ed25519",
      keyPassphrase: "",
    },
    ...configOverrides,
  },
  ...savedOverrides,
});

describe("connection SSH key passphrase", () => {
  it("includes ssh.keyPassphrase when useSSH and sshKeyPath are set, and preserves it in RPC config", async () => {
    const config = await buildConnectionConfig({
      values: baseValues(),
      forPersist: true,
      translate,
    });

    expect(config.ssh?.keyPassphrase).toBe("key-passphrase-secret");
    expect(buildRpcConnectionConfig(config).ssh.keyPassphrase).toBe("key-passphrase-secret");
  });

  it("clears ssh.keyPassphrase when useSSH is false or sshKeyPath is empty", async () => {
    const disabledSSH = await buildConnectionConfig({
      values: baseValues({ useSSH: false }),
      forPersist: true,
      translate,
    });
    expect(disabledSSH.ssh?.keyPassphrase).toBe("");

    const emptyKeyPath = await buildConnectionConfig({
      values: baseValues({ sshKeyPath: "   " }),
      forPersist: true,
      translate,
    });
    expect(emptyKeyPath.ssh?.keyPassphrase).toBe("");
  });

  it("retains, replaces, clears, and force-clears stored passphrase in SavedConnectionInput", () => {
    const initialValues = createSavedConnection();

    // Blank retains stored passphrase
    const retained = buildSavedConnectionInput({
      config: {
        ...initialValues.config,
        ssh: { ...initialValues.config.ssh!, keyPassphrase: "" },
      },
      values: baseValues({ sshKeyPassphrase: "" }),
      initialValues,
      clearSecrets: createEmptyConnectionSecretClearState(),
    });
    expect(retained.config.ssh?.keyPassphrase).toBe("");
    expect(retained.clearSSHKeyPassphrase).toBe(false);

    // Non-empty replaces stored passphrase
    const replaced = buildSavedConnectionInput({
      config: {
        ...initialValues.config,
        ssh: { ...initialValues.config.ssh!, keyPassphrase: "new-passphrase" },
      },
      values: baseValues({ sshKeyPassphrase: "new-passphrase" }),
      initialValues,
      clearSecrets: createEmptyConnectionSecretClearState(),
    });
    expect(replaced.config.ssh?.keyPassphrase).toBe("new-passphrase");
    expect(replaced.clearSSHKeyPassphrase).toBe(false);

    // Explicit clear clears stored passphrase
    const clearSecrets = createEmptyConnectionSecretClearState();
    clearSecrets.sshKeyPassphrase = true;
    const cleared = buildSavedConnectionInput({
      config: initialValues.config,
      values: baseValues({ sshKeyPassphrase: "" }),
      initialValues,
      clearSecrets,
    });
    expect(cleared.config.ssh?.keyPassphrase).toBe("");
    expect(cleared.clearSSHKeyPassphrase).toBe(true);

    // Force-clear when sshKeyPath is cleared or useSSH is disabled
    const noKeyPath = buildSavedConnectionInput({
      config: {
        ...initialValues.config,
        ssh: { ...initialValues.config.ssh!, keyPath: "" },
      },
      values: baseValues({ sshKeyPath: "", sshKeyPassphrase: "" }),
      initialValues,
      clearSecrets: createEmptyConnectionSecretClearState(),
    });
    expect(noKeyPath.clearSSHKeyPassphrase).toBe(true);

    const noSSH = buildSavedConnectionInput({
      config: { ...initialValues.config, useSSH: false },
      values: baseValues({ useSSH: false, sshKeyPassphrase: "" }),
      initialValues,
      clearSecrets: createEmptyConnectionSecretClearState(),
    });
    expect(noSSH.clearSSHKeyPassphrase).toBe(true);
  });

  it("blocks test connection only when clearing passphrase with active sshKeyPath and blank replacement", () => {
    const clearSecrets = createEmptyConnectionSecretClearState();
    clearSecrets.sshKeyPassphrase = true;

    expect(
      getBlockingSecretClearMessage({
        values: baseValues({ sshKeyPassphrase: "" }),
        clearSecrets,
        translate,
      }),
    ).toBe("connection.modal.secret.blocking.sshKeyPassphrase");

    expect(
      getBlockingSecretClearMessage({
        values: baseValues({ sshKeyPassphrase: "replacement-passphrase" }),
        clearSecrets,
        translate,
      }),
    ).toBeNull();

    expect(
      getBlockingSecretClearMessage({
        values: baseValues({ sshKeyPath: "", sshKeyPassphrase: "" }),
        clearSecrets,
        translate,
      }),
    ).toBeNull();
  });
});
