package provider

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sync"
	"testing"
	"time"

	"GoNavi-Wails/internal/ai"
	"GoNavi-Wails/internal/plugin"
)

var (
	httpExampleBuildOnce sync.Once
	httpExampleBin       []byte
	httpExampleIcon      []byte
	httpExampleManifest  []byte
	httpExampleID        string
	httpExampleExeRel    string
	httpExampleBuildErr  error
)

func ensurePluginHTTPExampleBuilt() error {
	httpExampleBuildOnce.Do(func() {
		examples, err := filepath.Abs(filepath.Join("..", "..", "..", "examples", "plugins"))
		if err != nil {
			httpExampleBuildErr = err
			return
		}
		tmpDir, err := os.MkdirTemp("", "gonavi-plugin-http-build-*")
		if err != nil {
			httpExampleBuildErr = err
			return
		}
		defer os.RemoveAll(tmpDir)

		executable := "bin/plugin"
		if runtime.GOOS == "windows" {
			executable += ".exe"
		}
		exeOut := filepath.Join(tmpDir, filepath.FromSlash(executable))
		if err = os.MkdirAll(filepath.Dir(exeOut), 0700); err != nil {
			httpExampleBuildErr = err
			return
		}
		buildCtx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
		defer cancel()
		cmd := exec.CommandContext(buildCtx, "go", "build", "-trimpath", "-o", exeOut, "./ai-provider")
		cmd.Dir = examples
		cmd.Env = append(os.Environ(), "CGO_ENABLED=0", "GOWORK=off", "GOPROXY=off", "GOSUMDB=off", "GOTOOLCHAIN=local")
		if output, err := cmd.CombinedOutput(); err != nil {
			httpExampleBuildErr = fmt.Errorf("%w %s", err, output)
			return
		}
		binBytes, err := os.ReadFile(exeOut)
		if err != nil {
			httpExampleBuildErr = err
			return
		}
		iconBytes, err := os.ReadFile(filepath.Join(examples, "ai-provider", "icons", "provider.png"))
		if err != nil {
			httpExampleBuildErr = err
			return
		}
		raw, err := os.ReadFile(filepath.Join(examples, "ai-provider", "gonavi.plugin.json"))
		if err != nil {
			httpExampleBuildErr = err
			return
		}
		var manifest plugin.Manifest
		if err = json.Unmarshal(raw, &manifest); err != nil {
			httpExampleBuildErr = err
			return
		}
		manifest.Backend = &plugin.Backend{Default: &plugin.Entry{Executable: executable, Runtime: "native"}}
		raw, err = json.Marshal(manifest)
		if err != nil {
			httpExampleBuildErr = err
			return
		}
		httpExampleBin = binBytes
		httpExampleIcon = iconBytes
		httpExampleManifest = raw
		httpExampleID = manifest.ID
		httpExampleExeRel = executable
	})
	return httpExampleBuildErr
}

func pluginHTTPFixture(t *testing.T) (*plugin.Manager, *PluginFactory) {
	t.Helper()
	if err := ensurePluginHTTPExampleBuilt(); err != nil {
		t.Fatalf("build actual SDK example: %v", err)
	}
	source := t.TempDir()
	exePath := filepath.Join(source, filepath.FromSlash(httpExampleExeRel))
	if err := os.MkdirAll(filepath.Dir(exePath), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(exePath, httpExampleBin, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(source, "icons"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(source, "icons", "provider.png"), httpExampleIcon, 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(source, "gonavi.plugin.json"), httpExampleManifest, 0600); err != nil {
		t.Fatal(err)
	}
	manager, err := plugin.NewManager(plugin.Options{Root: t.TempDir(), ReconcileInterval: 5 * time.Millisecond, ShutdownTimeout: 250 * time.Millisecond})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		if err := manager.Close(ctx); err != nil {
			t.Error(err)
		}
	})
	ctx := context.Background()
	inspection, err := manager.Inspect(ctx, source)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = manager.Install(ctx, plugin.InstallRequest{Path: source, Digest: inspection.Digest, Trusted: true}); err != nil {
		t.Fatal(err)
	}
	if _, err = manager.SetEnabled(ctx, httpExampleID, true); err != nil {
		t.Fatal(err)
	}
	if err = manager.Start(ctx); err != nil {
		t.Fatal(err)
	}
	factory := NewPluginFactory(func(context.Context) (PluginProviderSnapshot, error) {
		return PluginProviderSnapshot{Statuses: manager.List(), Owned: manager.OwnsRuntime()}, nil
	}, func(context.Context) (*plugin.Manager, error) { return manager, nil })
	return manager, factory
}
func pluginHTTPConfig(url string) ai.ProviderConfig {
	return ai.ProviderConfig{ID: "selected-http", Type: "plugin:sdk.examples.aiprovider:http", Name: "Local HTTP fixture", BaseURL: url, APIKey: "LOCAL_FIXTURE_KEY", Model: "gpt-4o-mini", Headers: map[string]string{"X-Selected": "fixture"}}
}
