#!/usr/bin/env python3

import importlib.util
import io
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stderr
from unittest import mock


ROOT = pathlib.Path(__file__).resolve().parents[1]
MODULE_PATH = pathlib.Path(__file__).with_name("generate-release-notes.py")
SPEC = importlib.util.spec_from_file_location("generate_release_notes", MODULE_PATH)
MODULE = importlib.util.module_from_spec(SPEC)
assert SPEC.loader is not None
sys.modules[SPEC.name] = MODULE
SPEC.loader.exec_module(MODULE)


class GenerateReleaseNotesTests(unittest.TestCase):
    def test_resolves_previous_release_tag_even_when_history_is_not_linear(self) -> None:
        with mock.patch.object(
            MODULE,
            "run_git",
            return_value="v1.2.0\nv1.1.0\nv1.0.0\nv0.9.0\n",
        ):
            self.assertEqual(MODULE.resolve_previous_tag("v1.1.0"), "v1.0.0")

    def test_release_notes_range_override_is_valid_and_preserves_v095_changes(self) -> None:
        override_path = ROOT / ".github" / "release-notes-ranges.json"
        overrides = json.loads(override_path.read_text(encoding="utf-8"))

        self.assertEqual(overrides["v0.9.6"]["previousTag"], "v0.9.4")

    def test_warns_when_release_tags_have_diverged(self) -> None:
        error = subprocess.CalledProcessError(1, ["git", "merge-base"])
        stderr = io.StringIO()
        with mock.patch.object(MODULE, "run_git", side_effect=error), redirect_stderr(stderr):
            MODULE.warn_if_release_history_diverged("v1.0.0", "v1.1.0")

        self.assertIn("v1.0.0 is not an ancestor of v1.1.0", stderr.getvalue())

    def test_renders_external_contributor_mentions_without_tagging_owner_or_bots(self) -> None:
        external_sha = "a" * 40
        owner_sha = "b" * 40
        bot_sha = "c" * 40
        body = MODULE.render_release_notes(
            commits=[
                MODULE.Commit(external_sha, "✨ feat(export): add contributor notes", "Outside", "outside@example.test"),
                MODULE.Commit(owner_sha, "🐛 fix(release): keep owner entry", "Syngnat", "owner@example.test"),
                MODULE.Commit(bot_sha, "🔧 chore(deps): update action", "Bot", "bot@example.test"),
            ],
            attributions={
                external_sha: "OutsideUser",
                owner_sha: "Syngnat",
                bot_sha: "dependabot[bot]",
            },
            repository="Syngnat/GoNavi",
            tag="v1.1.0",
            previous_tag="v1.0.0",
            repository_url="https://github.com/Syngnat/GoNavi",
        )

        self.assertIn(
            "- ✨ feat(export): add contributor notes (contributed by **@OutsideUser**)",
            body,
        )
        self.assertIn("- 🐛 fix(release): keep owner entry", body)
        self.assertNotIn("keep owner entry (contributed by", body)
        self.assertNotIn("dependabot[bot]", body)
        self.assertEqual(body.count("**@OutsideUser**"), 1)
        self.assertTrue(body.startswith(MODULE.HUALONG_SPONSOR_NOTICE))
        self.assertIn("華龍AI算力", body)
        self.assertIn("2027 元旦充值送好礼", body)
        self.assertIn("2027 年 1 月 1 日（周五）22:00", body)
        self.assertIn("200 元送 20.27 元", body)
        self.assertIn("220.27 元", body)
        self.assertIn("2000 元送 202.7 元", body)
        self.assertIn("2202.7 元", body)
        self.assertIn("每人限参与一单", body)
        self.assertIn("私聊管理员转账充值", body)
        self.assertIn("网站自行充值不参与本次活动", body)
        self.assertIn("农历正月初八", body)
        self.assertNotIn("双十二充值福利活动", body)
        self.assertNotIn("2026 年 12 月 9 日（星期三）至 12 月 12 日（星期六）", body)
        self.assertNotIn("100 元送 12.12 元", body)
        self.assertNotIn("1000 元送 121.2 元", body)
        self.assertNotIn("每位客户最多参与两单", body)
        self.assertNotIn("联系群内管理员", body)
        self.assertNotIn("转账方式充值", body)
        self.assertNotIn("网站充值不参与本次活动", body)
        self.assertNotIn("本次活动无返利", body)
        self.assertNotIn("双十一充值狂欢", body)
        self.assertNotIn("$100 送 $11.11", body)
        self.assertNotIn("$1000 送 $111.1", body)
        self.assertNotIn("每位用户限 1 次", body)
        self.assertNotIn("GatewaySentry VPS", body)
        self.assertNotIn("zqhaic", body)
        self.assertNotIn("11 月 11 日全天有效", body)
        self.assertNotIn("国模百亿补贴", body)
        self.assertNotIn("DeepSeek、GLM", body)
        self.assertNotIn("0.8 折", body)
        self.assertNotIn("不足一折", body)
        self.assertNotIn("[注册链接]", body)
        self.assertNotIn("感恩回馈老用户", body)
        self.assertNotIn("vmiss", body)
        self.assertNotIn("2027-05-16", body)
        self.assertNotIn("[活动入口]", body)
        self.assertNotIn("3.8折", body)
        self.assertNotIn("1.9折", body)
        self.assertNotIn("充88得100", body)
        self.assertNotIn("GONAVI&HUALONG", body)
        self.assertNotIn("https://api.hualong.online/", body)

    def test_empty_commit_list_still_keeps_sponsor_notice(self) -> None:
        body = MODULE.render_release_notes(
            commits=[],
            attributions={},
            repository="Syngnat/GoNavi",
            tag="v1.1.0",
            previous_tag="",
            repository_url="https://github.com/Syngnat/GoNavi",
        )

        self.assertEqual(
            body,
            MODULE.render_sponsor_notice() + "\n\n暂无提交记录。\n",
        )
        self.assertIn(MODULE.HUALONG_SPONSOR_NOTICE, body)
        self.assertIn(MODULE.A6API_SPONSOR_NOTICE, body)

    def test_prefers_merged_pull_request_author_for_commit_attribution(self) -> None:
        pulls = [
            {
                "number": 600,
                "merged_at": "2026-07-17T13:49:59Z",
                "user": {"login": "OutsideUser"},
                "base": {"repo": {"full_name": "Syngnat/GoNavi"}},
            },
            {
                "number": 666,
                "merged_at": "2026-07-18T13:49:59Z",
                "user": {"login": "Syngnat"},
                "base": {"repo": {"full_name": "Syngnat/GoNavi"}},
            }
        ]
        commit_payload = {"author": {"login": "Syngnat"}}

        login = MODULE.resolve_contributor_login(
            pulls=pulls,
            commit_payload=commit_payload,
            author_email="owner@example.test",
            repository="Syngnat/GoNavi",
        )

        self.assertEqual(login, "OutsideUser")

    def test_api_outage_uses_noreply_fallback_and_opens_the_circuit(self) -> None:
        class UnavailableClient:
            available = True
            calls = 0

            def get_json(self, _path: str):
                self.calls += 1
                self.available = False
                raise MODULE.GitHubUnavailableError("offline")

        client = UnavailableClient()
        commit = MODULE.Commit(
            "d" * 40,
            "✨ feat(release): external contribution (#666)",
            "Outside User",
            "123+OutsideUser@users.noreply.github.com",
        )
        with redirect_stderr(io.StringIO()):
            login = MODULE.fetch_commit_attribution(
                client=client,
                repository="Syngnat/GoNavi",
                commit=commit,
            )

        self.assertEqual(login, "OutsideUser")
        self.assertEqual(client.calls, 1)

    def test_commit_api_login_wins_over_historical_noreply_login(self) -> None:
        class RecordingClient:
            available = True
            paths: list[str] = []

            def get_json(self, path: str):
                self.paths.append(path)
                if path.endswith("/pulls"):
                    return []
                return {"author": {"login": "CurrentLogin"}}

        client = RecordingClient()
        commit = MODULE.Commit(
            "f" * 40,
            "🐛 fix(release): preserve current login",
            "Old Login",
            "123+OldLogin@users.noreply.github.com",
        )
        login = MODULE.fetch_commit_attribution(
            client=client,
            repository="Syngnat/GoNavi",
            commit=commit,
        )

        self.assertEqual(login, "CurrentLogin")
        self.assertEqual(len(client.paths), 2)

    def test_real_client_opens_circuit_for_incomplete_http_response(self) -> None:
        client = MODULE.GitHubClient(token="test-token")
        incomplete = MODULE.http.client.IncompleteRead(b"", 1)
        with mock.patch.object(
            MODULE.urllib.request,
            "urlopen",
            side_effect=incomplete,
        ) as urlopen, mock.patch.object(MODULE.time, "sleep"):
            with self.assertRaises(MODULE.GitHubUnavailableError):
                client.get_json("repos/Syngnat/GoNavi/commits/deadbeef")
            with self.assertRaises(MODULE.GitHubUnavailableError):
                client.get_json("repos/Syngnat/GoNavi/commits/deadbeef")

        self.assertFalse(client.available)
        self.assertEqual(urlopen.call_count, 3)

    def test_git_log_parser_allows_control_separators_in_subject(self) -> None:
        sha = "e" * 40
        output = f"{sha}\0✨ feat: keep \x1e and \x1f\0Outside User\0outside@example.test"
        with mock.patch.object(MODULE, "run_git", return_value=output):
            commits = MODULE.read_commits("v1.1.0", "v1.0.0")

        self.assertEqual(len(commits), 1)
        self.assertEqual(commits[0].subject, "✨ feat: keep \x1e and \x1f")

    def test_cli_generates_notes_from_git_range_and_offline_attribution_fixture(self) -> None:
        with tempfile.TemporaryDirectory(prefix="gonavi-release-notes-") as tmp:
            repo = pathlib.Path(tmp)
            self.run_git(repo, "init")
            self.run_git(repo, "config", "user.name", "Syngnat")
            self.run_git(repo, "config", "user.email", "owner@example.test")

            (repo / "fixture.txt").write_text("baseline\n", encoding="utf-8")
            self.run_git(repo, "add", "fixture.txt")
            self.run_git(repo, "commit", "-m", "🔧 chore: baseline")
            self.run_git(repo, "tag", "v1.0.0")

            (repo / "fixture.txt").write_text("baseline\nowner\n", encoding="utf-8")
            self.run_git(repo, "add", "fixture.txt")
            self.run_git(repo, "commit", "-m", "🐛 fix(release): owner fix")
            owner_sha = self.run_git(repo, "rev-parse", "HEAD").strip()

            (repo / "fixture.txt").write_text("baseline\nowner\nexternal\n", encoding="utf-8")
            self.run_git(repo, "add", "fixture.txt")
            contributor_env = {
                **os.environ,
                "GIT_AUTHOR_NAME": "Outside User",
                "GIT_AUTHOR_EMAIL": "123+OutsideUser@users.noreply.github.com",
                "GIT_COMMITTER_NAME": "Outside User",
                "GIT_COMMITTER_EMAIL": "123+OutsideUser@users.noreply.github.com",
            }
            self.run_git(repo, "commit", "-m", "✨ feat(release): external feature (#666)", env=contributor_env)
            external_sha = self.run_git(repo, "rev-parse", "HEAD").strip()
            self.run_git(repo, "tag", "v1.1.0")

            attributions = repo / "attributions.json"
            attributions.write_text(
                json.dumps({owner_sha: "Syngnat", external_sha: "OutsideUser"}),
                encoding="utf-8",
            )
            output = repo / "release-notes.md"
            subprocess.check_call(
                [
                    sys.executable,
                    str(MODULE_PATH),
                    "--repo",
                    "Syngnat/GoNavi",
                    "--tag",
                    "v1.1.0",
                    "--previous-tag",
                    "v1.0.0",
                    "--repository-url",
                    "https://github.com/Syngnat/GoNavi",
                    "--attributions-file",
                    str(attributions),
                    "--output",
                    str(output),
                ],
                cwd=repo,
                env={key: value for key, value in os.environ.items() if key != "GITHUB_TOKEN"},
            )

            body = output.read_text(encoding="utf-8")
            self.assertIn("## ✨ 新功能", body)
            self.assertIn("external feature (#666) (contributed by **@OutsideUser**)", body)
            self.assertIn("## 🐛 问题修复", body)
            self.assertNotIn("owner fix (contributed by", body)
            self.assertIn(
                "[v1.0.0...v1.1.0](https://github.com/Syngnat/GoNavi/compare/v1.0.0...v1.1.0)",
                body,
            )
            self.assertTrue(body.startswith(MODULE.HUALONG_SPONSOR_NOTICE))

    def test_release_workflow_uses_tested_generator_and_pull_request_metadata(self) -> None:
        release = (ROOT / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
        backend_tests = (ROOT / ".github" / "workflows" / "backend-tests.yml").read_text(encoding="utf-8")
        # dev 渠道的发布阶段已拆到 dev-publish.yml。
        dev_publish = (ROOT / ".github" / "workflows" / "dev-publish.yml").read_text(encoding="utf-8")
        dev_build = "\n".join(
            (ROOT / path).read_text(encoding="utf-8")
            for path in (".github/workflows/dev-build.yml", ".github/workflows/dev-publish.yml")
        )

        self.assertIn("pull-requests: read", release)
        self.assertIn("python3 tools/generate-release-notes.py", release)
        self.assertNotIn("git log \"$RANGE\" --no-merges --pretty=format:'%s'", release)
        self.assertIn("--validate-changelog", release)

        changelog_step = release.split("- name: Generate Changelog", 1)[1].split(
            "- name: Create Release", 1
        )[0]
        for expected in (
            "GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}",
            'CHANGELOG_FILE="$RUNNER_TEMP/changelog.md"',
            'APP_NOTES_FILE="$RUNNER_TEMP/app-release-notes.md"',
            '--repo "${{ github.repository }}"',
            '--tag "$RELEASE_TAG"',
            '--repository-url "${{ github.server_url }}/${{ github.repository }}"',
            "--changelog-file CHANGELOG.md",
            "--changelog-mode required",
            '--output "$CHANGELOG_FILE"',
            '--app-output "$APP_NOTES_FILE"',
            'echo "changelog_file=$CHANGELOG_FILE" >> "$GITHUB_OUTPUT"',
            'echo "app_notes_file=$APP_NOTES_FILE" >> "$GITHUB_OUTPUT"',
            'APP_NOTES_FILE="${{ steps.changelog.outputs.app_notes_file }}"',
            '--release-notes-file "$APP_NOTES_FILE"',
        ):
            self.assertIn(expected, changelog_step)

        for expected in (
            "--changelog-file CHANGELOG.md",
            "--changelog-mode prefer-unreleased",
            "--no-auto-previous-tag",
            '--app-output "$APP_NOTES_FILE"',
            'echo "changelog_file=$APP_NOTES_FILE" >> "$GITHUB_OUTPUT"',
        ):
            self.assertIn(expected, dev_publish)

        create_release_step = release.split("- name: Create Release", 1)[1]
        self.assertIn(
            "body_path: ${{ steps.release_body.outputs.body_file }}",
            create_release_step,
        )
        body_step = release.split("- name: Render release download table", 1)[1].split(
            "- name: Create Release", 1
        )[0]
        for expected in (
            "python3 tools/render-release-downloads.py",
            "--assets-dir release-assets",
            "--assets-dir cli-assets",
            "--channel stable",
            '--tag "$RELEASE_TAG"',
            'echo "body_file=$BODY_FILE" >> "$GITHUB_OUTPUT"',
        ):
            self.assertIn(expected, body_step)
        for expected in (
            "python3 tools/render-release-downloads.py",
            "--channel dev",
            "--tag dev-latest",
        ):
            self.assertIn(expected, dev_build)
        for workflow in (release, dev_build, backend_tests):
            self.assertIn("python3 tools/generate-release-notes.test.py", workflow)

    def test_repo_changelog_matches_user_facing_bilingual_contract(self) -> None:
        changelog_path = ROOT / "CHANGELOG.md"
        self.assertTrue(changelog_path.is_file(), "CHANGELOG.md must exist at repository root")
        errors = MODULE.validate_changelog_document(changelog_path.read_text(encoding="utf-8"))
        self.assertEqual(errors, [])

    def test_changelog_contract_rejects_technical_details_and_developer_jargon(self) -> None:
        bad_with_tech = """# Changelog

## 1.2.8

### 中文

- **修复**：修复导出卡顿。

#### 技术细节

- 修改了内部缓冲策略。

### English

- **Fixed**: Fixed export stutter.
"""
        errors = MODULE.validate_changelog_document(bad_with_tech)
        self.assertTrue(any("technical details" in err.lower() for err in errors), errors)

        bad_dev_jargon = """# Changelog

## 1.2.8

### 中文

- ✨ feat(redis): 修改 `internal/app/methods_update.go` 与 `ERROR_BUSY` (#1803) (contributed by **@Alice**)
  - 内部嵌套子项

### English

- **Fixed**: Updated methods_update.go for reliability.
"""
        jargon_errors = MODULE.validate_changelog_document(bad_dev_jargon)
        self.assertGreaterEqual(len(jargon_errors), 6, jargon_errors)
        self.assertTrue(any("conventional commit" in err.lower() for err in jargon_errors), jargon_errors)
        self.assertTrue(any("@mention" in err.lower() for err in jargon_errors), jargon_errors)

        dup_lang_doc = """# Changelog

## 1.2.8

### 中文

- **新增**：第一项。

### 中文

- **修复**：第二项。

### English

- **New**: First item.
"""
        dup_errors = MODULE.validate_changelog_document(dup_lang_doc)
        self.assertTrue(any("duplicate language" in err.lower() for err in dup_errors), dup_errors)

        empty_optional_lang = """# Changelog

## 1.2.8

### 中文

- **新增**：第一项。

### English

- **New**: First item.

### 日本語
"""
        opt_errors = MODULE.validate_changelog_document(empty_optional_lang)
        self.assertTrue(any("ja-jp" in err.lower() for err in opt_errors), opt_errors)

        email_allowed_doc = """# Changelog

## 1.2.8

### 中文

- **优化**：反馈入口支持填写 support@example.com。

### English

- **Improved**: Feedback dialog accepts support@example.com.
"""
        self.assertEqual(MODULE.validate_changelog_document(email_allowed_doc), [])

        empty_unreleased = """# Changelog

## Unreleased

### 中文

### English
"""
        self.assertEqual(MODULE.validate_changelog_document(empty_unreleased), [])

        partial_unreleased = """# Changelog

## Unreleased

### 中文

- **新增**：新增一键备份开关。
"""
        partial_errors = MODULE.validate_changelog_document(partial_unreleased)
        self.assertTrue(any("English" in err for err in partial_errors), partial_errors)

    def test_required_changelog_mode_separates_app_and_github_outputs(self) -> None:
        with tempfile.TemporaryDirectory(prefix="gonavi-changelog-required-") as tmp:
            repo = pathlib.Path(tmp)
            self.run_git(repo, "init")
            self.run_git(repo, "config", "user.name", "Syngnat")
            self.run_git(repo, "config", "user.email", "owner@example.test")

            (repo / "fixture.txt").write_text("base\n", encoding="utf-8")
            self.run_git(repo, "add", "fixture.txt")
            self.run_git(repo, "commit", "-m", "🔧 chore: baseline")
            self.run_git(repo, "tag", "v1.2.7")

            (repo / "CHANGELOG.md").write_text(
                "# Changelog\n\n"
                "## 1.2.8\n\n"
                "### 中文\n\n"
                "- **新增**：应用内更新日志支持按界面语言清晰展示。\n"
                "- **修复**：修复导出向导中的字段显示问题。\n\n"
                "### English\n\n"
                "- **New**: In-app release notes now display concise localized summaries.\n"
                "- **Fixed**: Fixed a field display issue in the export wizard.\n",
                encoding="utf-8",
            )
            self.run_git(repo, "add", "CHANGELOG.md")
            contributor_env = {
                **os.environ,
                "GIT_AUTHOR_NAME": "Outside User",
                "GIT_AUTHOR_EMAIL": "123+OutsideUser@users.noreply.github.com",
                "GIT_COMMITTER_NAME": "Outside User",
                "GIT_COMMITTER_EMAIL": "123+OutsideUser@users.noreply.github.com",
            }
            self.run_git(repo, "commit", "-m", "✨ feat(release): add changelog", env=contributor_env)
            ext_sha = self.run_git(repo, "rev-parse", "HEAD").strip()
            self.run_git(repo, "tag", "v1.2.8")

            attributions = repo / "attributions.json"
            attributions.write_text(json.dumps({ext_sha: "OutsideUser"}), encoding="utf-8")
            gh_out = repo / "github.md"
            app_out = repo / "app.md"

            subprocess.check_call(
                [
                    sys.executable,
                    str(MODULE_PATH),
                    "--repo",
                    "Syngnat/GoNavi",
                    "--tag",
                    "v1.2.8",
                    "--previous-tag",
                    "v1.2.7",
                    "--repository-url",
                    "https://github.com/Syngnat/GoNavi",
                    "--attributions-file",
                    str(attributions),
                    "--changelog-file",
                    str(repo / "CHANGELOG.md"),
                    "--changelog-mode",
                    "required",
                    "--output",
                    str(gh_out),
                    "--app-output",
                    str(app_out),
                ],
                cwd=repo,
                env={key: value for key, value in os.environ.items() if key != "GITHUB_TOKEN"},
            )

            gh_body = gh_out.read_text(encoding="utf-8")
            app_body = app_out.read_text(encoding="utf-8")

            # Both preserve sponsor notice and bilingual user-facing content.
            self.assertTrue(gh_body.startswith(MODULE.HUALONG_SPONSOR_NOTICE))
            self.assertTrue(app_body.startswith(MODULE.HUALONG_SPONSOR_NOTICE))
            self.assertIn("### 中文", app_body)
            self.assertIn("### English", app_body)
            self.assertIn("应用内更新日志支持按界面语言清晰展示", app_body)
            self.assertIn("In-app release notes now display concise localized summaries", app_body)

            # GitHub output keeps contributor mentions and compare link; app output excludes them.
            self.assertIn("### 🙏 贡献者 / Contributors", gh_body)
            self.assertIn("**@OutsideUser**", gh_body)
            self.assertIn("https://github.com/Syngnat/GoNavi/compare/v1.2.7...v1.2.8", gh_body)
            self.assertNotIn("@OutsideUser", app_body)
            self.assertNotIn("贡献者 / Contributors", app_body)
            self.assertNotIn("/compare/", app_body)

            # Missing release section in required mode must fail non-zero.
            missing_proc = subprocess.run(
                [
                    sys.executable,
                    str(MODULE_PATH),
                    "--validate-changelog",
                    str(repo / "CHANGELOG.md"),
                    "--tag",
                    "v1.2.9",
                ],
                cwd=repo,
                text=True,
                capture_output=True,
                check=False,
            )
            self.assertNotEqual(missing_proc.returncode, 0)
            self.assertIn("## 1.2.9", missing_proc.stderr)

            # Existing release section passes standalone validation.
            subprocess.check_call(
                [
                    sys.executable,
                    str(MODULE_PATH),
                    "--validate-changelog",
                    str(repo / "CHANGELOG.md"),
                    "--tag",
                    "v1.2.8",
                ],
                cwd=repo,
            )

    def test_prefer_unreleased_mode_uses_unreleased_and_falls_back_when_empty(self) -> None:
        with tempfile.TemporaryDirectory(prefix="gonavi-changelog-dev-") as tmp:
            repo = pathlib.Path(tmp)
            self.run_git(repo, "init")
            self.run_git(repo, "config", "user.name", "Syngnat")
            self.run_git(repo, "config", "user.email", "owner@example.test")

            (repo / "fixture.txt").write_text("v1\n", encoding="utf-8")
            self.run_git(repo, "add", "fixture.txt")
            self.run_git(repo, "commit", "-m", "🔧 chore: base")
            base_sha = self.run_git(repo, "rev-parse", "HEAD").strip()

            changelog = repo / "CHANGELOG.md"
            changelog.write_text(
                "# Changelog\n\n"
                "## Unreleased\n\n"
                "### 中文\n\n"
                "- **新增**：开发版草稿功能预览。\n\n"
                "### English\n\n"
                "- **New**: Preview feature drafted in Unreleased.\n",
                encoding="utf-8",
            )
            self.run_git(repo, "add", "CHANGELOG.md")
            self.run_git(repo, "commit", "-m", "✨ feat(dev): draft feature")
            head_sha = self.run_git(repo, "rev-parse", "HEAD").strip()

            attributions = repo / "attributions.json"
            attributions.write_text(json.dumps({head_sha: "OutsideDev"}), encoding="utf-8")
            gh_out = repo / "dev-gh.md"
            app_out = repo / "dev-app.md"

            # Case 1: Populated Unreleased wins even without previous baseline.
            subprocess.check_call(
                [
                    sys.executable,
                    str(MODULE_PATH),
                    "--repo",
                    "Syngnat/GoNavi",
                    "--tag",
                    head_sha,
                    "--previous-tag",
                    "",
                    "--no-auto-previous-tag",
                    "--repository-url",
                    "https://github.com/Syngnat/GoNavi",
                    "--changelog-file",
                    str(changelog),
                    "--changelog-mode",
                    "prefer-unreleased",
                    "--output",
                    str(gh_out),
                    "--app-output",
                    str(app_out),
                ],
                cwd=repo,
            )
            self.assertIn("开发版草稿功能预览", app_out.read_text(encoding="utf-8"))
            self.assertIn("Preview feature drafted in Unreleased", app_out.read_text(encoding="utf-8"))
            self.assertTrue(app_out.read_text(encoding="utf-8").startswith(MODULE.render_sponsor_notice()))

            # Case 2: Empty Unreleased falls back to commits when previous baseline exists.
            changelog.write_text("# Changelog\n\n## Unreleased\n\n### 中文\n\n### English\n", encoding="utf-8")
            subprocess.check_call(
                [
                    sys.executable,
                    str(MODULE_PATH),
                    "--repo",
                    "Syngnat/GoNavi",
                    "--tag",
                    head_sha,
                    "--previous-tag",
                    base_sha,
                    "--no-auto-previous-tag",
                    "--attributions-file",
                    str(attributions),
                    "--repository-url",
                    "https://github.com/Syngnat/GoNavi",
                    "--changelog-file",
                    str(changelog),
                    "--changelog-mode",
                    "prefer-unreleased",
                    "--output",
                    str(gh_out),
                    "--app-output",
                    str(app_out),
                ],
                cwd=repo,
            )
            gh_commit_body = gh_out.read_text(encoding="utf-8")
            app_commit_body = app_out.read_text(encoding="utf-8")
            self.assertIn("draft feature (contributed by **@OutsideDev**)", gh_commit_body)
            self.assertIn("draft feature", app_commit_body)
            self.assertNotIn("@OutsideDev", app_commit_body)
            self.assertNotIn("/compare/", app_commit_body)
            self.assertTrue(app_commit_body.startswith(MODULE.HUALONG_SPONSOR_NOTICE))

            # Case 3: Empty Unreleased AND no previous baseline falls back cleanly without dumping git log.
            subprocess.check_call(
                [
                    sys.executable,
                    str(MODULE_PATH),
                    "--repo",
                    "Syngnat/GoNavi",
                    "--tag",
                    head_sha,
                    "--previous-tag",
                    "",
                    "--no-auto-previous-tag",
                    "--repository-url",
                    "https://github.com/Syngnat/GoNavi",
                    "--changelog-file",
                    str(changelog),
                    "--changelog-mode",
                    "prefer-unreleased",
                    "--output",
                    str(gh_out),
                    "--app-output",
                    str(app_out),
                ],
                cwd=repo,
            )
            fallback_app = app_out.read_text(encoding="utf-8")
            self.assertTrue(fallback_app.startswith(MODULE.HUALONG_SPONSOR_NOTICE))
            self.assertIn("### 中文", fallback_app)
            self.assertIn("### English", fallback_app)
            self.assertNotIn(head_sha, fallback_app)
            self.assertIn(head_sha, gh_out.read_text(encoding="utf-8"))

            # Case 4: Empty Unreleased with previous_tag == head_sha (0 commits) also uses bilingual fallback.
            subprocess.check_call(
                [
                    sys.executable,
                    str(MODULE_PATH),
                    "--repo",
                    "Syngnat/GoNavi",
                    "--tag",
                    head_sha,
                    "--previous-tag",
                    head_sha,
                    "--no-auto-previous-tag",
                    "--repository-url",
                    "https://github.com/Syngnat/GoNavi",
                    "--changelog-file",
                    str(changelog),
                    "--changelog-mode",
                    "prefer-unreleased",
                    "--output",
                    str(gh_out),
                    "--app-output",
                    str(app_out),
                ],
                cwd=repo,
            )
            same_sha_app = app_out.read_text(encoding="utf-8")
            self.assertTrue(same_sha_app.startswith(MODULE.HUALONG_SPONSOR_NOTICE))
            self.assertIn("### 中文", same_sha_app)
            self.assertIn("### English", same_sha_app)
            self.assertNotIn("暂无提交记录", same_sha_app)

    def test_prefer_unreleased_mode_emits_only_incremental_delta_since_previous_dev_baseline(self) -> None:
        with tempfile.TemporaryDirectory(prefix="gonavi-changelog-delta-") as tmp:
            repo = pathlib.Path(tmp)
            self.run_git(repo, "init")
            self.run_git(repo, "config", "user.name", "Syngnat")
            self.run_git(repo, "config", "user.email", "owner@example.test")

            changelog = repo / "CHANGELOG.md"
            old_changelog = (
                "# Changelog\n\n"
                "## Unreleased\n\n"
                "### 中文\n\n"
                "- **新增**：上一个开发版已发布的功能甲。\n"
                "- **修复**：上一个开发版已修复的问题乙。\n\n"
                "### English\n\n"
                "- **New**: Feature A shipped in the previous dev build.\n"
                "- **Fixed**: Bug B fixed in the previous dev build.\n"
            )
            changelog.write_text(old_changelog, encoding="utf-8")
            self.run_git(repo, "add", "CHANGELOG.md")
            self.run_git(repo, "commit", "-m", "✨ feat(dev): previous dev release")
            prev_dev_sha = self.run_git(repo, "rev-parse", "HEAD").strip()

            # Case 1: New dev build adds 1 new bullet pair to Unreleased -> emit ONLY the new bullet.
            changelog.write_text(
                "# Changelog\n\n"
                "## Unreleased\n\n"
                "### 中文\n\n"
                "- **修复**：本次开发版新增修复 AI 停止按钮无响应。\n"
                "- **新增**：上一个开发版已发布的功能甲。\n"
                "- **修复**：上一个开发版已修复的问题乙。\n\n"
                "### English\n\n"
                "- **Fixed**: Fixed the AI stop button in this dev build.\n"
                "- **New**: Feature A shipped in the previous dev build.\n"
                "- **Fixed**: Bug B fixed in the previous dev build.\n",
                encoding="utf-8",
            )
            self.run_git(repo, "add", "CHANGELOG.md")
            self.run_git(repo, "commit", "-m", "🐛 fix(ai): stop button works")
            next_dev_sha = self.run_git(repo, "rev-parse", "HEAD").strip()

            gh_out = repo / "delta-gh.md"
            app_out = repo / "delta-app.md"
            attributions = repo / "attr.json"
            attributions.write_text(json.dumps({next_dev_sha: "Syngnat"}), encoding="utf-8")
            subprocess.check_call(
                [
                    sys.executable,
                    str(MODULE_PATH),
                    "--repo",
                    "Syngnat/GoNavi",
                    "--tag",
                    next_dev_sha,
                    "--previous-tag",
                    prev_dev_sha,
                    "--no-auto-previous-tag",
                    "--attributions-file",
                    str(attributions),
                    "--repository-url",
                    "https://github.com/Syngnat/GoNavi",
                    "--changelog-file",
                    str(changelog),
                    "--changelog-mode",
                    "prefer-unreleased",
                    "--output",
                    str(gh_out),
                    "--app-output",
                    str(app_out),
                ],
                cwd=repo,
            )

            app_text = app_out.read_text(encoding="utf-8")
            gh_text = gh_out.read_text(encoding="utf-8")
            self.assertIn("本次开发版新增修复 AI 停止按钮无响应", app_text)
            self.assertIn("Fixed the AI stop button in this dev build", app_text)
            self.assertNotIn("上一个开发版已发布的功能甲", app_text)
            self.assertNotIn("Feature A shipped in the previous dev build", app_text)
            self.assertNotIn("上一个开发版已发布的功能甲", gh_text)

            # Case 2: Follow-up dev build does not edit Unreleased -> falls back to incremental commit list.
            (repo / "small.txt").write_text("small patch\n", encoding="utf-8")
            self.run_git(repo, "add", "small.txt")
            self.run_git(repo, "commit", "-m", "🐛 fix(grid): small patch without changelog")
            third_dev_sha = self.run_git(repo, "rev-parse", "HEAD").strip()
            attributions = repo / "attr.json"
            attributions.write_text(json.dumps({third_dev_sha: "Syngnat"}), encoding="utf-8")

            subprocess.check_call(
                [
                    sys.executable,
                    str(MODULE_PATH),
                    "--repo",
                    "Syngnat/GoNavi",
                    "--tag",
                    third_dev_sha,
                    "--previous-tag",
                    next_dev_sha,
                    "--no-auto-previous-tag",
                    "--attributions-file",
                    str(attributions),
                    "--repository-url",
                    "https://github.com/Syngnat/GoNavi",
                    "--changelog-file",
                    str(changelog),
                    "--changelog-mode",
                    "prefer-unreleased",
                    "--output",
                    str(gh_out),
                    "--app-output",
                    str(app_out),
                ],
                cwd=repo,
            )
            fallback_text = app_out.read_text(encoding="utf-8")
            self.assertIn("small patch without changelog", fallback_text)
            self.assertNotIn("上一个开发版已发布的功能甲", fallback_text)
            self.assertNotIn("本次开发版新增修复 AI 停止按钮无响应", fallback_text)

    def test_extract_unreleased_delta_subtracts_duplicates_by_count(self) -> None:
        previous_body = (
            "### 中文\n\n"
            "- **修复**：修复稳定性问题。\n\n"
            "### English\n\n"
            "- **Fixed**: Fixed a stability issue.\n"
        )
        current_body = (
            "### 中文\n\n"
            "- **修复**：修复稳定性问题。\n"
            "- **修复**：修复稳定性问题。\n\n"
            "### English\n\n"
            "- **Fixed**: Fixed a stability issue.\n"
            "- **Fixed**: Fixed a stability issue.\n"
        )
        delta = MODULE.extract_unreleased_delta(current_body, previous_body)
        self.assertEqual(delta.count("修复稳定性问题"), 1)
        self.assertEqual(delta.count("Fixed a stability issue"), 1)

    @staticmethod
    def run_git(repo: pathlib.Path, *args: str, env=None) -> str:
        return subprocess.check_output(
            ["git", *args],
            cwd=repo,
            env=env,
            text=True,
            encoding="utf-8",
            stderr=subprocess.STDOUT,
        )


if __name__ == "__main__":
    unittest.main()
