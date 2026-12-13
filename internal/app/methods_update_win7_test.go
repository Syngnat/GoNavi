package app

import "testing"

func TestExpectedAssetNameForWindows7BuildVariant(t *testing.T) {
	previousVariant := AppBuildVariant
	t.Cleanup(func() {
		AppBuildVariant = previousVariant
	})

	AppBuildVariant = "win7"
	got, err := expectedAssetNameForExecutableAndInstallMode("windows", "amd64", "v1.2.6", "", updateInstallModePortable)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	want := "GoNavi-1.2.6-Windows-Amd64-Win7-Portable.zip"
	if got != want {
		t.Fatalf("expected %q, got %q", want, got)
	}

	// Regular Win10/11 builds stay unchanged.
	AppBuildVariant = ""
	gotRegular, err := expectedAssetNameForExecutableAndInstallMode("windows", "amd64", "v1.2.6", "", updateInstallModePortable)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	wantRegular := "GoNavi-1.2.6-Windows-Amd64-Portable.zip"
	if gotRegular != wantRegular {
		t.Fatalf("expected %q, got %q", wantRegular, gotRegular)
	}
}

func TestResolveWindowsReleaseArtifactSuffix(t *testing.T) {
	if got := resolveWindowsReleaseArtifactSuffix("win7", false); got != "-Win7" {
		t.Fatalf("expected -Win7 for buildVariant=win7, got %q", got)
	}
	if got := resolveWindowsReleaseArtifactSuffix("", true); got != "-Win7" {
		t.Fatalf("expected -Win7 when runningOnWin7=true, got %q", got)
	}
	if got := resolveWindowsReleaseArtifactSuffix("", false); got != "" {
		t.Fatalf("expected empty suffix for modern Windows, got %q", got)
	}
}
