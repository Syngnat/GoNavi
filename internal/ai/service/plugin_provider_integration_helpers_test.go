package aiservice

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
	"GoNavi-Wails/internal/ai/provider"
	"GoNavi-Wails/internal/plugin"
)

type nativeProviderServiceFixture struct {
	service *Service
	manager *plugin.Manager
	config  ai.ProviderConfig
	ctx     context.Context
}

var (
	providerFixtureBuildOnce sync.Once
	providerFixtureBin       []byte
	providerFixtureIcon      []byte
	providerFixtureManifest  []byte
	providerFixtureExeRel    string
	providerFixtureBuildErr  error
)

func ensureNativeProviderExampleBuilt() error {
	providerFixtureBuildOnce.Do(func() {
		examples, err := filepath.Abs("../../../examples/plugins")
		if err != nil {
			providerFixtureBuildErr = err
			return
		}
		tmpDir, err := os.MkdirTemp("", "gonavi-provider-example-build-*")
		if err != nil {
			providerFixtureBuildErr = err
			return
		}
		defer os.RemoveAll(tmpDir)

		exeRel := "bin/plugin"
		if runtime.GOOS == "windows" {
			exeRel += ".exe"
		}
		exeOut := filepath.Join(tmpDir, filepath.FromSlash(exeRel))
		if err := os.MkdirAll(filepath.Dir(exeOut), 0700); err != nil {
			providerFixtureBuildErr = err
			return
		}
		buildCtx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
		defer cancel()
		cmd := exec.CommandContext(buildCtx, "go", "build", "-trimpath", "-o", exeOut, "./ai-provider")
		cmd.Dir = examples
		cmd.Env = append(os.Environ(), "CGO_ENABLED=0", "GOWORK=off", "GOPROXY=off", "GOSUMDB=off", "GOTOOLCHAIN=local")
		if out, err := cmd.CombinedOutput(); err != nil {
			providerFixtureBuildErr = fmt.Errorf("%w\n%s", err, out)
			return
		}
		binBytes, err := os.ReadFile(exeOut)
		if err != nil {
			providerFixtureBuildErr = err
			return
		}
		iconBytes, err := os.ReadFile(filepath.Join(examples, "ai-provider", "icons", "provider.png"))
		if err != nil {
			providerFixtureBuildErr = err
			return
		}
		rawManifest, err := os.ReadFile(filepath.Join(examples, "ai-provider", "gonavi.plugin.json"))
		if err != nil {
			providerFixtureBuildErr = err
			return
		}
		var manifest plugin.Manifest
		if err := json.Unmarshal(rawManifest, &manifest); err != nil {
			providerFixtureBuildErr = err
			return
		}
		manifest.Backend = &plugin.Backend{Default: &plugin.Entry{Executable: exeRel, Runtime: "native"}}
		manifestBytes, err := json.Marshal(manifest)
		if err != nil {
			providerFixtureBuildErr = err
			return
		}
		providerFixtureBin = binBytes
		providerFixtureIcon = iconBytes
		providerFixtureManifest = manifestBytes
		providerFixtureExeRel = exeRel
	})
	return providerFixtureBuildErr
}

func materializeNativeProviderPackage(t *testing.T) string {
	t.Helper()
	if err := ensureNativeProviderExampleBuilt(); err != nil {
		t.Fatalf("build independent provider example: %v", err)
	}
	output := filepath.Join(t.TempDir(), "package")
	exePath := filepath.Join(output, filepath.FromSlash(providerFixtureExeRel))
	iconPath := filepath.Join(output, "icons", "provider.png")
	if err := os.MkdirAll(filepath.Dir(exePath), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Dir(iconPath), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(exePath, providerFixtureBin, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(iconPath, providerFixtureIcon, 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(output, "gonavi.plugin.json"), providerFixtureManifest, 0600); err != nil {
		t.Fatal(err)
	}
	return output
}

func newNativeProviderServiceFixture(t *testing.T, baseURL string) nativeProviderServiceFixture {
	t.Helper()
	t.Setenv("GONAVI_DISABLE_PLUGINS", "")
	output := materializeNativeProviderPackage(t)
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	t.Cleanup(cancel)
	root := t.TempDir()
	manager, err := plugin.NewManager(plugin.Options{Root: filepath.Join(root, "plugins")})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		cleanup, stop := context.WithTimeout(context.Background(), 3*time.Second)
		defer stop()
		if err := manager.Close(cleanup); err != nil {
			t.Error(err)
		}
	})
	inspection, err := manager.Inspect(ctx, output)
	if err != nil {
		t.Fatal(err)
	}
	installed, err := manager.Install(ctx, plugin.InstallRequest{Path: output, Digest: inspection.Digest, Trusted: true})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := manager.SetEnabled(ctx, installed.Manifest.ID, true); err != nil {
		t.Fatal(err)
	}
	if err := manager.Start(ctx); err != nil {
		t.Fatal(err)
	}
	config := ai.ProviderConfig{ID: "selected-plugin", Name: "Local HTTP fixture", Type: "plugin:sdk.examples.aiprovider:http", BaseURL: baseURL, APIKey: "selected-test-key", Model: "gpt-4o-mini", Headers: map[string]string{"X-Selected": "yes"}}
	service := NewServiceWithSecretStore(newAgentHarnessTestSecretStore())
	service.configDir = root
	service.ctx = ctx
	service.agentContext = ctx
	service.providers = []ai.ProviderConfig{config, {ID: "unrelated", Type: "openai", APIKey: "unrelated-secret-never-project", Model: "unused"}}
	service.activeProvider = config.ID
	factory := provider.NewPluginFactory(func(context.Context) (provider.PluginProviderSnapshot, error) {
		return provider.PluginProviderSnapshot{Statuses: manager.List(), Owned: manager.OwnsRuntime()}, nil
	}, func(context.Context) (*plugin.Manager, error) { return manager, nil })
	if err := ConfigurePluginProviderFactory(service, factory); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		cleanup, stop := context.WithTimeout(context.Background(), 3*time.Second)
		defer stop()
		ShutdownWithContext(service, cleanup)
	})
	return nativeProviderServiceFixture{service: service, manager: manager, config: config, ctx: ctx}
}
