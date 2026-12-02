#!/usr/bin/env python3
import importlib.util
import plistlib
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


def load_plist_renderer():
    renderer_path = ROOT / "scripts" / "render-darwin-info-plist.py"
    spec = importlib.util.spec_from_file_location("render_darwin_info_plist", renderer_path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def assert_plist_valid_xml(test_case: unittest.TestCase, rendered: str) -> dict:
    data = plistlib.loads(rendered.encode("utf-8"), fmt=plistlib.FMT_XML)
    if shutil.which("plutil"):
        with tempfile.NamedTemporaryFile("w", suffix=".plist", encoding="utf-8") as tmp:
            tmp.write(rendered)
            tmp.flush()
            subprocess.run(["plutil", "-lint", tmp.name], check=True)
    return data


class MacOSFileAssociationsTest(unittest.TestCase):
    def test_darwin_templates_and_build_scripts_stay_wired(self) -> None:
        for path in (
            ROOT / "build" / "darwin" / "Info.plist",
            ROOT / "build" / "darwin" / "Info.dev.plist",
        ):
            with self.subTest(file=str(path.relative_to(ROOT))):
                content = path.read_text(encoding="utf-8")
                self.assertIn("CFBundleDocumentTypes", content)
                self.assertIn('{{if eq .Ext "sql"}}', content)
                self.assertIn("LSItemContentTypes", content)
                self.assertIn("LSHandlerRank", content)
                self.assertIn("Alternate", content)
                self.assertIn("CFBundleTypeIconFile", content)
                self.assertIn("UTImportedTypeDeclarations", content)
                self.assertIn("public.source-code", content)
                self.assertIn("public.plain-text", content)
                self.assertIn("public.filename-extension", content)
                self.assertNotIn("public.{{.Ext}}", content)

        for script_path in (
            ROOT / "scripts" / "ci-build-wails3-release.sh",
            ROOT / "scripts" / "build-wails3-dev-app.mjs",
        ):
            with self.subTest(file=str(script_path.relative_to(ROOT))):
                script_content = script_path.read_text(encoding="utf-8")
                self.assertIn("render-darwin-info-plist.py", script_content)

        config_yml = (ROOT / "build" / "config.yml").read_text(encoding="utf-8")
        self.assertIn("ext: sql", config_yml)
        self.assertIn("iconName: iconfile", config_yml)

    def test_rendered_release_and_dev_plists_are_valid_and_export_sql_uti(self) -> None:
        renderer = load_plist_renderer()
        for mode in ("release", "dev"):
            with self.subTest(mode=mode):
                rendered = renderer.render_info_plist(mode=mode, version="1.2.4", root=ROOT)
                data = assert_plist_valid_xml(self, rendered)

                self.assertEqual(data["CFBundleIdentifier"], "com.wails.GoNavi")
                doc_types = data.get("CFBundleDocumentTypes", [])
                self.assertEqual(len(doc_types), 1)
                self.assertEqual(doc_types[0]["CFBundleTypeExtensions"], ["sql"])
                self.assertEqual(doc_types[0]["CFBundleTypeRole"], "Editor")
                self.assertEqual(doc_types[0]["CFBundleTypeIconFile"], "iconfile")
                self.assertEqual(doc_types[0]["LSHandlerRank"], "Alternate")
                self.assertEqual(doc_types[0]["LSItemContentTypes"], ["public.sql"])

                utis = data.get("UTImportedTypeDeclarations", [])
                self.assertEqual(len(utis), 1)
                self.assertEqual(utis[0]["UTTypeIdentifier"], "public.sql")
                self.assertEqual(utis[0]["UTTypeConformsTo"], ["public.source-code", "public.plain-text"])
                self.assertEqual(utis[0]["UTTypeTagSpecification"]["public.filename-extension"], ["sql"])
                self.assertEqual(
                    utis[0]["UTTypeTagSpecification"]["public.mime-type"],
                    ["application/sql", "text/x-sql"],
                )

                url_types = data.get("CFBundleURLTypes")
                if mode == "release":
                    self.assertIsInstance(url_types, list)
                    self.assertEqual(url_types[0]["CFBundleURLSchemes"], ["gonavi"])
                else:
                    self.assertIsNone(url_types)


if __name__ == "__main__":
    unittest.main()
