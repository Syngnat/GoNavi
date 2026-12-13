package app

import (
	"errors"
	"strings"
	"testing"

	"GoNavi-Wails/internal/connection"
)

func TestSavedConnectionSSHExecFallbackLifecycle(t *testing.T) {
	app := NewAppWithSecretStore(newFakeAppSecretStore())
	app.configDir = t.TempDir()

	saved, err := app.SaveConnection(connection.SavedConnectionInput{
		ID:   "conn-ssh-exec-fallback",
		Name: "MySQL SSH Exec Fallback",
		Config: connection.ConnectionConfig{
			ID:     "conn-ssh-exec-fallback",
			Type:   "mysql",
			Host:   "127.0.0.1",
			Port:   3306,
			User:   "root",
			UseSSH: true,
			SSH: connection.SSHConfig{
				Host:         "jump.internal",
				Port:         32222,
				User:         "dbx",
				Password:     "ssh-secret",
				ExecFallback: true,
			},
		},
	})
	if err != nil {
		t.Fatalf("SaveConnection returned error: %v", err)
	}
	if !saved.Config.SSH.ExecFallback {
		t.Fatalf("expected SaveConnection view to preserve SSH.ExecFallback=true, got %#v", saved.Config.SSH)
	}

	listed, err := app.GetSavedConnections()
	if err != nil {
		t.Fatalf("GetSavedConnections returned error: %v", err)
	}
	if len(listed) != 1 || !listed[0].Config.SSH.ExecFallback {
		t.Fatalf("expected GetSavedConnections to preserve SSH.ExecFallback=true, got %#v", listed)
	}

	editable, err := app.GetEditableSavedConnection("conn-ssh-exec-fallback")
	if err != nil {
		t.Fatalf("GetEditableSavedConnection returned error: %v", err)
	}
	if !editable.Config.SSH.ExecFallback {
		t.Fatalf("expected GetEditableSavedConnection to preserve SSH.ExecFallback=true, got %#v", editable.Config.SSH)
	}

	resolved, err := app.resolveConnectionSecrets(listed[0].Config)
	if err != nil {
		t.Fatalf("resolveConnectionSecrets returned error: %v", err)
	}
	if !resolved.SSH.ExecFallback {
		t.Fatalf("expected resolveConnectionSecrets to preserve SSH.ExecFallback=true, got %#v", resolved.SSH)
	}

	withoutFallback := resolved
	withoutFallback.SSH.ExecFallback = false
	if getCacheKey(resolved) == getCacheKey(withoutFallback) {
		t.Fatal("expected getCacheKey to distinguish SSH.ExecFallback=true from false")
	}

	payload, err := app.buildConnectionPackagePayload(nil, nil)
	if err != nil {
		t.Fatalf("buildConnectionPackagePayload returned error: %v", err)
	}
	if len(payload.Connections) != 1 || !payload.Connections[0].Config.SSH.ExecFallback {
		t.Fatalf("expected connection package payload to preserve SSH.ExecFallback=true, got %#v", payload.Connections)
	}
}

func TestPluginTunnelLeaseKeyIncludesSSHExecFallback(t *testing.T) {
	base := connection.ConnectionConfig{
		ID:     "conn-plugin-ssh",
		Type:   "mysql",
		Host:   "db.internal",
		Port:   3306,
		UseSSH: true,
		SSH: connection.SSHConfig{
			Host:         "jump.internal",
			Port:         32222,
			User:         "dbx",
			ExecFallback: false,
		},
	}
	withFallback := base
	withFallback.SSH.ExecFallback = true

	if pluginTunnelLeaseKey(base) == pluginTunnelLeaseKey(withFallback) {
		t.Fatal("expected pluginTunnelLeaseKey to distinguish SSH.ExecFallback=true from false")
	}
}

func TestNacosAndXxlJobCacheKeysIncludeSSHExecFallback(t *testing.T) {
	nacosBase := connection.ConnectionConfig{
		Type:   "nacos",
		Host:   "nacos.internal",
		Port:   8848,
		UseSSH: true,
		SSH: connection.SSHConfig{
			Host:         "jump.internal",
			Port:         22,
			User:         "ops",
			ExecFallback: false,
		},
	}
	nacosFallback := nacosBase
	nacosFallback.SSH.ExecFallback = true

	if getNacosClientCacheKey(nacosBase) == getNacosClientCacheKey(nacosFallback) {
		t.Fatal("expected getNacosClientCacheKey to change when SSH.ExecFallback changes")
	}

	xxlBase := nacosBase
	xxlBase.Type = "xxljob"
	xxlFallback := xxlBase
	xxlFallback.SSH.ExecFallback = true

	if getXxlJobClientCacheKey(xxlBase) == getXxlJobClientCacheKey(xxlFallback) {
		t.Fatal("expected getXxlJobClientCacheKey to change when SSH.ExecFallback changes")
	}
}

func TestClassifyConnectFailureForLogSSHRejectedAndExecFallback(t *testing.T) {
	tests := []struct {
		name string
		err  error
	}{
		{
			name: "mysql wrapped ssh forwarding rejected",
			err: errors.New(
				`连接建立后验证失败：db.internal:3306 [默认方案（multiStatements=true）] 验证失败: ` +
					`ssh: rejected: administratively prohibited ("open failed"); ` +
					`enable SSH execution-channel fallback (nc) if the server permits command execution`,
			),
		},
		{
			name: "mysql wrapped ssh exec fallback failure",
			err: errors.New(
				`连接建立后验证失败：db.internal:3306 [默认方案（multiStatements=true）] 验证失败: ` +
					`ssh: rejected: administratively prohibited ("open failed"); ` +
					`SSH execution-channel fallback failed: nc command not found`,
			),
		},
		{
			name: "mysql wrapped ssh exec tunnel closed without nc",
			err: errors.New(
				`连接建立后验证失败：db.internal:3306 [默认方案（multiStatements=true）] 验证失败: ` +
					`SSH exec tunnel closed: EOF: GoNavi SSH exec fallback: nc, ncat, or busybox nc is required`,
			),
		},
		{
			name: "mysql wrapped ssh exec session start failure",
			err: errors.New(
				`连接建立后验证失败：db.internal:3306 [默认方案（multiStatements=true）] 验证失败: ` +
					`start SSH exec tunnel: ssh: command start failed`,
			),
		},
		{
			name: "mysql wrapped ssh exec deadline error",
			err: errors.New(
				`连接建立后验证失败：db.internal:3306 [默认方案（multiStatements=true）] 验证失败: ` +
					`ssh: exec tunnel: deadline not supported`,
			),
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			got := classifyConnectFailureForLog(test.err)
			if got.stage != "SSH隧道" {
				t.Fatalf("classifyConnectFailureForLog() stage = %q, want %q (judgment=%q)", got.stage, "SSH隧道", got.judgment)
			}
			if !strings.Contains(got.judgment, "SSH") {
				t.Fatalf("classifyConnectFailureForLog() judgment = %q, want SSH mention", got.judgment)
			}
		})
	}
}
