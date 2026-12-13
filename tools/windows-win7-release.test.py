#!/usr/bin/env python3
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEV_WORKFLOW = ROOT / ".github" / "workflows" / "dev-build.yml"
RELEASE_WORKFLOW = ROOT / ".github" / "workflows" / "release.yml"
PUBLISH_WORKFLOW = ROOT / ".github" / "workflows" / "publish-release.yml"
ACTION = ROOT / ".github" / "actions" / "build-windows-win7" / "action.yml"
MANIFEST_GENERATOR = ROOT / "tools" / "generate-update-latest-manifest.py"

TOOLCHAIN_URL = (
    "https://github.com/thongtech/go-legacy-win7/releases/download/"
    "v1.27.5-1/go-legacy-win7-1.27.5-1.windows_amd64.zip"
)
TOOLCHAIN_SHA256 = "41fe4b3a2cb85512b78b074b66f40cac5712bc1fa3b37c0cb4c9d371b9416db2"


class Windows7ReleaseTest(unittest.TestCase):
    def test_action_pins_and_verifies_the_win7_toolchain(self) -> None:
        source = ACTION.read_text(encoding="utf-8")

        self.assertIn(TOOLCHAIN_URL, source)
        self.assertIn(TOOLCHAIN_SHA256, source)
        self.assertIn("Get-FileHash -Algorithm SHA256", source)
        self.assertIn("Win7 Go toolchain SHA-256 mismatch", source)
        self.assertIn("GONAVI_WIN7_GO_BIN", source)
        self.assertIn("scripts/ci-build-wails3-win7.sh", source)
        self.assertIn("tools/package-windows-win7.ps1", source)
        self.assertIn("GoNavi-*-Windows-Amd64-Win7-Portable.zip", source)
        script = (ROOT / "scripts" / "ci-build-wails3-win7.sh").read_text(encoding="utf-8")
        self.assertIn("cygpath -u", script)

    def test_workflows_build_and_upload_the_win7_portable_package(self) -> None:
        cases = (
            (DEV_WORKFLOW, "dev-build-artifacts-win7", "dev-canonical-driver-revision-map-windows-amd64"),
            (RELEASE_WORKFLOW, "build-artifacts-win7", "canonical-driver-revision-map-windows-amd64"),
        )
        for workflow, artifact_name, revision_map in cases:
            with self.subTest(workflow=workflow.name):
                source = workflow.read_text(encoding="utf-8")
                self.assertIn("uses: ./.github/actions/build-windows-win7", source)
                self.assertIn(f"artifact-name: {artifact_name}", source)
                self.assertIn(f"revision-map-artifact: {revision_map}", source)
                self.assertIn("runs-on: windows-2025-vs2026", source)
                if workflow == RELEASE_WORKFLOW:
                    self.assertIn("needs.build_win7.result == 'success'", source)

    def test_stable_release_allows_win7_assets(self) -> None:
        source = PUBLISH_WORKFLOW.read_text(encoding="utf-8")

        self.assertIn("`GoNavi-${version}-Windows-Amd64-Win7-Portable.zip`", source)
        self.assertIn("`GoNavi-${version}-Windows-Amd64-Win7-Offline.zip`", source)
        optional = source.index("const optionalAssets")
        portable = source.index("`GoNavi-${version}-Windows-Amd64-Win7-Portable.zip`")
        offline = source.index("`GoNavi-${version}-Windows-Amd64-Win7-Offline.zip`")
        self.assertGreater(portable, optional)
        self.assertGreater(offline, optional)

    def test_update_manifest_recognizes_win7_assets(self) -> None:
        source = MANIFEST_GENERATOR.read_text(encoding="utf-8")

        self.assertIn(r"Win7-(?:Portable|Offline)\.zip", source)


if __name__ == "__main__":
    unittest.main()
