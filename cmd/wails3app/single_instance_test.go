//go:build wails3

package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestResolveSingleInstancePolicy(t *testing.T) {
	tests := []struct {
		name            string
		localDevRuntime bool
		devChannelBuild bool
		wantEnabled     bool
		wantUniqueID    string
	}{
		{
			name:         "stable build uses production lock",
			wantEnabled:  true,
			wantUniqueID: productionSingleInstanceID,
		},
		{
			name:            "dev channel build keeps its own single instance",
			devChannelBuild: true,
			wantEnabled:     true,
			wantUniqueID:    devChannelSingleInstanceID,
		},
		{
			name:            "local dev build stays isolated",
			localDevRuntime: true,
			wantEnabled:     false,
		},
		{
			name:            "local dev takes precedence over dev channel flag",
			localDevRuntime: true,
			devChannelBuild: true,
			wantEnabled:     false,
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			got := resolveSingleInstancePolicy(test.localDevRuntime, test.devChannelBuild)
			if got.Enabled != test.wantEnabled || got.UniqueID != test.wantUniqueID {
				t.Fatalf("policy = %+v, want enabled=%v uniqueID=%q", got, test.wantEnabled, test.wantUniqueID)
			}
		})
	}
}

func TestDevChannelBuildUsesDedicatedSingleInstanceFlag(t *testing.T) {
	scriptPath := filepath.Join("..", "..", "scripts", "ci-build-wails3-release.sh")
	data, err := os.ReadFile(scriptPath)
	if err != nil {
		t.Fatalf("read %s: %v", scriptPath, err)
	}
	content := string(data)
	if !strings.Contains(content, `dev-local) LDFLAGS="$LDFLAGS -X main.devBuild=1"`) {
		t.Fatalf("%s must keep dev-local builds on -X main.devBuild=1", scriptPath)
	}
	if !strings.Contains(content, `dev-*) LDFLAGS="$LDFLAGS -X main.devChannelBuild=1"`) {
		t.Fatalf("%s must build dev-channel artifacts with -X main.devChannelBuild=1", scriptPath)
	}
}
