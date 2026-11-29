import { describe, expect, it } from "vitest";

import { buildConnectionConfig } from "./connectionModalConfig";
import { buildRpcConnectionConfig } from "../../utils/connectionRpcConfig";

const translate = (key: string) => key;

const baseValues = (execFallback: boolean) => ({
  type: "mysql",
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
  sshPassword: "secret",
  sshKeyPath: "",
  sshKnownHostsPath: "",
  sshHostKeyFingerprint: "",
  sshExecFallback: execFallback,
  useProxy: false,
  useHttpTunnel: false,
  timeout: 30,
  savePassword: true,
  uri: "",
  connectionParams: "",
  sslMode: "preferred",
  mysqlTopology: "single",
  mysqlReplicaHosts: [],
});

describe("connection SSH exec fallback", () => {
  it("persists the explicit opt-in", async () => {
    const config = await buildConnectionConfig({
      values: baseValues(true),
      forPersist: true,
      translate,
    });

    expect(config.ssh?.execFallback).toBe(true);
    expect(buildRpcConnectionConfig(config).ssh.execFallback).toBe(true);
  });

  it("defaults the fallback off", async () => {
    const values = baseValues(false);
    delete (values as { sshExecFallback?: boolean }).sshExecFallback;
    const config = await buildConnectionConfig({
      values,
      forPersist: true,
      translate,
    });

    expect(config.ssh?.execFallback).toBe(false);
  });
});