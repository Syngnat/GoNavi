#!/usr/bin/env python3
import importlib.util
import json
import os
import plistlib
import shutil
import stat
import subprocess
import sys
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

    def test_darwin_dev_signing_wiring_and_fallback_contract(self) -> None:
        dev_app_script = (ROOT / "scripts" / "build-wails3-dev-app.mjs").read_text(encoding="utf-8")
        self.assertIn("codesign-dev-app.sh", dev_app_script)
        self.assertGreater(
            dev_app_script.index("codesign-dev-app.sh"),
            dev_app_script.index("render-darwin-info-plist.py"),
            "build-wails3-dev-app.mjs must sign the .app bundle after rendering Info.plist",
        )

        local_build_script = (ROOT / "scripts" / "build-wails3.mjs").read_text(encoding="utf-8")
        self.assertIn("codesign-dev-app.sh", local_build_script)
        self.assertIn("process.platform === 'darwin'", local_build_script)
        self.assertGreater(
            local_build_script.index("codesign-dev-app.sh"),
            local_build_script.index("ci-build-wails3-release.sh"),
            "build-wails3.mjs must sign build/bin/GoNavi.app after ci-build-wails3-release.sh",
        )

        taskfile = (ROOT / "Taskfile.yml").read_text(encoding="utf-8")
        self.assertIn("codesign-dev-app.sh", taskfile)
        self.assertIn('{{if eq OS "darwin"}} && bash scripts/codesign-dev-app.sh', taskfile)
        self.assertGreater(
            taskfile.index("codesign-dev-app.sh"),
            taskfile.index("ci-build-wails3-release.sh"),
            "Taskfile.yml must sign build/bin/GoNavi.app after ci-build-wails3-release.sh on darwin",
        )

        ci_release_script = (ROOT / "scripts" / "ci-build-wails3-release.sh").read_text(encoding="utf-8")
        self.assertNotIn(
            "codesign-dev-app.sh",
            ci_release_script,
            "ci-build-wails3-release.sh must remain unsigned so CI workflows control release signing",
        )

        codesign_script = (ROOT / "scripts" / "codesign-dev-app.sh").read_text(encoding="utf-8")
        self.assertIn("codesign_bin=${GONAVI_CODESIGN_BIN:-/usr/bin/codesign}", codesign_script)
        self.assertIn('"$codesign_bin" --force --deep --sign - "$target_path"', codesign_script)
        self.assertIn("scripts/create-dev-signing-cert.sh", codesign_script)

        scope_script = ROOT / "tools" / "ci-detect-backend-scope.py"
        for signing_path in (
            "scripts/codesign-dev-app.sh",
            "scripts/build-wails3-dev-app.mjs",
            "scripts/build-wails3.mjs",
            "scripts/ci-build-wails3-release.sh",
            "Taskfile.yml",
        ):
            with self.subTest(scope_path=signing_path):
                proc = subprocess.run(
                    [sys.executable, str(scope_script), "--event", "pull_request", "--format", "json"],
                    input=f"{signing_path}\n",
                    capture_output=True,
                    text=True,
                    check=True,
                )
                scope = json.loads(proc.stdout)
                self.assertEqual(scope["run_platform_sensitive"], "true")

    def test_build_wails3_script_signing_invocation(self) -> None:
        if not shutil.which("node"):
            self.skipTest("node is not installed in PATH")

        with tempfile.TemporaryDirectory() as tmp_str:
            tmp_dir = Path(tmp_str)
            log_path = tmp_dir / "bash-invocations.log"
            fake_bash = tmp_dir / "bash"
            fake_bash.write_text(
                "#!/bin/sh\n"
                f'printf "%s\\n" "$*" >> "{log_path}"\n',
                encoding="utf-8",
            )
            fake_bash.chmod(fake_bash.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)

            env = os.environ.copy()
            env["PATH"] = f"{tmp_dir}:{env.get('PATH', '')}"
            result = subprocess.run(
                ["node", str(ROOT / "scripts" / "build-wails3.mjs"), "--skip-frontend", "--dev"],
                capture_output=True,
                text=True,
                env=env,
                check=False,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            lines = [line for line in log_path.read_text(encoding="utf-8").splitlines() if line.strip()]
            self.assertGreaterEqual(len(lines), 1)
            self.assertTrue(
                lines[0].startswith("scripts/ci-build-wails3-release.sh "),
                f"unexpected first command: {lines}",
            )
            if sys.platform == "darwin":
                self.assertEqual(len(lines), 2, lines)
                self.assertEqual(lines[1], "scripts/codesign-dev-app.sh build/bin/GoNavi.app")
            elif sys.platform.startswith("linux"):
                self.assertEqual(len(lines), 1, lines)
                self.assertFalse(any("codesign-dev-app.sh" in line for line in lines), lines)

    def _create_unsigned_test_app_bundle(self, parent_dir: Path, app_name: str = "GoNavi") -> Path:
        renderer = load_plist_renderer()
        app_dir = parent_dir / f"{app_name}.app"
        macos_dir = app_dir / "Contents" / "MacOS"
        resources_dir = app_dir / "Contents" / "Resources"
        macos_dir.mkdir(parents=True, exist_ok=True)
        resources_dir.mkdir(parents=True, exist_ok=True)

        executable = macos_dir / app_name
        shutil.copyfile("/usr/bin/true", executable)
        executable.chmod(0o755)
        subprocess.run(["/usr/bin/codesign", "--remove-signature", str(executable)], check=True)
        shutil.copyfile(ROOT / "build" / "darwin" / "icon.icns", resources_dir / "iconfile.icns")
        rendered_plist = renderer.render_info_plist(mode="dev", version="1.2.4", app_name=app_name, root=ROOT)
        (app_dir / "Contents" / "Info.plist").write_text(rendered_plist, encoding="utf-8")
        return app_dir

    def _write_fake_security(self, bin_dir: Path, stdout_text: str, exit_code: int = 0) -> None:
        security_bin = bin_dir / "security"
        security_bin.write_text(
            "#!/bin/sh\n"
            "cat <<'EOF'\n"
            f"{stdout_text}"
            "EOF\n"
            f"exit {exit_code}\n",
            encoding="utf-8",
        )
        security_bin.chmod(security_bin.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)

    def _write_fake_codesign(self, bin_dir: Path, args_log: Path) -> Path:
        codesign_bin = bin_dir / "fake-codesign"
        codesign_bin.write_text(
            "#!/bin/sh\n"
            f'log_file="{args_log}"\n'
            ': > "$log_file"\n'
            'for arg in "$@"; do\n'
            '  printf "%s\\n" "$arg" >> "$log_file"\n'
            "done\n"
            "exit 0\n",
            encoding="utf-8",
        )
        codesign_bin.chmod(codesign_bin.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
        return codesign_bin

    def test_codesign_dev_app_behavior(self) -> None:
        script_path = ROOT / "scripts" / "codesign-dev-app.sh"

        with self.subTest("missing_target_arg_exits_2_on_all_platforms"):
            missing = subprocess.run(
                ["sh", str(script_path)],
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(missing.returncode, 2)

        if sys.platform != "darwin":
            result = subprocess.run(
                ["sh", str(script_path), "nonexistent.app"],
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            return

        with tempfile.TemporaryDirectory() as tmp_str:
            tmp_dir = Path(tmp_str)
            fake_bin = tmp_dir / "fake-bin"
            fake_bin.mkdir()

            with self.subTest("non_darwin_uname_exits_0_without_requiring_target"):
                linux_bin = tmp_dir / "linux-bin"
                linux_bin.mkdir()
                fake_uname = linux_bin / "uname"
                fake_uname.write_text("#!/bin/sh\necho Linux\n", encoding="utf-8")
                fake_uname.chmod(fake_uname.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
                env = os.environ.copy()
                env["PATH"] = f"{linux_bin}:{env.get('PATH', '')}"

                result = subprocess.run(
                    ["sh", str(script_path), str(tmp_dir / "DoesNotExist.app")],
                    capture_output=True,
                    text=True,
                    env=env,
                    check=False,
                )
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(result.stdout, "")
                self.assertEqual(result.stderr, "")

            with self.subTest("no_identity_falls_back_to_valid_adhoc_bundle_signature"):
                app_dir = self._create_unsigned_test_app_bundle(tmp_dir / "adhoc-case")
                self._write_fake_security(fake_bin, "     0 valid identities found\n")
                env = os.environ.copy()
                env.pop("GONAVI_MACOS_DEV_SIGNING_IDENTITY", None)
                env["PATH"] = f"{fake_bin}:{env.get('PATH', '')}"

                result = subprocess.run(
                    ["sh", str(script_path), str(app_dir)],
                    capture_output=True,
                    text=True,
                    env=env,
                    check=False,
                )
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn("scripts/create-dev-signing-cert.sh", result.stderr)

                verify = subprocess.run(
                    ["/usr/bin/codesign", "--verify", "--deep", "--strict", "--verbose=4", str(app_dir)],
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertEqual(verify.returncode, 0, verify.stderr)

                inspect = subprocess.run(
                    ["/usr/bin/codesign", "-dvv", str(app_dir)],
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertEqual(inspect.returncode, 0, inspect.stderr)
                self.assertIn("Identifier=com.wails.GoNavi", inspect.stderr)
                self.assertIn("Signature=adhoc", inspect.stderr)
                self.assertNotIn("Info.plist=not bound", inspect.stderr)
                self.assertNotIn("Sealed Resources=none", inspect.stderr)

            with self.subTest("relative_executable_path_signs_enclosing_bundle"):
                case_dir = tmp_dir / "rel-exe-case"
                app_dir = self._create_unsigned_test_app_bundle(case_dir)
                self._write_fake_security(fake_bin, "     0 valid identities found\n")
                env = os.environ.copy()
                env.pop("GONAVI_MACOS_DEV_SIGNING_IDENTITY", None)
                env["PATH"] = f"{fake_bin}:{env.get('PATH', '')}"

                result = subprocess.run(
                    ["sh", str(script_path), "GoNavi.app/Contents/MacOS/GoNavi"],
                    cwd=case_dir,
                    capture_output=True,
                    text=True,
                    env=env,
                    check=False,
                )
                self.assertEqual(result.returncode, 0, result.stderr)

                verify = subprocess.run(
                    ["/usr/bin/codesign", "--verify", "--deep", "--strict", str(app_dir)],
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertEqual(verify.returncode, 0, verify.stderr)

            with self.subTest("duplicate_dev_signing_identity_extracts_first_sha1_hash"):
                app_dir = self._create_unsigned_test_app_bundle(tmp_dir / "dup-hash-case")
                first_hash = "1111111111111111111111111111111111111111"
                second_hash = "2222222222222222222222222222222222222222"
                other_hash = "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB"
                args_log = tmp_dir / "dup-hash-codesign.args"
                fake_codesign = self._write_fake_codesign(fake_bin, args_log)
                self._write_fake_security(
                    fake_bin,
                    f'  1) AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA "Apple Development: Test"\n'
                    f'  2) {other_hash} "GoNavi Dev Signing Extra"\n'
                    f'  3) {first_hash} "GoNavi Dev Signing"\n'
                    f'  4) {second_hash} "GoNavi Dev Signing"\n'
                    "     4 valid identities found\n",
                )
                env = os.environ.copy()
                env.pop("GONAVI_MACOS_DEV_SIGNING_IDENTITY", None)
                env["GONAVI_CODESIGN_BIN"] = str(fake_codesign)
                env["PATH"] = f"{fake_bin}:{env.get('PATH', '')}"

                result = subprocess.run(
                    ["sh", str(script_path), str(app_dir)],
                    capture_output=True,
                    text=True,
                    env=env,
                    check=False,
                )
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn(first_hash, result.stdout)
                self.assertNotIn(other_hash, result.stdout)
                self.assertNotIn(second_hash, result.stdout)
                self.assertEqual(
                    args_log.read_text(encoding="utf-8").splitlines(),
                    ["--force", "--deep", "--sign", first_hash, str(app_dir)],
                )

            with self.subTest("explicit_adhoc_env_override_signs_without_missing_identity_hint"):
                app_dir = self._create_unsigned_test_app_bundle(tmp_dir / "explicit-adhoc-case")
                env = os.environ.copy()
                env["GONAVI_MACOS_DEV_SIGNING_IDENTITY"] = "-"

                result = subprocess.run(
                    ["sh", str(script_path), str(app_dir)],
                    capture_output=True,
                    text=True,
                    env=env,
                    check=False,
                )
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertNotIn("scripts/create-dev-signing-cert.sh", result.stderr)

                verify = subprocess.run(
                    ["/usr/bin/codesign", "--verify", "--deep", "--strict", str(app_dir)],
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertEqual(verify.returncode, 0, verify.stderr)

            with self.subTest("trailing_slashes_and_nested_app_paths_normalize_to_inner_bundle"):
                case_dir = tmp_dir / "norm-case"
                app_dir = self._create_unsigned_test_app_bundle(case_dir / "sub")
                nested_parent = tmp_dir / "Outer.app" / "Contents" / "MacOS" / "workspace"
                nested_app = self._create_unsigned_test_app_bundle(nested_parent)
                env = os.environ.copy()
                env["GONAVI_MACOS_DEV_SIGNING_IDENTITY"] = "-"

                cases = (
                    (f"{app_dir}/", case_dir, app_dir),
                    (f"{app_dir}///", case_dir, app_dir),
                    ("sub/GoNavi.app/Contents/MacOS/GoNavi", case_dir, app_dir),
                    ("sub/GoNavi.app//Contents/MacOS/GoNavi", case_dir, app_dir),
                    (str(nested_app / "Contents" / "MacOS" / "GoNavi"), tmp_dir, nested_app),
                )
                for arg, cwd, expected_bundle in cases:
                    result = subprocess.run(
                        ["sh", str(script_path), arg],
                        cwd=cwd,
                        capture_output=True,
                        text=True,
                        env=env,
                        check=False,
                    )
                    self.assertEqual(result.returncode, 0, f"arg={arg}: {result.stderr}")
                    verify = subprocess.run(
                        ["/usr/bin/codesign", "--verify", "--deep", "--strict", str(expected_bundle)],
                        capture_output=True,
                        text=True,
                        check=False,
                    )
                    self.assertEqual(verify.returncode, 0, f"arg={arg}: {verify.stderr}")

            with self.subTest("xattr_detritus_is_cleared_before_signing"):
                app_dir = self._create_unsigned_test_app_bundle(tmp_dir / "xattr-case")
                icon_path = app_dir / "Contents" / "Resources" / "iconfile.icns"
                subprocess.run(
                    ["xattr", "-wx", "com.apple.FinderInfo", "01" + "00" * 31, str(icon_path)],
                    check=True,
                )
                subprocess.run(
                    ["xattr", "-w", "com.apple.ResourceFork", "dummy-rsrc", str(icon_path)],
                    check=True,
                )
                env = os.environ.copy()
                env["GONAVI_MACOS_DEV_SIGNING_IDENTITY"] = "-"

                result = subprocess.run(
                    ["sh", str(script_path), str(app_dir)],
                    capture_output=True,
                    text=True,
                    env=env,
                    check=False,
                )
                self.assertEqual(result.returncode, 0, result.stderr)
                verify = subprocess.run(
                    ["/usr/bin/codesign", "--verify", "--deep", "--strict", str(app_dir)],
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertEqual(verify.returncode, 0, verify.stderr)

            with self.subTest("whitespace_env_and_failing_security_fall_back_to_adhoc"):
                app_dir = self._create_unsigned_test_app_bundle(tmp_dir / "whitespace-env-case")
                self._write_fake_security(fake_bin, "", exit_code=1)
                env = os.environ.copy()
                env["GONAVI_MACOS_DEV_SIGNING_IDENTITY"] = "   "
                env["PATH"] = f"{fake_bin}:{env.get('PATH', '')}"

                result = subprocess.run(
                    ["sh", str(script_path), str(app_dir)],
                    capture_output=True,
                    text=True,
                    env=env,
                    check=False,
                )
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn("scripts/create-dev-signing-cert.sh", result.stderr)
                verify = subprocess.run(
                    ["/usr/bin/codesign", "--verify", "--deep", "--strict", str(app_dir)],
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertEqual(verify.returncode, 0, verify.stderr)

            with self.subTest("explicit_dev_signing_name_resolves_duplicate_to_sha1_hash"):
                app_dir = self._create_unsigned_test_app_bundle(tmp_dir / "explicit-dup-name-case")
                first_hash = "3333333333333333333333333333333333333333"
                second_hash = "4444444444444444444444444444444444444444"
                args_log = tmp_dir / "explicit-dup-codesign.args"
                fake_codesign = self._write_fake_codesign(fake_bin, args_log)
                self._write_fake_security(
                    fake_bin,
                    f'  1) {first_hash} "GoNavi Dev Signing"\n'
                    f'  2) {second_hash} "GoNavi Dev Signing"\n'
                    "     2 valid identities found\n",
                )
                env = os.environ.copy()
                env["GONAVI_MACOS_DEV_SIGNING_IDENTITY"] = "  GoNavi Dev Signing  "
                env["GONAVI_CODESIGN_BIN"] = str(fake_codesign)
                env["PATH"] = f"{fake_bin}:{env.get('PATH', '')}"

                result = subprocess.run(
                    ["sh", str(script_path), str(app_dir)],
                    capture_output=True,
                    text=True,
                    env=env,
                    check=False,
                )
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn(first_hash, result.stdout)
                self.assertNotIn(second_hash, result.stdout)
                self.assertEqual(
                    args_log.read_text(encoding="utf-8").splitlines(),
                    ["--force", "--deep", "--sign", first_hash, str(app_dir)],
                )

            with self.subTest("nonexistent_target_exits_2"):
                nonexistent = subprocess.run(
                    ["sh", str(script_path), str(tmp_dir / "DoesNotExist.app")],
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertEqual(nonexistent.returncode, 2)


if __name__ == "__main__":
    unittest.main()
