package app

import (
	"os"
	"path/filepath"
	stdRuntime "runtime"
	"strings"
	"testing"
	"time"

	"GoNavi-Wails/internal/db"
)

func seedDriverReleaseCacheForTest(t *testing.T, cacheKey string, entries map[string]string) {
	t.Helper()
	driverReleaseSizeMu.Lock()
	previous, hadPrevious := driverReleaseSizeMap[cacheKey]
	driverReleaseSizeMap[cacheKey] = driverReleaseAssetSizeCacheEntry{
		LoadedAt:           time.Now(),
		SizeByKey:          map[string]int64{},
		SHA256ByKey:        map[string]string{},
		EntrySHA256ByKey:   entries,
		PublishedAssets:    map[string]bool{},
		MirrorDownloadURLs: map[string]string{},
	}
	driverReleaseSizeMu.Unlock()
	t.Cleanup(func() {
		driverReleaseSizeMu.Lock()
		if hadPrevious {
			driverReleaseSizeMap[cacheKey] = previous
		} else {
			delete(driverReleaseSizeMap, cacheKey)
		}
		driverReleaseSizeMu.Unlock()
	})
}

// 只改驱动代码时二进制 SHA 会变：索引里有新指纹就应提示可选更新，
// 指纹一致则不能因为客户端内嵌 revision 不同而误报。
func TestVerifyInstalledOptionalDriverAgentRevisionRejectsUnknownProtocol(t *testing.T) {
	originalProbe := optionalDriverAgentMetadataProbe
	t.Cleanup(func() {
		optionalDriverAgentMetadataProbe = originalProbe
	})
	optionalDriverAgentMetadataProbe = func(driverType string, executablePath string) (db.OptionalDriverAgentMetadata, error) {
		return db.OptionalDriverAgentMetadata{
			DriverType:     driverType,
			AgentRevision:  "src-future-agent",
			ProtocolSchema: "json-lines-v9",
		}, nil
	}
	if _, err := verifyInstalledOptionalDriverAgentRevision("sqlserver", "fake-driver-agent"); err == nil {
		t.Fatal("expected an unknown driver-agent protocol to be rejected")
	}
}

func TestOptionalDriverPackageUpdateUsesPublishedBuildFingerprint(t *testing.T) {
	dir := t.TempDir()
	executable := filepath.Join(dir, "kafka-driver-agent")
	if err := os.WriteFile(executable, []byte("kafka driver build"), 0o755); err != nil {
		t.Fatal(err)
	}
	installedSHA, err := hashFileSHA256(executable)
	if err != nil {
		t.Fatal(err)
	}
	assetName := optionalDriverReleaseAssetNameForType("kafka", stdRuntime.GOOS, stdRuntime.GOARCH)
	pkg := installedDriverPackage{DriverType: "kafka", Version: "0.4.51", ExecutablePath: executable}
	definition := driverDefinition{Type: "kafka", PinnedVersion: "0.4.51"}

	seedDriverReleaseCacheForTest(t, "latest", map[string]string{assetName: strings.Repeat("a", 64)})
	needsUpdate, optionalUpdate, _, _ := optionalDriverPackageUpdateStatus(definition, pkg, true)
	if needsUpdate || !optionalUpdate {
		t.Fatalf("new build should be an optional update: needsUpdate=%v optional=%v", needsUpdate, optionalUpdate)
	}

	seedDriverReleaseCacheForTest(t, "latest", map[string]string{assetName: installedSHA})
	needsUpdate, optionalUpdate, _, _ = optionalDriverPackageUpdateStatus(definition, pkg, true)
	if needsUpdate || optionalUpdate {
		t.Fatalf("matching build must be up to date: needsUpdate=%v optional=%v", needsUpdate, optionalUpdate)
	}
}
