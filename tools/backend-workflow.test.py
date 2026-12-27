#!/usr/bin/env python3
"""Keep Linux Wails test builds on the WebKit ABI installed by CI."""
from pathlib import Path
import json
import re
import shlex
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]


def extract_verify_ci_jq(workflow: str) -> str:
    match = re.search(
        r"(?ms)^  verify_ci:\n.*?jq -r '\n(.*?)\n\s*' <<<\"\$json\"",
        workflow,
    )
    if match is None:
        raise ValueError("missing verify_ci jq filter in release.yml")
    return match.group(1)


def run_jq_raw(expr: str, payload: object) -> str:
    result = subprocess.run(
        ["jq", "-r", expr],
        input=json.dumps(payload),
        text=True,
        capture_output=True,
        check=True,
    )
    return result.stdout.rstrip("\n")


def run_jq_exit(expr: str, payload: object, *extra_args: str) -> int:
    result = subprocess.run(
        ["jq", "-e", *extra_args, expr],
        input=json.dumps(payload),
        text=True,
        capture_output=True,
        check=False,
    )
    return result.returncode


def missing_webkit_tag(workflow: str) -> list[str]:
    blocks: list[str] = []
    for job_name in ("full", "driver-suites"):
        match = re.search(rf"(?ms)^  {job_name}:\n(.*?)(?=^  [\w-]+:|\Z)", workflow)
        if match is not None:
            blocks.append(match.group(1))
    if not blocks:
        raise ValueError("missing full Linux test job")
    violations = []
    for block in blocks:
        for command in re.findall(r"(?m)^\s+run: (go test .+)$", block):
            arguments = shlex.split(command)
            if not any(arg in ("./...", ".", "./internal/app", "./internal/app/") for arg in arguments):
                continue
            tags = []
            for index, argument in enumerate(arguments):
                if argument == "-tags" and index + 1 < len(arguments):
                    tags.extend(arguments[index + 1].replace(",", " ").split())
                elif argument.startswith("-tags="):
                    tags.extend(argument[6:].replace(",", " ").split())
            if "webkit2_41" not in tags:
                violations.append(command)
    return violations


class BackendWorkflowTest(unittest.TestCase):
    def test_clean_frontend_build_job_is_configured(self):
        workflow = (ROOT / ".github/workflows/backend-tests.yml").read_text(encoding="utf-8")
        frontend = re.search(r"(?ms)^  frontend:\n(.*?)(?=^  [\w-]+:|\Z)", workflow)
        self.assertIsNotNone(frontend, "missing clean frontend job")
        block = frontend.group(1)
        self.assertIn("node-version: '24'", block)
        self.assertIn("working-directory: frontend", block)
        self.assertIn("run: npm ci --no-audit --no-fund", block)
        self.assertIn("run: npm run build", block)
        self.assertIn("working-directory: sdk/typescript", block)
        self.assertIn("node ../../frontend/node_modules/typescript/bin/tsc --noEmit -p tsconfig.json", block)
        self.assertIn("--lib ES2022,DOM test/manifest-types.ts", block)
        self.assertIn("node ../../frontend/node_modules/vitest/vitest.mjs run --config vitest.config.mjs", block)
        self.assertIn("npm test -- src/plugins --maxWorkers=2 --minWorkers=1", block)
        self.assertIn("npm test -- src/i18n/keyResolution.test.ts --maxWorkers=1 --minWorkers=1", block)
        self.assertIn("src/i18n/catalog.test.ts", block)
        self.assertIn("src/components/NativeDetachedWindowApp.test.tsx", block)
        self.assertIn("src/components/QueryEditor.results-and-drop.test.tsx", block)
        self.assertIn("src/utils/sqlFormatter/datagripSqlFormatter.test.ts", block)

    def test_star_history_updates_protected_branch_via_pr(self):
        workflow = (ROOT / ".github/workflows/star-history.yml").read_text(encoding="utf-8")
        self.assertIn("actions: write", workflow)
        self.assertIn("contents: write", workflow)
        self.assertIn("pull-requests: write", workflow)
        self.assertIn("STAR_HISTORY_BRANCH: automation/star-history", workflow)
        self.assertIn('git push --force origin "HEAD:$STAR_HISTORY_BRANCH"', workflow)
        self.assertNotRegex(workflow, r"(?m)^\s+git push\s*$")
        self.assertIn("gh pr create", workflow)
        self.assertIn('gh workflow run "Backend Tests"', workflow)

    def test_pr_review_workflow_runs_static_checks_without_model_keys(self):
        workflow = (ROOT / ".github/workflows/pr-review.yml").read_text(encoding="utf-8")
        self.assertIn("go run ./tools/pr-review", workflow)
        for forbidden in (
            "PR_REVIEW_API_KEY",
            "PR_REVIEW_API_BASE",
            "PR_REVIEW_MODEL",
            "PR_REVIEW_API_PROTOCOL",
            "PR_REVIEW_REASONING_EFFORT",
            "GROQ_API_KEY",
            "GEMINI_API_KEY",
            "OPENROUTER_API_KEY",
        ):
            self.assertNotIn(forbidden, workflow)

    def test_marketplace_contract_and_plugin_races_are_configured(self):
        workflow = (ROOT / ".github/workflows/backend-tests.yml").read_text(encoding="utf-8")
        block = re.search(r"(?ms)^  marketplace-contract:\n(.*?)(?=^  [\w-]+:|\Z)", workflow)
        self.assertIsNotNone(block)
        self.assertIn("go test -race ./internal/plugin ./internal/pluginmarket -count=1 -timeout=10m", block.group(1))
        self.assertNotIn("./internal/market", block.group(1))
        self.assertNotIn("postgres:", block.group(1))
        self.assertIn("go test -race ./internal/db -run '^TestPluginDatabase'", block.group(1))
        self.assertIn("go test -race ./internal/ai/provider -run '^TestPlugin'", block.group(1))
        self.assertIn("go test -race ./internal/dataexport -run '^TestPlugin'", block.group(1))
        self.assertIn("go test ./internal/db ./internal/app ./internal/mcpserver ./internal/ai/provider ./internal/ai/service ./internal/dataexport -run '^TestPlugin'", workflow)

    def test_windows_msi_lifecycle_job_is_configured(self):
        workflow = (ROOT / ".github/workflows/backend-tests.yml").read_text(encoding="utf-8")
        block = re.search(r"(?ms)^  windows-msi-lifecycle:\n(.*?)(?=^  [\w-]+:|\Z)", workflow)
        self.assertIsNotNone(block, "missing Windows MSI lifecycle job")
        assert block is not None
        job = block.group(1)
        self.assertIn("runs-on: windows-latest", job)
        self.assertIn("Copy-Item -LiteralPath \"tools\\stub-dist.tar.br\" -Destination \"frontend\\dist.tar.br\" -Force", job)
        self.assertIn("go build -tags wails3 -trimpath -ldflags=\"-s -w\" -o $output ./cmd/wails3app", job)
        self.assertIn("dotnet tool install wix --tool-path $wixTools --version $wixVersion", job)
        self.assertIn("WixToolset.UI.wixext/$wixVersion", job)
        self.assertIn("tools/windows-msi-lifecycle/run.ps1", job)
        self.assertIn("powershell.exe -NoProfile -ExecutionPolicy Bypass", job)
        self.assertIn("      - windows-msi-lifecycle", workflow)
        self.assertIn('.["windows-msi-lifecycle"].result == "success"', workflow)

    def test_app_and_root_builds_select_installed_webkit(self):
        workflow = (ROOT / ".github/workflows/backend-tests.yml").read_text(encoding="utf-8")
        self.assertEqual(missing_webkit_tag(workflow), [], "Linux app/root tests must select webkit2_41")

    def test_hive_protocol_suite_is_portable_and_not_hidden_by_lite_build(self):
        workflow = (ROOT / ".github/workflows/backend-tests.yml").read_text(encoding="utf-8")
        self.assertIn("go test -tags gonavi_hive_driver ./internal/db/ ./internal/hivesql/ ./cmd/optional-driver-agent/ -count=1", workflow)
        self.assertIn("go test -tags gonavi_hive_driver ./internal/db/ ./internal/hivesql/ ./cmd/optional-driver-agent/ -run Hive", workflow)
        self.assertIn("run: npm test -- src/utils/hive", workflow)

    def test_detects_driver_command_even_with_narrow_test_filter(self):
        workflow = "  full:\n    run: go test -tags gonavi_duckdb_driver ./internal/app/ -run DuckDB\n"
        self.assertEqual(len(missing_webkit_tag(workflow)), 1)
        self.assertEqual(missing_webkit_tag(workflow.replace("gonavi_duckdb_driver", "webkit2_41,gonavi_duckdb_driver")), [])

    def test_other_platform_jobs_are_outside_linux_policy(self):
        workflow = "  full:\n    run: go test -tags=webkit2_41 ./...\n  platform-sensitive:\n    run: go test ./internal/app/\n"
        self.assertEqual(missing_webkit_tag(workflow), [])

    def test_backend_gate_requires_full_frontend_suite_on_release_push(self):
        workflow = (ROOT / ".github/workflows/backend-tests.yml").read_text(encoding="utf-8")
        match = re.search(
            r"(?ms)^  gate:\n.*?jq -e \\\n.*?--arg run_platform_sensitive \"\$RUN_PLATFORM_SENSITIVE\" '\n(.*?)\n\s*' <<<\"\$NEEDS_JSON\"",
            workflow,
        )
        self.assertIsNotNone(match, "missing gate jq check with scope args")
        assert match is not None
        expr = match.group(1)

        base_needs = {
            "changes": {"result": "success"},
            "frontend": {"result": "success"},
            "full": {"result": "success"},
            "driver-suites": {"result": "success"},
            "marketplace-contract": {"result": "success"},
            "platform-sensitive": {"result": "success"},
            "windows-msi-lifecycle": {"result": "success"},
            "frontend-full": {"result": "skipped"},
        }

        def run_gate(needs: dict, *, release_push: str = "false", is_pr: str = "false", run_msi: str = "true", run_platform: str = "true") -> int:
            return run_jq_exit(
                expr,
                needs,
                "--arg", "release_push", release_push,
                "--arg", "is_pr", is_pr,
                "--arg", "run_windows_msi", run_msi,
                "--arg", "run_platform_sensitive", run_platform,
            )

        # Release push (main / release/**) requires frontend-full to succeed.
        self.assertNotEqual(run_gate(base_needs, release_push="true"), 0)
        self.assertEqual(run_gate(base_needs, release_push="false"), 0)
        self.assertEqual(run_gate({**base_needs, "frontend-full": {"result": "success"}}, release_push="true"), 0)

        # Non-PR pushes/schedules must NEVER accept skipped windows-msi-lifecycle or platform-sensitive.
        self.assertNotEqual(run_gate({**base_needs, "windows-msi-lifecycle": {"result": "skipped"}}, is_pr="false", run_msi="false"), 0)
        self.assertNotEqual(run_gate({**base_needs, "platform-sensitive": {"result": "skipped"}}, is_pr="false", run_platform="false"), 0)

        # PRs may skip heavy jobs ONLY when scope detector explicitly marked them false.
        self.assertEqual(run_gate({**base_needs, "windows-msi-lifecycle": {"result": "skipped"}}, is_pr="true", run_msi="false"), 0)
        self.assertNotEqual(run_gate({**base_needs, "windows-msi-lifecycle": {"result": "skipped"}}, is_pr="true", run_msi="true"), 0)
        self.assertNotEqual(run_gate({**base_needs, "windows-msi-lifecycle": {"result": "skipped"}}, is_pr="true", run_msi=""), 0)
        self.assertEqual(run_gate({**base_needs, "platform-sensitive": {"result": "skipped"}}, is_pr="true", run_platform="false"), 0)
        self.assertNotEqual(run_gate({**base_needs, "platform-sensitive": {"result": "skipped"}}, is_pr="true", run_platform="true"), 0)
        self.assertNotEqual(run_gate({**base_needs, "changes": {"result": "failure"}}, is_pr="true", run_msi="false"), 0)

    def test_release_verify_ci_requires_non_skipped_full_frontend_suite(self):
        workflow = (ROOT / ".github/workflows/release.yml").read_text(encoding="utf-8")
        verify_block = re.search(r"(?ms)^  verify_ci:\n(.*?)(?=^  [\w-]+:|\Z)", workflow)
        self.assertIsNotNone(verify_block, "missing verify_ci job in release.yml")
        assert verify_block is not None
        expr = extract_verify_ci_jq(workflow)

        # Case A (v1.2.7 / PR #1698 race): PR run on same SHA skips frontend-full
        # and finishes CI Gate first while main push frontend-full is still running.
        race_payload = {
            "check_runs": [
                {
                    "id": 210,
                    "name": "CI Gate",
                    "check_suite": {"id": 2},
                    "status": "completed",
                    "conclusion": "success",
                    "started_at": "2026-12-13T15:03:14Z",
                },
                {
                    "id": 200,
                    "name": "Full frontend suite",
                    "check_suite": {"id": 2},
                    "status": "completed",
                    "conclusion": "skipped",
                    "started_at": "2026-12-13T14:56:30Z",
                },
                {
                    "id": 100,
                    "name": "Full frontend suite",
                    "check_suite": {"id": 1},
                    "status": "in_progress",
                    "conclusion": None,
                    "started_at": "2026-12-13T14:47:53Z",
                },
            ]
        }
        self.assertEqual(run_jq_raw(expr, race_payload), "in_progress\t")

        # Case B: main push failed frontend-full, then a later PR on the same SHA
        # produced a passing CI Gate with frontend-full skipped.
        overwrite_payload = {
            "check_runs": [
                {
                    "id": 100,
                    "name": "Full frontend suite",
                    "check_suite": {"id": 1},
                    "status": "completed",
                    "conclusion": "failure",
                    "started_at": "2026-12-13T14:47:53Z",
                },
                {
                    "id": 110,
                    "name": "CI Gate",
                    "check_suite": {"id": 1},
                    "status": "completed",
                    "conclusion": "failure",
                    "started_at": "2026-12-13T15:02:00Z",
                },
                {
                    "id": 200,
                    "name": "Full frontend suite",
                    "check_suite": {"id": 2},
                    "status": "completed",
                    "conclusion": "skipped",
                    "started_at": "2026-12-13T15:04:00Z",
                },
                {
                    "id": 210,
                    "name": "CI Gate",
                    "check_suite": {"id": 2},
                    "status": "completed",
                    "conclusion": "success",
                    "started_at": "2026-12-13T15:10:00Z",
                },
            ]
        }
        self.assertEqual(run_jq_raw(expr, overwrite_payload), "completed\tfailure")

        # Case C: only a skipped-frontend-full suite exists (e.g. dev push or PR).
        skipped_only_payload = {
            "check_runs": [
                {
                    "id": 100,
                    "name": "Full frontend suite",
                    "check_suite": {"id": 1},
                    "status": "completed",
                    "conclusion": "skipped",
                    "started_at": "2026-12-21T09:38:00Z",
                },
                {
                    "id": 110,
                    "name": "CI Gate",
                    "check_suite": {"id": 1},
                    "status": "completed",
                    "conclusion": "success",
                    "started_at": "2026-12-21T09:54:08Z",
                },
            ]
        }
        self.assertEqual(run_jq_raw(expr, skipped_only_payload), "missing\t")

        # Case D: paginated response where main push succeeded alongside a later PR suite.
        self.assertIn("gh api --paginate --slurp", verify_block.group(1))
        paginated_pass_payload = [
            {
                "check_runs": [
                    {
                        "id": 210,
                        "name": "CI Gate",
                        "check_suite": {"id": 2},
                        "status": "completed",
                        "conclusion": "success",
                        "started_at": "2026-12-13T15:10:00Z",
                    },
                    {
                        "id": 110,
                        "name": "CI Gate",
                        "check_suite": {"id": 1},
                        "status": "completed",
                        "conclusion": "success",
                        "started_at": "2026-12-13T15:02:00Z",
                    },
                ]
            },
            {
                "check_runs": [
                    {
                        "id": 200,
                        "name": "Full frontend suite",
                        "check_suite": {"id": 2},
                        "status": "completed",
                        "conclusion": "skipped",
                        "started_at": "2026-12-13T15:04:00Z",
                    },
                    {
                        "id": 100,
                        "name": "Full frontend suite",
                        "check_suite": {"id": 1},
                        "status": "completed",
                        "conclusion": "success",
                        "started_at": "2026-12-13T14:47:53Z",
                    },
                ]
            },
        ]
        self.assertEqual(run_jq_raw(expr, paginated_pass_payload), "completed\tsuccess")

        # Case E: in-place rerun of failed Full frontend suite must wait, not fail on old CI Gate.
        in_place_rerun_payload = {
            "check_runs": [
                {
                    "id": 100,
                    "name": "Full frontend suite",
                    "check_suite": {"id": 1},
                    "status": "completed",
                    "conclusion": "failure",
                    "started_at": "2026-12-13T14:47:53Z",
                },
                {
                    "id": 110,
                    "name": "CI Gate",
                    "check_suite": {"id": 1},
                    "status": "completed",
                    "conclusion": "failure",
                    "started_at": "2026-12-13T15:02:00Z",
                },
                {
                    "id": 200,
                    "name": "Full frontend suite",
                    "check_suite": {"id": 1},
                    "status": "in_progress",
                    "conclusion": None,
                    "started_at": "2026-12-13T15:12:00Z",
                },
            ]
        }
        self.assertEqual(run_jq_raw(expr, in_place_rerun_payload), "in_progress\t")

        # Case F: defense-in-depth if CI Gate reported success despite failed Full frontend suite.
        inconsistent_payload = {
            "check_runs": [
                {
                    "id": 100,
                    "name": "Full frontend suite",
                    "check_suite": {"id": 1},
                    "status": "completed",
                    "conclusion": "failure",
                    "started_at": "2026-12-13T14:47:53Z",
                },
                {
                    "id": 110,
                    "name": "CI Gate",
                    "check_suite": {"id": 1},
                    "status": "completed",
                    "conclusion": "success",
                    "started_at": "2026-12-13T15:02:00Z",
                },
            ]
        }
        self.assertEqual(run_jq_raw(expr, inconsistent_payload), "completed\tfailure")

    def test_frontend_build_node_modules_cache_key_matches_node_version(self):
        for rel_path in (".github/workflows/release.yml", ".github/workflows/dev-build.yml"):
            workflow = (ROOT / rel_path).read_text(encoding="utf-8")
            frontend = re.search(r"(?ms)^  frontend:\n(.*?)(?=^  [\w-]+:|\Z)", workflow)
            self.assertIsNotNone(frontend, f"missing frontend job in {rel_path}")
            assert frontend is not None
            block = frontend.group(1)
            version_match = re.search(r"node-version:\s*'(\d+)'", block)
            self.assertIsNotNone(version_match, f"missing Setup Node version in {rel_path}")
            assert version_match is not None
            node_major = version_match.group(1)
            cache_match = re.search(
                r"(?ms)- name: Cache frontend node_modules\n.*?key:\s*([^\n]+)",
                block,
            )
            self.assertIsNotNone(cache_match, f"missing node_modules cache key in {rel_path}")
            assert cache_match is not None
            self.assertIn(
                f"-node{node_major}-frontend-",
                cache_match.group(1),
                f"{rel_path} caches frontend/node_modules with stale key {cache_match.group(1)!r} while Setup Node uses {node_major}",
            )

    def test_backend_tests_scopes_heavy_pr_jobs_and_avoids_congested_macos_arm64(self):
        workflow = (ROOT / ".github/workflows/backend-tests.yml").read_text(encoding="utf-8")
        changes = re.search(r"(?ms)^  changes:\n(.*?)(?=^  [\w-]+:|\Z)", workflow)
        self.assertIsNotNone(changes, "missing changes job in backend-tests.yml")
        assert changes is not None
        self.assertIn("tools/ci-detect-backend-scope.py", changes.group(1))
        self.assertIn("run_windows_msi", changes.group(1))
        self.assertIn("run_platform_sensitive", changes.group(1))

        platform = re.search(r"(?ms)^  platform-sensitive:\n(.*?)(?=^  [\w-]+:|\Z)", workflow)
        self.assertIsNotNone(platform, "missing platform-sensitive job")
        assert platform is not None
        self.assertIn("macos-15-intel", platform.group(1))
        self.assertNotIn("macos-latest", platform.group(1))
        self.assertIn("timeout-minutes: 25", platform.group(1))
        self.assertIn("needs.changes.outputs.run_platform_sensitive == 'true'", platform.group(1))

        msi = re.search(r"(?ms)^  windows-msi-lifecycle:\n(.*?)(?=^  [\w-]+:|\Z)", workflow)
        self.assertIsNotNone(msi, "missing windows-msi-lifecycle job")
        assert msi is not None
        self.assertIn("timeout-minutes: 15", msi.group(1))
        self.assertIn("needs.changes.outputs.run_windows_msi == 'true'", msi.group(1))

    def test_release_and_dev_build_split_macos_runners_off_macos_latest(self):
        for rel_path in (".github/workflows/dev-build.yml", ".github/workflows/release.yml"):
            workflow = (ROOT / rel_path).read_text(encoding="utf-8")
            build = re.search(r"(?ms)^  build:\n(.*?)(?=^  [\w-]+:|\Z)", workflow)
            self.assertIsNotNone(build, f"missing build job in {rel_path}")
            assert build is not None
            block = build.group(1)
            self.assertIn("timeout-minutes: 60", block)
            self.assertRegex(block, r"- os:\s*macos-15-intel\s*\n\s*platform:\s*darwin/amd64")
            self.assertRegex(block, r"- os:\s*macos-15\s*\n\s*platform:\s*darwin/arm64")
            self.assertNotIn("os: macos-latest", block)

    def test_detect_backend_scope_script_rules(self):
        script = ROOT / "tools" / "ci-detect-backend-scope.py"
        self.assertTrue(script.is_file(), f"missing scope detector script: {script}")

        def detect(event: str, files: list[str] | None) -> dict[str, str]:
            cmd = ["python3", str(script), "--event", event, "--format", "json"]
            if files is None:
                cmd.append("--fail-open")
            proc = subprocess.run(
                cmd,
                input="\n".join(files or []),
                text=True,
                capture_output=True,
                check=True,
            )
            return json.loads(proc.stdout)

        # Non-PR events must always run both heavy jobs.
        self.assertEqual(detect("push", ["README.md"]), {"run_windows_msi": "true", "run_platform_sensitive": "true"})
        self.assertEqual(detect("schedule", []), {"run_windows_msi": "true", "run_platform_sensitive": "true"})
        self.assertEqual(detect("workflow_dispatch", []), {"run_windows_msi": "true", "run_platform_sensitive": "true"})

        # Empty diff or explicit fail-open on PR must fail open (run both).
        self.assertEqual(detect("pull_request", []), {"run_windows_msi": "true", "run_platform_sensitive": "true"})
        self.assertEqual(detect("pull_request", None), {"run_windows_msi": "true", "run_platform_sensitive": "true"})

        # Pure frontend/docs PRs skip both Windows MSI lifecycle and platform-sensitive matrix.
        self.assertEqual(
            detect("pull_request", ["frontend/src/components/QueryEditor.tsx", "docs/subsystems/query-editor.md"]),
            {"run_windows_msi": "false", "run_platform_sensitive": "false"},
        )

        # Typical backend DB/session PR runs platform-sensitive but skips Windows MSI lifecycle.
        self.assertEqual(
            detect("pull_request", ["internal/db/session_rows.go", "frontend/src/components/sessionWorkbench/SessionWorkbench.tsx"]),
            {"run_windows_msi": "false", "run_platform_sensitive": "true"},
        )

        # Windows installer / desktop startup / go.mod / workflow changes run both.
        for critical_path in (
            "build/windows/installer.wxs",
            "build/windows/apply-brand-icon.ps1",
            "tools/windows-msi-lifecycle/run.ps1",
            "cmd/wails3app/main.go",
            "internal/app/windows_installer_brand_icon_mode_windows.go",
            "internal/fileassoc/register_windows.go",
            ".github/workflows/backend-tests.yml",
            "go.mod",
        ):
            with self.subTest(path=critical_path):
                self.assertEqual(
                    detect("pull_request", [critical_path]),
                    {"run_windows_msi": "true", "run_platform_sensitive": "true"},
                )


if __name__ == "__main__":
    unittest.main()
