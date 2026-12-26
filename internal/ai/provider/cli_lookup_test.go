package provider

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestLookupLocalCLICommandPrefersPATHOverNvm(t *testing.T) {
	pathBin := t.TempDir()
	nvmDir := writeNvmNodeFixture(t, "v24.14.0", "codex")
	pathCodex := filepath.Join(pathBin, "codex")
	writeExecutable(t, pathCodex, "#!/bin/sh\n")
	nvmCodex := filepath.Join(nvmDir, "versions", "node", "v24.14.0", "bin", "codex")

	path, err := LookupLocalCLICommandUsing(CLILookupHooks{
		LookPath: func(name string) (string, error) {
			if name == "codex" || name == pathCodex {
				return pathCodex, nil
			}
			return "", exec.ErrNotFound
		},
		NvmDir:          func() string { return nvmDir },
		ShellCandidates: func() []string { t.Fatal("PATH hit must not use login shell"); return nil },
		GOOS:            "darwin",
	}, "codex")
	if err != nil || path != pathCodex {
		t.Fatalf("PATH must win over nvm: path=%q err=%v nvm=%s", path, err, nvmCodex)
	}
}

func TestLookupLocalCLICommandUsesNvmWhenPATHMisses(t *testing.T) {
	nvmDir := writeNvmNodeFixture(t, "v24.14.0", "codex")
	want := filepath.Join(nvmDir, "versions", "node", "v24.14.0", "bin", "codex")

	path, err := LookupLocalCLICommandUsing(CLILookupHooks{
		LookPath: func(name string) (string, error) {
			if name == want {
				return want, nil
			}
			return "", exec.ErrNotFound
		},
		NvmDir:          func() string { return nvmDir },
		ShellCandidates: func() []string { t.Fatal("nvm hit must not use login shell"); return nil },
		GOOS:            "darwin",
	}, "codex")
	if err != nil || path != want {
		t.Fatalf("nvm fallback path=%q err=%v want=%s", path, err, want)
	}
}

func TestLookupLocalCLICommandUsesNewestNvmWhenAliasMissing(t *testing.T) {
	nvmDir := t.TempDir()
	writeNvmNodeVersion(t, nvmDir, "v20.0.0", "node")
	writeNvmNodeVersion(t, nvmDir, "v24.14.0", "node")
	want := filepath.Join(nvmDir, "versions", "node", "v24.14.0", "bin", "node")

	path, err := LookupLocalCLICommandUsing(CLILookupHooks{
		LookPath: func(name string) (string, error) {
			if name == want {
				return want, nil
			}
			return "", exec.ErrNotFound
		},
		NvmDir:          func() string { return nvmDir },
		ShellCandidates: func() []string { t.Fatal("newest nvm hit must not use login shell"); return nil },
		GOOS:            "darwin",
	}, "node")
	if err != nil || path != want {
		t.Fatalf("newest nvm path=%q err=%v want=%s", path, err, want)
	}
}

func TestLookupLocalCLICommandFallsBackToLoginShellAfterNvmMiss(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("login-shell PATH fallback is Unix-only")
	}
	shellPath := filepath.Join(t.TempDir(), "claude")
	writeExecutable(t, shellPath, "#!/bin/sh\n")

	path, err := LookupLocalCLICommandUsing(CLILookupHooks{
		LookPath: func(name string) (string, error) {
			if name == "claude" {
				return "", exec.ErrNotFound
			}
			if name == shellPath {
				return shellPath, nil
			}
			return "", exec.ErrNotFound
		},
		NvmDir:          func() string { return t.TempDir() },
		ShellCandidates: func() []string { return []string{"/bin/zsh"} },
		ShellOutput: func(ctx context.Context, shell string, lookupCommand string) ([]byte, error) {
			if shell != "/bin/zsh" || lookupCommand != "command -v -- 'claude'" {
				t.Fatalf("shell=%q lookup=%q", shell, lookupCommand)
			}
			return []byte("notice\n/usr/bin/ls\n" + shellPath + "\n"), nil
		},
		Timeout: time.Second,
		GOOS:    "darwin",
	}, "claude")
	if err != nil || path != shellPath {
		t.Fatalf("login-shell fallback path=%q err=%v", path, err)
	}
}

func TestLookupLocalCLICommandRejectsUnsafeNameBeforeNvmAndShell(t *testing.T) {
	_, err := LookupLocalCLICommandUsing(CLILookupHooks{
		LookPath: func(name string) (string, error) {
			if name != "claude; touch /tmp/pwned" {
				t.Fatalf("unexpected lookup %q", name)
			}
			return "", exec.ErrNotFound
		},
		NvmDir: func() string { t.Fatal("unsafe name must not inspect nvm"); return "" },
		ShellCandidates: func() []string {
			t.Fatal("unsafe name must not invoke a shell")
			return nil
		},
		GOOS: "darwin",
	}, "claude; touch /tmp/pwned")
	if err == nil {
		t.Fatal("expected unsafe name to fail")
	}
}

func TestLookupLocalCLICommandSkipsNvmAndShellOnWindows(t *testing.T) {
	_, err := LookupLocalCLICommandUsing(CLILookupHooks{
		LookPath:          func(string) (string, error) { return "", exec.ErrNotFound },
		WindowsSearchDirs: func() []string { return nil },
		NvmDir:            func() string { t.Fatal("windows must not probe nvm"); return "" },
		ShellCandidates: func() []string {
			t.Fatal("windows must not use login shell")
			return nil
		},
		GOOS: "windows",
	}, "codex")
	if err == nil {
		t.Fatal("expected windows lookup without PATH to fail")
	}
}

func TestLookupLocalCLICommandFindsWindowsUserShimDirsWhenGUIPATHIsStripped(t *testing.T) {
	npmDir := t.TempDir()
	claudeShim := filepath.Join(npmDir, "claude.cmd")
	if err := os.WriteFile(claudeShim, []byte("@echo off\r\n"), 0o600); err != nil {
		t.Fatalf("write claude.cmd: %v", err)
	}

	got, err := LookupLocalCLICommandUsing(CLILookupHooks{
		LookPath: func(target string) (string, error) {
			if target == claudeShim {
				return claudeShim, nil
			}
			return "", exec.ErrNotFound
		},
		WindowsSearchDirs: func() []string { return []string{npmDir} },
		NvmDir:            func() string { t.Fatal("windows must not probe unix nvm"); return "" },
		ShellCandidates:   func() []string { t.Fatal("windows must not spawn login shell"); return nil },
		GOOS:              "windows",
	}, "claude")
	if err != nil || got != filepath.Clean(claudeShim) {
		t.Fatalf("expected windows user shim lookup %q, got %q (err=%v)", claudeShim, got, err)
	}
}

func TestEnrichCLICommandPATHPutsCommandDirBeforeNvmNode(t *testing.T) {
	t.Setenv("PATH", "/usr/bin:/bin")
	t.Setenv("NVM_DIR", t.TempDir())
	commandDir := t.TempDir()
	env := EnrichCLICommandPATH([]string{"PATH=/usr/bin:/bin", "HOME=/tmp"}, filepath.Join(commandDir, "codex"))
	got := envValue(env, "PATH")
	if !strings.HasPrefix(got, commandDir+string(os.PathListSeparator)) {
		t.Fatalf("command dir must lead PATH, got %q", got)
	}
	if !strings.Contains(got, "/usr/bin") {
		t.Fatalf("original PATH entries must remain, got %q", got)
	}
}

func TestResolveCodexCLICommandUsesNvmNativeBinaryWhenPATHMisses(t *testing.T) {
	nvmDir := writeNvmNodeFixture(t, "v24.14.0", "codex")
	t.Setenv("NVM_DIR", nvmDir)
	t.Setenv("PATH", "/usr/bin:/bin")
	launcher := filepath.Join(nvmDir, "versions", "node", "v24.14.0", "bin", "codex")
	native := filepath.Join(
		nvmDir, "versions", "node", "v24.14.0", "lib", "node_modules", "@openai", "codex",
		"node_modules", "@openai", "codex-darwin-arm64", "vendor", "aarch64-apple-darwin", "bin", "codex",
	)
	if err := os.MkdirAll(filepath.Dir(native), 0o755); err != nil {
		t.Fatal(err)
	}
	writeExecutable(t, native, "native")

	lookPath := func(name string) (string, error) {
		return LookupLocalCLICommandUsing(CLILookupHooks{
			LookPath: func(value string) (string, error) {
				if value == "codex" {
					return "", exec.ErrNotFound
				}
				if value == launcher || value == native {
					return value, nil
				}
				return "", exec.ErrNotFound
			},
			NvmDir:          func() string { return nvmDir },
			ShellCandidates: func() []string { t.Fatal("nvm native resolve must not use login shell"); return nil },
			GOOS:            "darwin",
		}, name)
	}
	command, err := resolveCodexCLICommand("darwin", "arm64", lookPath, fileExists)
	if err != nil || command.Path != native {
		t.Fatalf("arm64 should take nvm vendor binary, got %#v err=%v", command, err)
	}
	fallback, err := resolveCodexCLICommand("darwin", "amd64", lookPath, fileExists)
	if err != nil || fallback.Path != launcher {
		t.Fatalf("amd64 should keep nvm env-node launcher, got %#v err=%v", fallback, err)
	}
}

func TestEnrichCLICommandPATHAddsNvmNodeWhenPATHMisses(t *testing.T) {
	t.Setenv("PATH", "/usr/bin:/bin")
	nvmDir := writeNvmNodeFixture(t, "v24.14.0", "node")
	t.Setenv("NVM_DIR", nvmDir)
	nvmBin := filepath.Join(nvmDir, "versions", "node", "v24.14.0", "bin")
	env := EnrichCLICommandPATH([]string{"PATH=/usr/bin:/bin"}, "")
	got := envValue(env, "PATH")
	if runtime.GOOS == "windows" {
		// nvm 的 versions/node/<v>/bin 是 Unix 布局，nvm-windows 走 NVM_SYMLINK，
		// lookupNvmCLICommand 在 Windows 明确跳过；PATH 里也没有 node，必须原样返回。
		if got != "/usr/bin:/bin" {
			t.Fatalf("windows must not prepend an nvm node dir, got %q", got)
		}
		return
	}
	if !strings.HasPrefix(got, nvmBin+string(os.PathListSeparator)) {
		t.Fatalf("nvm node bin must be prepended when PATH has no node, got %q", got)
	}
}

func writeNvmNodeFixture(t *testing.T, version, command string) string {
	t.Helper()
	nvmDir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(nvmDir, "alias"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(nvmDir, "alias", "default"), []byte(version+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	writeNvmNodeVersion(t, nvmDir, version, command)
	return nvmDir
}

func writeNvmNodeVersion(t *testing.T, nvmDir, version, command string) {
	t.Helper()
	bin := filepath.Join(nvmDir, "versions", "node", version, "bin")
	if err := os.MkdirAll(bin, 0o755); err != nil {
		t.Fatal(err)
	}
	writeExecutable(t, filepath.Join(bin, command), "#!/bin/sh\n")
}

func writeExecutable(t *testing.T, path, body string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(body), 0o755); err != nil {
		t.Fatal(err)
	}
}

func TestLookPathWithOverrideUsesExplicitPath(t *testing.T) {
	resolved, err := lookPathWithOverride("/opt/custom/codex", func(string) (string, error) {
		t.Fatal("lookup should not run when an override is set")
		return "", exec.ErrNotFound
	})("codex")
	if err != nil {
		t.Fatal(err)
	}
	// override 在返回前会过 filepath.Clean，Windows 上期望值是反斜杠形式。
	if want := filepath.Clean("/opt/custom/codex"); resolved != want {
		t.Fatalf("got %q, want %q", resolved, want)
	}
}

func TestMergeProviderCLIEnvOverridesMatchingKeys(t *testing.T) {
	got := MergeProviderCLIEnv([]string{"PATH=/usr/bin", "FOO=old", "BAR=keep"}, map[string]string{"FOO": "new", "BAZ": "added"})
	set := map[string]bool{}
	for _, item := range got {
		set[item] = true
	}
	for _, want := range []string{"PATH=/usr/bin", "BAR=keep", "FOO=new", "BAZ=added"} {
		if !set[want] {
			t.Fatalf("missing %q in %#v", want, got)
		}
	}
	if set["FOO=old"] {
		t.Fatalf("old FOO remained: %#v", got)
	}
}

func TestMergeMissingLoginShellEnvFillsEmptyKeysAndKeepsExisting(t *testing.T) {
	originalLookup := loginShellEnvLookupFunc
	t.Cleanup(func() { loginShellEnvLookupFunc = originalLookup })
	calls := 0
	loginShellEnvLookupFunc = func(keys []string) map[string]string {
		calls++
		got := map[string]string{}
		for _, key := range keys {
			got[key] = "from-shell-" + key
		}
		return got
	}

	filled := MergeMissingLoginShellEnv([]string{"PATH=/bin"}, []string{"CURSOR_API_KEY", "CURSOR_AUTH_TOKEN"})
	if envValue(filled, "CURSOR_API_KEY") != "from-shell-CURSOR_API_KEY" || envValue(filled, "CURSOR_AUTH_TOKEN") != "from-shell-CURSOR_AUTH_TOKEN" {
		t.Fatalf("missing login-shell keys were not filled: %#v", filled)
	}
	if calls != 1 {
		t.Fatalf("lookup calls = %d, want 1", calls)
	}

	kept := MergeMissingLoginShellEnv([]string{"CURSOR_API_KEY=already"}, []string{"CURSOR_API_KEY"})
	if envValue(kept, "CURSOR_API_KEY") != "already" {
		t.Fatalf("existing key must win: %#v", kept)
	}
	if calls != 1 {
		t.Fatalf("lookup must not run when keys are already present, calls=%d", calls)
	}
}

func TestParseLoginShellEnvDumpIgnoresShellNoise(t *testing.T) {
	output := "Last login: today\n" + loginShellEnvLinePrefix + "CURSOR_API_KEY=sk-from-zshrc\nignored\n"
	got := parseLoginShellEnvDump(output, []string{"CURSOR_API_KEY", "CURSOR_AUTH_TOKEN"})
	if got["CURSOR_API_KEY"] != "sk-from-zshrc" {
		t.Fatalf("parsed %#v", got)
	}
	if _, ok := got["CURSOR_AUTH_TOKEN"]; ok {
		t.Fatalf("empty key should stay absent: %#v", got)
	}
}

func TestLookupLoginShellEnvValuesUsingSkipsWindows(t *testing.T) {
	got := LookupLoginShellEnvValuesUsing(CLILookupHooks{
		GOOS:            "windows",
		ShellCandidates: func() []string { t.Fatal("windows must not use login shell env"); return nil },
	}, []string{"CURSOR_API_KEY"})
	if len(got) != 0 {
		t.Fatalf("windows lookup = %#v", got)
	}
}

func TestLookupLoginShellEnvValuesUsingReadsPrefixedDumpAndCaches(t *testing.T) {
	resetLoginShellEnvCache()
	t.Cleanup(resetLoginShellEnvCache)
	calls := 0
	got := LookupLoginShellEnvValuesUsing(CLILookupHooks{
		GOOS:            "darwin",
		Timeout:         time.Second,
		ShellCandidates: func() []string { return []string{"/bin/zsh"} },
		ShellOutput: func(ctx context.Context, shell, command string) ([]byte, error) {
			calls++
			if shell != "/bin/zsh" || !strings.Contains(command, "CURSOR_API_KEY") {
				t.Fatalf("shell=%q command=%q", shell, command)
			}
			return []byte("Last login\n" + loginShellEnvLinePrefix + "CURSOR_API_KEY=from-profile\n"), nil
		},
	}, []string{"CURSOR_API_KEY"})
	if got["CURSOR_API_KEY"] != "from-profile" || calls != 1 {
		t.Fatalf("first lookup = %#v calls=%d", got, calls)
	}
	cached := LookupLoginShellEnvValuesUsing(CLILookupHooks{
		GOOS:            "darwin",
		ShellCandidates: func() []string { t.Fatal("cache hit must not spawn a shell"); return nil },
	}, []string{"CURSOR_API_KEY"})
	if cached["CURSOR_API_KEY"] != "from-profile" || calls != 1 {
		t.Fatalf("cached lookup = %#v calls=%d", cached, calls)
	}
}
