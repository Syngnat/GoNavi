#!/usr/bin/env python3
"""Render macOS Info.plist for Wails v3 release and dev builds.

Keeps build/darwin/Info.plist as the base template, reads fileAssociations from
build/config.yml, attaches explicit UTI declarations for known file types, and
validates the generated XML with plistlib before writing.
"""

from __future__ import annotations

import argparse
from html import escape
from pathlib import Path
import plistlib
import re
import sys

ROOT = Path(__file__).resolve().parents[1]

# Explicit UTI metadata per extension so unknown future associations do not
# blindly synthesize invalid public.<ext> UTI identifiers.
KNOWN_FILE_UTIS = {
    "sql": {
        "identifier": "public.sql",
        "conforms_to": ["public.source-code", "public.plain-text"],
        "mime_types": ["application/sql", "text/x-sql"],
    },
}


def strip_wails_template_blocks(template: str) -> str:
    depth = 0
    parts: list[str] = []
    for token in re.split(r"({{.*?}})", template):
        if token.startswith("{{if ") or token.startswith("{{range "):
            depth += 1
            continue
        if token == "{{end}}":
            depth = max(0, depth - 1)
            continue
        if depth == 0:
            parts.append(token)
    return "".join(parts)


def parse_file_associations(config_path: Path) -> list[dict[str, str]]:
    lines = config_path.read_text(encoding="utf-8").splitlines()
    associations: list[dict[str, str]] = []
    in_section = False
    current: dict[str, str] | None = None

    for raw_line in lines:
        stripped = raw_line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if not raw_line.startswith((" ", "\t")):
            if in_section:
                break
            if stripped == "fileAssociations:":
                in_section = True
            continue
        if not in_section:
            continue
        if stripped.startswith("- "):
            if current:
                associations.append(current)
            current = {}
            stripped = stripped[2:].strip()
        if current is None or ":" not in stripped:
            continue
        key, value = stripped.split(":", 1)
        cleaned = value.strip()
        if len(cleaned) >= 2 and cleaned[0] == cleaned[-1] and cleaned[0] in ("'", '"'):
            cleaned = cleaned[1:-1]
        current[key.strip()] = cleaned

    if current:
        associations.append(current)
    return associations


def format_document_types_xml(associations: list[dict[str, str]]) -> str:
    if not associations:
        return ""

    lines = [
        "        <key>CFBundleDocumentTypes</key>",
        "        <array>",
    ]
    uti_dicts: list[list[str]] = []

    for assoc in associations:
        ext = assoc.get("ext", "").strip()
        if not ext:
            continue
        name = assoc.get("name", ext.upper()).strip()
        role = assoc.get("role", "Editor").strip()
        icon_name = assoc.get("iconName", "").strip()
        uti = KNOWN_FILE_UTIS.get(ext.lower())

        lines.extend([
            "          <dict>",
            "            <key>CFBundleTypeExtensions</key>",
            "            <array>",
            f"              <string>{escape(ext, quote=False)}</string>",
            "            </array>",
            "            <key>CFBundleTypeName</key>",
            f"            <string>{escape(name, quote=False)}</string>",
            "            <key>CFBundleTypeRole</key>",
            f"            <string>{escape(role, quote=False)}</string>",
        ])
        if icon_name:
            lines.extend([
                "            <key>CFBundleTypeIconFile</key>",
                f"            <string>{escape(icon_name, quote=False)}</string>",
            ])
        if uti is not None:
            lines.extend([
                "            <key>LSHandlerRank</key>",
                "            <string>Alternate</string>",
                "            <key>LSItemContentTypes</key>",
                "            <array>",
                f"              <string>{escape(uti['identifier'], quote=False)}</string>",
                "            </array>",
            ])
            uti_entry = [
                "          <dict>",
                "            <key>UTTypeConformsTo</key>",
                "            <array>",
            ]
            for parent in uti["conforms_to"]:
                uti_entry.append(f"              <string>{escape(parent, quote=False)}</string>")
            uti_entry.extend([
                "            </array>",
                "            <key>UTTypeDescription</key>",
                f"            <string>{escape(name, quote=False)}</string>",
                "            <key>UTTypeIdentifier</key>",
                f"            <string>{escape(uti['identifier'], quote=False)}</string>",
                "            <key>UTTypeTagSpecification</key>",
                "            <dict>",
                "              <key>public.filename-extension</key>",
                "              <array>",
                f"                <string>{escape(ext, quote=False)}</string>",
                "              </array>",
                "              <key>public.mime-type</key>",
                "              <array>",
            ])
            for mime in uti["mime_types"]:
                uti_entry.append(f"                <string>{escape(mime, quote=False)}</string>")
            uti_entry.extend([
                "              </array>",
                "            </dict>",
                "          </dict>",
            ])
            uti_dicts.append(uti_entry)
        lines.append("          </dict>")

    lines.append("        </array>")
    if uti_dicts:
        lines.extend([
            "        <key>UTImportedTypeDeclarations</key>",
            "        <array>",
        ])
        for entry in uti_dicts:
            lines.extend(entry)
        lines.append("        </array>")
    return "\n".join(lines) + "\n"


def render_info_plist(
    mode: str,
    version: str,
    app_name: str = "GoNavi",
    root: Path = ROOT,
) -> str:
    if mode not in ("release", "dev"):
        raise ValueError(f"unsupported render mode: {mode}")

    template = (root / "build" / "darwin" / "Info.plist").read_text(encoding="utf-8")
    rendered = strip_wails_template_blocks(template)
    for token, value in {
        "{{.Info.ProductName}}": app_name,
        "{{.OutputFilename}}": app_name,
        "{{.Name}}": app_name,
        "{{.Info.ProductVersion}}": version,
        "{{.Info.Comments}}": "GoNavi is licensed under the Apache License, Version 2.0.",
        "{{.Info.Copyright}}": "Copyright 2026 Syngnat",
    }.items():
        rendered = rendered.replace(token, escape(value, quote=False))

    if "<string>com.wails.GoNavi</string>" not in rendered:
        raise ValueError("rendered Info.plist must keep bundle identifier com.wails.GoNavi")

    extras = ""
    # Release builds own the gonavi:// URL scheme; dev builds omit CFBundleURLTypes
    # so local debugging never hijacks the production deep-link handler.
    if mode == "release":
        extras += (
            "        <key>CFBundleURLTypes</key>\n"
            "        <array>\n"
            "          <dict>\n"
            "            <key>CFBundleURLName</key>\n"
            "            <string>com.wails.GoNavi</string>\n"
            "            <key>CFBundleURLSchemes</key>\n"
            "            <array>\n"
            "              <string>gonavi</string>\n"
            "            </array>\n"
            "            <key>CFBundleTypeRole</key>\n"
            "            <string>Viewer</string>\n"
            "          </dict>\n"
            "        </array>\n"
        )
    extras += format_document_types_xml(parse_file_associations(root / "build" / "config.yml"))

    anchor = "    </dict>\n</plist>"
    if anchor not in rendered:
        raise ValueError("could not locate closing plist dict anchor in build/darwin/Info.plist")
    rendered = rendered.replace(anchor, extras + anchor, 1)

    plistlib.loads(rendered.encode("utf-8"), fmt=plistlib.FMT_XML)
    return rendered


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Render macOS Info.plist for Wails v3 builds.")
    parser.add_argument("--mode", required=True, choices=("release", "dev"))
    parser.add_argument("--version", required=True)
    parser.add_argument("--app-name", default="GoNavi")
    parser.add_argument("--output", default="")
    args = parser.parse_args(argv)

    content = render_info_plist(mode=args.mode, version=args.version, app_name=args.app_name)
    if args.output:
        output_path = Path(args.output)
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_text(content, encoding="utf-8")
    else:
        sys.stdout.write(content)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
