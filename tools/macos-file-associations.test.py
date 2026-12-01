#!/usr/bin/env python3
import plistlib
import re
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


def render_release_plist(version: str = "1.2.4") -> str:
    text = (ROOT / "build" / "darwin" / "Info.plist").read_text(encoding="utf-8")
    depth = 0
    parts = []
    for token in re.split(r"({{.*?}})", text):
        if token.startswith("{{if ") or token.startswith("{{range "):
            depth += 1
            continue
        if token == "{{end}}":
            depth = max(0, depth - 1)
            continue
        if depth == 0:
            parts.append(token)
    rendered = "".join(parts)
    for token, value in {
        "{{.Info.ProductName}}": "GoNavi",
        "{{.OutputFilename}}": "GoNavi",
        "{{.Name}}": "GoNavi",
        "{{.Info.ProductVersion}}": version,
        "{{.Info.Comments}}": "GoNavi is licensed under the Apache License, Version 2.0.",
        "{{.Info.Copyright}}": "Copyright 2026 Syngnat",
    }.items():
        rendered = rendered.replace(token, value)

    # Extract the exact extras block from scripts/ci-build-wails3-release.sh so the
    # contract test tracks what CI actually injects into GoNavi.app/Contents/Info.plist.
    ci_script = (ROOT / "scripts" / "ci-build-wails3-release.sh").read_text(encoding="utf-8")
    match = re.search(r"extras = '''(.*?)'''", ci_script, re.DOTALL)
    assert match is not None, "could not find extras plist snippet in ci-build-wails3-release.sh"
    extras = match.group(1)
    return rendered.replace("    </dict>\n</plist>", extras + "    </dict>\n</plist>")


class MacOSFileAssociationsTest(unittest.TestCase):
    def test_all_darwin_sources_declare_sql_uti_and_handler_rank(self) -> None:
        files = [
            ROOT / "build" / "darwin" / "Info.plist",
            ROOT / "build" / "darwin" / "Info.dev.plist",
            ROOT / "scripts" / "ci-build-wails3-release.sh",
            ROOT / "scripts" / "build-wails3-dev-app.mjs",
        ]
        for path in files:
            with self.subTest(file=str(path.relative_to(ROOT))):
                content = path.read_text(encoding="utf-8")
                self.assertIn("CFBundleDocumentTypes", content)
                self.assertIn("LSItemContentTypes", content)
                self.assertIn("LSHandlerRank", content)
                self.assertIn("Alternate", content)
                self.assertIn("CFBundleTypeIconFile", content)
                self.assertIn("UTImportedTypeDeclarations", content)
                self.assertIn("public.source-code", content)
                self.assertIn("public.plain-text", content)
                self.assertIn("public.filename-extension", content)

        config_yml = (ROOT / "build" / "config.yml").read_text(encoding="utf-8")
        self.assertIn("ext: sql", config_yml)
        self.assertIn("iconName: iconfile", config_yml)

    def test_rendered_release_plist_is_valid_and_exports_sql_uti(self) -> None:
        rendered = render_release_plist()
        data = plistlib.loads(rendered.encode("utf-8"), fmt=plistlib.FMT_XML)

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

        if shutil.which("plutil"):
            with tempfile.NamedTemporaryFile("w", suffix=".plist", encoding="utf-8") as tmp:
                tmp.write(rendered)
                tmp.flush()
                subprocess.run(["plutil", "-lint", tmp.name], check=True)


if __name__ == "__main__":
    unittest.main()
