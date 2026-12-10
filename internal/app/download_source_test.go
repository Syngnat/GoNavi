package app

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestReorderDownloadCandidatesUsesSelectedSourceAndCanonicalFallbacks(t *testing.T) {
	candidates := []string{
		"https://github.com/Syngnat/GoNavi/releases/download/v1/asset.zip",
		"https://origin-download.syngnat.top:8443/asset.zip",
		"https://47.112.134.33:8443/asset.zip",
	}
	tests := []struct {
		name      string
		preferred DownloadSource
		want      []string
	}{
		{
			name:      "aliyun preferred",
			preferred: DownloadSourceAliyun,
			want:      []string{candidates[2], candidates[1], candidates[0]},
		},
		{
			name:      "bero preferred",
			preferred: DownloadSourceBero,
			want:      []string{candidates[1], candidates[2], candidates[0]},
		},
		{
			name:      "github preferred",
			preferred: DownloadSourceGitHub,
			want:      []string{candidates[0], candidates[2], candidates[1]},
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := reorderDownloadCandidates(candidates, test.preferred); !reflect.DeepEqual(got, test.want) {
				t.Fatalf("reordered candidates = %v, want %v", got, test.want)
			}
		})
	}
}

func TestDownloadSourceConfigPersistsAndDefaultsInvalidValuesToAliyun(t *testing.T) {
	configDir := t.TempDir()
	app := NewApp()
	app.configDir = configDir

	if got := app.GetDownloadSourceConfig(); got.Source != string(DownloadSourceAliyun) || got.Manual {
		t.Fatalf("default source = %#v, want aliyun manual=false", got)
	}
	saved, err := app.SaveDownloadSourceConfig("github")
	if err != nil {
		t.Fatalf("SaveDownloadSourceConfig returned error: %v", err)
	}
	if saved.Source != string(DownloadSourceGitHub) || !saved.Manual {
		t.Fatalf("saved source = %#v, want github manual=true", saved)
	}

	restarted := NewApp()
	restarted.configDir = configDir
	if got := restarted.GetDownloadSourceConfig(); got.Source != string(DownloadSourceGitHub) || !got.Manual {
		t.Fatalf("restarted source = %#v, want github manual=true", got)
	}

	if _, err := os.Stat(filepath.Join(configDir, downloadSourceConfigFileName)); err != nil {
		t.Fatalf("download source config was not written: %v", err)
	}
	if got, err := restarted.SaveDownloadSourceConfig("bero"); err != nil || got.Source != string(DownloadSourceBero) {
		t.Fatalf("bero source normalization = %#v, err=%v", got, err)
	}
	if got, err := restarted.SaveDownloadSourceConfig("onie"); err != nil || got.Source != string(DownloadSourceAliyun) {
		t.Fatalf("legacy onie source normalization = %#v, err=%v", got, err)
	}
	if got, err := restarted.SaveDownloadSourceConfig("cst"); err != nil || got.Source != string(DownloadSourceAliyun) {
		t.Fatalf("legacy cst source normalization = %#v, err=%v", got, err)
	}
	if got, err := restarted.SaveDownloadSourceConfig("unknown"); err != nil || got.Source != string(DownloadSourceAliyun) {
		t.Fatalf("invalid source normalization = %#v, err=%v", got, err)
	}
}
