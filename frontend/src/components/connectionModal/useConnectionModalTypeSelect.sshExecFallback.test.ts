import { describe, expect, it, vi } from "vitest";

import { useConnectionModalTypeSelect } from "./useConnectionModalTypeSelect";

const createHookInput = () => {
  const form = {
    setFieldsValue: vi.fn(),
  } as any;

  const input = {
    driverStatusMap: {},
    setTypeSelectWarning: vi.fn(),
    setDbType: vi.fn(),
    form,
    setUseSSL: vi.fn(),
    setUseSSH: vi.fn(),
    setUseProxy: vi.fn(),
    setUseHttpTunnel: vi.fn(),
    setMongoMembers: vi.fn(),
    setActiveConfigSection: vi.fn(),
    setStep: vi.fn(),
    driverStatusLoaded: true,
    refreshDriverStatus: vi.fn().mockResolvedValue(undefined),
  };

  return { input, form };
};

describe("useConnectionModalTypeSelect sshExecFallback reset", () => {
  it.each(["jvm", "sqlite", "duckdb"])(
    "resets useSSH and sshExecFallback to false when selecting %s",
    (targetType) => {
      const { input, form } = createHookInput();
      const { handleTypeSelect } = useConnectionModalTypeSelect(input);

      handleTypeSelect(targetType);

      expect(input.setUseSSH).toHaveBeenCalledWith(false);
      expect(form.setFieldsValue).toHaveBeenCalledWith(
        expect.objectContaining({
          useSSH: false,
          sshExecFallback: false,
          sshHost: "",
          sshPort: 22,
          sshUser: "",
          sshPassword: "",
          sshKeyPath: "",
          sshKeyPassphrase: "",
          sshKnownHostsPath: "",
          sshHostKeyFingerprint: "",
        }),
      );
    },
  );
});
