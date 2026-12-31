#!/usr/bin/env python3
"""Generate categorized GitHub release notes with contributor attribution.

For every non-merge commit in the release range, the generator first resolves
the author of an associated merged pull request. It falls back to GitHub's
commit metadata and then to a GitHub noreply email address. External
contributors are mentioned in the resulting Markdown so GitHub can render its
native contributor names and avatar list on the release page.
"""

from __future__ import annotations

import argparse
import http.client
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Mapping, Sequence

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from changelog_contract import (  # noqa: E402
    ChangelogError,
    extract_changelog_section,
    extract_unreleased_delta,
    format_errors,
    parse_changelog_sections,
    validate_changelog_document,
)


GITHUB_LOGIN_RE = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$")
GITHUB_NOREPLY_RE = re.compile(
    r"^(?:\d+\+)?(?P<login>[A-Za-z0-9-]+(?:\[bot\])?)@users\.noreply\.github\.com$",
    re.IGNORECASE,
)
CONTRIBUTED_BY_RE = re.compile(
    r"\(\s*contributed\s+by\s+(?:\*\*)?@[A-Za-z0-9-]+(?:\*\*)?\s*\)",
    re.IGNORECASE,
)
HUALONG_SPONSOR_URL = "https://gonavi.hualong.online/"
HUALONG_SPONSOR_NOTICE = (
    f"> 💖 **赞助商 · [華龍AI算力]({HUALONG_SPONSOR_URL})**："
    "**2027 元旦充值送好礼**（截止 2027 年 1 月 1 日（周五）22:00）——"
    "充 **200 元送 20.27 元**（实到 220.27 元），充 **2000 元送 202.7 元**（实到 2202.7 元）。\n"
    "> 📌 活动规则：每人限参与一单（两档任选其一）；须私聊管理员转账充值方可享受福利，网站自行充值不参与本次活动。\n"
    "> 📢 提示：错过本次元旦福利，下次充值活动需等到农历正月初八。"
)
A6API_SPONSOR_URL = "https://a6api.ai/?auth=register&aff=oGEr"
A6API_SPONSOR_NOTICE = (
    f"> 🎁 **赞助商 · [A6API]({A6API_SPONSOR_URL})**："
    "**每天免费 1000 万 Token**——每天自动刷新，天天能用。"
    "每邀请 1 位好友注册，再送 1000 万，永不过期！"
)


@dataclass(frozen=True)
class Commit:
    sha: str
    subject: str
    author_name: str
    author_email: str


class GitHubUnavailableError(RuntimeError):
    """Raised after GitHub API retries are exhausted."""


class GitHubClient:
    """Small read-only GitHub REST client used by the release workflow."""

    def __init__(self, token: str = "", api_url: str = "https://api.github.com") -> None:
        self._token = token.strip()
        self._api_url = api_url.rstrip("/")
        self._available = True

    @property
    def available(self) -> bool:
        return self._available

    def get_json(self, path: str) -> Any:
        if not self._available:
            raise GitHubUnavailableError("GitHub API disabled after an earlier request failure")

        url = f"{self._api_url}/{path.lstrip('/')}"
        headers = {
            "Accept": "application/vnd.github+json",
            "User-Agent": "GoNavi-release-notes",
            "X-GitHub-Api-Version": "2022-11-28",
        }
        if self._token:
            headers["Authorization"] = f"Bearer {self._token}"

        for attempt in range(3):
            request = urllib.request.Request(url, headers=headers)
            try:
                with urllib.request.urlopen(request, timeout=15) as response:
                    return json.load(response)
            except urllib.error.HTTPError as exc:
                retryable = exc.code in {429, 500, 502, 503, 504}
                if retryable and attempt < 2:
                    time.sleep(2**attempt)
                    continue
                if exc.code in {401, 403, 429} or exc.code >= 500:
                    self._available = False
                    raise GitHubUnavailableError(
                        f"GitHub API returned HTTP {exc.code} for {path}"
                    ) from exc
                raise
            except (json.JSONDecodeError, UnicodeDecodeError) as exc:
                self._available = False
                raise GitHubUnavailableError(
                    f"GitHub API returned invalid JSON for {path}"
                ) from exc
            except (OSError, http.client.HTTPException) as exc:
                if attempt < 2:
                    time.sleep(2**attempt)
                    continue
                self._available = False
                raise GitHubUnavailableError(
                    f"GitHub API could not be reached for {path}"
                ) from exc

        self._available = False
        raise GitHubUnavailableError(f"GitHub request failed: {path}")


def run_git(*args: str) -> str:
    completed = subprocess.run(
        ["git", *args],
        check=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    return completed.stdout


def resolve_previous_tag(tag: str) -> str:
    """Return the preceding release tag by creation date.

    Release branches are not guaranteed to have linear ancestry, so the
    nearest reachable tag can be much older than the actual previous release.
    This keeps the established release ordering while explicitly excluding the
    tag currently being published.
    """

    output = run_git("tag", "--list", "v*", "--sort=-creatordate")
    tags = [candidate for candidate in output.splitlines() if candidate]
    current = tag.casefold()
    for index, candidate in enumerate(tags):
        if candidate.casefold() == current:
            return tags[index + 1] if index + 1 < len(tags) else ""
    return tags[0] if tags else ""


def warn_if_release_history_diverged(previous_tag: str, tag: str) -> None:
    if not previous_tag:
        return
    try:
        run_git("merge-base", "--is-ancestor", previous_tag, tag)
    except subprocess.CalledProcessError as exc:
        if exc.returncode != 1:
            raise
        print(
            f"warning: {previous_tag} is not an ancestor of {tag}; "
            "release notes will include commits reachable only from the new tag",
            file=sys.stderr,
        )


def read_commits(tag: str, previous_tag: str, max_commits: int = 0) -> list[Commit]:
    revision_range = f"{previous_tag}..{tag}" if previous_tag else tag
    git_args = [
        "log",
        revision_range,
        "--no-merges",
        "-z",
        "--pretty=format:%H%x00%s%x00%an%x00%ae",
    ]
    if max_commits > 0:
        git_args.insert(2, f"-n{max_commits}")
    output = run_git(*git_args)
    if not output:
        return []
    fields = output.split("\x00")
    if len(fields) % 4 != 0:
        raise ValueError("unexpected git log record while generating release notes")
    return [Commit(*fields[index : index + 4]) for index in range(0, len(fields), 4)]


def login_from_noreply_email(author_email: str) -> str:
    match = GITHUB_NOREPLY_RE.fullmatch(author_email.strip())
    return match.group("login") if match else ""


def _login_from_payload(payload: Any) -> str:
    if not isinstance(payload, Mapping):
        return ""
    login = payload.get("login")
    return login.strip() if isinstance(login, str) else ""


def resolve_contributor_login(
    *,
    pulls: Any,
    commit_payload: Any,
    author_email: str,
    repository: str,
) -> str:
    """Resolve attribution, preferring the author of the merged pull request."""

    candidates: list[Mapping[str, Any]] = []
    if isinstance(pulls, list):
        for pull in pulls:
            if not isinstance(pull, Mapping) or not pull.get("merged_at"):
                continue
            base = pull.get("base")
            base_repo = base.get("repo") if isinstance(base, Mapping) else None
            full_name = base_repo.get("full_name") if isinstance(base_repo, Mapping) else None
            if not isinstance(full_name, str) or full_name.casefold() != repository.casefold():
                continue
            if _login_from_payload(pull.get("user")):
                candidates.append(pull)

    if candidates:
        # Prefer the PR that originally introduced the commit. A newer
        # backport or release-branch PR may otherwise steal attribution from
        # the original contributor.
        selected = min(candidates, key=lambda pull: str(pull.get("merged_at", "")))
        return _login_from_payload(selected.get("user"))

    if isinstance(commit_payload, Mapping):
        login = _login_from_payload(commit_payload.get("author"))
        if login:
            return login

    return login_from_noreply_email(author_email)


def _api_path(repository: str, suffix: str) -> str:
    owner, name = repository.split("/", 1)
    return f"repos/{urllib.parse.quote(owner, safe='')}/{urllib.parse.quote(name, safe='')}/{suffix}"


def infer_login_from_commit(commit: Commit, repository: str) -> str:
    login = login_from_noreply_email(commit.author_email)
    if login:
        return login
    owner = repository.split("/", 1)[0]
    if commit.author_name.strip().casefold() == owner.casefold():
        return owner
    return ""


def fetch_commit_attribution(
    *,
    client: GitHubClient,
    repository: str,
    commit: Commit,
) -> str:
    encoded_sha = urllib.parse.quote(commit.sha, safe="")
    pulls: Any = []
    commit_payload: Any = {}

    try:
        pulls = client.get_json(_api_path(repository, f"commits/{encoded_sha}/pulls"))
    except (OSError, ValueError, GitHubUnavailableError) as exc:
        print(
            f"warning: unable to query associated pull requests for {commit.sha[:12]}: {exc}",
            file=sys.stderr,
        )
        if not client.available:
            return infer_login_from_commit(commit, repository)

    # A merged PR author is the most accurate attribution. Avoid the second API
    # request when it is already available.
    login = resolve_contributor_login(
        pulls=pulls,
        commit_payload={},
        author_email="",
        repository=repository,
    )
    if login:
        return login

    try:
        commit_payload = client.get_json(_api_path(repository, f"commits/{encoded_sha}"))
    except (OSError, ValueError, GitHubUnavailableError) as exc:
        print(
            f"warning: unable to query commit author for {commit.sha[:12]}: {exc}",
            file=sys.stderr,
        )

    return resolve_contributor_login(
        pulls=pulls,
        commit_payload=commit_payload,
        author_email=commit.author_email,
        repository=repository,
    )


def load_attributions(path: Path) -> dict[str, str]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(payload, dict):
        raise ValueError("attributions file must contain a JSON object")
    attributions: dict[str, str] = {}
    for sha, login in payload.items():
        if isinstance(sha, str) and isinstance(login, str):
            attributions[sha] = login.strip()
    return attributions


def collect_attributions(
    *,
    commits: Sequence[Commit],
    repository: str,
    fixture_path: Path | None,
) -> dict[str, str]:
    if fixture_path is not None:
        fixture = load_attributions(fixture_path)
        return {
            commit.sha: fixture.get(commit.sha, "") or login_from_noreply_email(commit.author_email)
            for commit in commits
        }

    token = os.environ.get("GITHUB_TOKEN", "")
    if not token:
        print(
            "warning: GITHUB_TOKEN is not set; GitHub API rate limits may prevent complete attribution",
            file=sys.stderr,
        )
    client = GitHubClient(
        token=token,
        api_url=os.environ.get("GITHUB_API_URL", "https://api.github.com"),
    )
    attributions: dict[str, str] = {}
    for commit in commits:
        if client.available:
            attributions[commit.sha] = fetch_commit_attribution(
                client=client,
                repository=repository,
                commit=commit,
            )
        else:
            attributions[commit.sha] = infer_login_from_commit(commit, repository)
    return attributions


def is_external_contributor(login: str, repository: str) -> bool:
    login = login.strip()
    owner = repository.split("/", 1)[0]
    if not login or login.casefold() == owner.casefold():
        return False
    lowered = login.casefold()
    if lowered.endswith("[bot]") or lowered in {"github-actions", "github-actions[bot]"}:
        return False
    return GITHUB_LOGIN_RE.fullmatch(login) is not None


def category_for_subject(subject: str) -> str:
    lowered = subject.casefold()
    if subject.startswith("✨") or "feat" in lowered:
        return "feature"
    if subject.startswith("🐛") or "fix" in lowered:
        return "fix"
    if subject.startswith("⚡") or "perf" in lowered:
        return "performance"
    if subject.startswith("♻️") or "refactor" in lowered:
        return "refactor"
    if subject.startswith("🌐"):
        return "i18n"
    return "other"


def render_sponsor_notice() -> str:
    """Compact sponsor block prepended to CI-generated changelogs."""

    return f"{HUALONG_SPONSOR_NOTICE}\n\n{A6API_SPONSOR_NOTICE}"


def collect_external_contributors(
    *,
    commits: Sequence[Commit],
    attributions: Mapping[str, str],
    repository: str,
) -> list[str]:
    seen: dict[str, str] = {}
    for commit in commits:
        login = attributions.get(commit.sha, "").strip()
        if not is_external_contributor(login, repository):
            continue
        seen.setdefault(login.casefold(), login)
    return sorted(seen.values(), key=str.casefold)


def render_compare_footer(
    *,
    tag: str,
    previous_tag: str,
    repository_url: str,
    bilingual: bool = False,
) -> str:
    if not previous_tag:
        return ""
    base_url = repository_url.rstrip("/")
    previous_url = urllib.parse.quote(previous_tag, safe="")
    tag_url = urllib.parse.quote(tag, safe="")
    label = "完整变更 / Full Changelog" if bilingual else "完整变更"
    return (
        "---\n"
        f"**{label}**: [{previous_tag}...{tag}]"
        f"({base_url}/compare/{previous_url}...{tag_url})"
    )


def render_app_changelog_notes(changelog_body: str) -> str:
    """Render clean in-app update notes: sponsor notice + localized changelog."""
    body = changelog_body.strip()
    if not body:
        return render_sponsor_notice() + "\n"
    return "\n\n".join([render_sponsor_notice(), body]) + "\n"


def render_github_changelog_notes(
    *,
    changelog_body: str,
    commits: Sequence[Commit],
    attributions: Mapping[str, str],
    repository: str,
    tag: str,
    previous_tag: str,
    repository_url: str,
) -> str:
    """Render GitHub Release notes from CHANGELOG.md with contributor mentions."""
    blocks = [render_sponsor_notice(), changelog_body.strip()]
    contributors = collect_external_contributors(
        commits=commits,
        attributions=attributions,
        repository=repository,
    )
    if contributors:
        mentions = ", ".join(f"**@{login}**" for login in contributors)
        blocks.append(
            "### 🙏 贡献者 / Contributors\n\n"
            f"感谢以下外部贡献者参与本版本开发 / Thanks to our external contributors in this release: {mentions}"
        )
    compare = render_compare_footer(
        tag=tag,
        previous_tag=previous_tag,
        repository_url=repository_url,
        bilingual=True,
    )
    if compare:
        blocks.append(compare)
    return "\n\n".join(block for block in blocks if block) + "\n"


def render_empty_dev_baseline_notes(
    *,
    commit_sha: str,
    include_github_extras: bool,
) -> str:
    """Fallback notes when dev publish has neither Unreleased draft nor baseline SHA."""
    body = (
        "### 中文\n\n"
        "- **更新**：包含最新开发分支的常规功能改进与问题修复。\n\n"
        "### English\n\n"
        "- **Updated**: Includes the latest improvements and bug fixes from the development branch."
    )
    blocks = [render_sponsor_notice(), body]
    sha = commit_sha.strip()
    if include_github_extras and sha:
        blocks.append(f"---\n**当前提交 / Commit**: `{sha}`")
    return "\n\n".join(blocks) + "\n"


def render_release_notes(
    *,
    commits: Sequence[Commit],
    attributions: Mapping[str, str],
    repository: str,
    tag: str,
    previous_tag: str,
    repository_url: str,
    include_github_extras: bool = True,
) -> str:
    sections = [
        ("feature", "## ✨ 新功能"),
        ("fix", "## 🐛 问题修复"),
        ("performance", "## ⚡ 性能优化"),
        ("refactor", "## ♻️ 重构"),
        ("i18n", "## 🌐 国际化"),
        ("other", "## 🔧 其他变更"),
    ]
    categorized: dict[str, list[str]] = {key: [] for key, _ in sections}

    for commit in commits:
        subject = commit.subject.strip()
        if not subject:
            continue
        attribution = ""
        if include_github_extras:
            login = attributions.get(commit.sha, "").strip()
            if is_external_contributor(login, repository) and not CONTRIBUTED_BY_RE.search(subject):
                # A real GitHub @mention makes the release page render its native,
                # deduplicated Contributors avatar row; do not duplicate it in HTML.
                attribution = f" (contributed by **@{login}**)"
        categorized[category_for_subject(subject)].append(f"- {subject}{attribution}")

    blocks: list[str] = []
    for key, heading in sections:
        if categorized[key]:
            blocks.append(f"{heading}\n\n" + "\n".join(categorized[key]))

    if not blocks:
        blocks.append("暂无提交记录。")

    if include_github_extras:
        compare = render_compare_footer(
            tag=tag,
            previous_tag=previous_tag,
            repository_url=repository_url,
            bilingual=False,
        )
        if compare:
            blocks.append(compare)

    return "\n\n".join([render_sponsor_notice(), *blocks]) + "\n"


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Generate user-facing release notes from CHANGELOG.md or commit history"
    )
    parser.add_argument("--repo", default="", help="GitHub repository in owner/name form")
    parser.add_argument("--tag", default="", help="Release tag or commit ref")
    parser.add_argument(
        "--previous-tag",
        default="",
        help="Previous git ref/tag/commit (default: preceding v* tag by creation date)",
    )
    parser.add_argument(
        "--no-auto-previous-tag",
        action="store_true",
        help="Do not auto-resolve a previous v* tag when --previous-tag is empty",
    )
    parser.add_argument(
        "--max-commits",
        type=int,
        default=0,
        help="Optional max commit count in the range (0 = unlimited; useful for dense dev builds)",
    )
    parser.add_argument("--repository-url", default="", help="Repository web URL")
    parser.add_argument(
        "--attributions-file",
        type=Path,
        help="Offline JSON mapping of commit SHA to GitHub login (tests/local use)",
    )
    parser.add_argument(
        "--changelog-file",
        type=Path,
        help="Path to CHANGELOG.md (used in required or prefer-unreleased mode)",
    )
    parser.add_argument(
        "--changelog-mode",
        choices=("commits", "required", "prefer-unreleased"),
        default="",
        help=(
            "Release notes source mode: 'required' strictly extracts ## X.Y.Z from CHANGELOG.md, "
            "'prefer-unreleased' prefers ## Unreleased and falls back to commits, "
            "'commits' generates from git log"
        ),
    )
    parser.add_argument(
        "--validate-changelog",
        type=Path,
        help="Validate CHANGELOG.md contract (and optional --tag version section) and exit",
    )
    parser.add_argument("--output", type=Path, help="Output Markdown file (GitHub Release)")
    parser.add_argument(
        "--app-output",
        type=Path,
        help="Optional clean in-app Markdown file (latest.json / latest-dev.json)",
    )
    args = parser.parse_args(argv)
    if args.max_commits < 0:
        parser.error("--max-commits must be >= 0")

    if args.validate_changelog is not None:
        return args

    if not args.repo or not re.fullmatch(r"[^/\s]+/[^/\s]+", args.repo):
        parser.error("--repo must use owner/name format")
    if not args.tag.strip():
        parser.error("--tag is required")
    if not args.repository_url.strip():
        parser.error("--repository-url is required")
    if args.output is None:
        parser.error("--output is required")

    if not args.changelog_mode:
        args.changelog_mode = "required" if args.changelog_file is not None else "commits"
    if args.changelog_mode == "required" and args.changelog_file is None:
        parser.error("--changelog-file is required when --changelog-mode=required")
    return args


def run_validate_changelog(path: Path, tag: str = "") -> int:
    if not path.is_file():
        print(f"error: changelog file not found: {path}", file=sys.stderr)
        return 1
    content = path.read_text(encoding="utf-8")
    errors = validate_changelog_document(content)
    if errors:
        print(
            f"error: {path} violates user-facing release notes contract:\n{format_errors(errors)}",
            file=sys.stderr,
        )
        return 1
    if tag.strip():
        try:
            section_name, _ = extract_changelog_section(content, version=tag)
        except ChangelogError as exc:
            print(f"error: {exc}", file=sys.stderr)
            return 1
        print(f"validated {path} (section ## {section_name} ready for {tag})")
        return 0
    print(f"validated {path}")
    return 0


def read_git_file_at_ref(ref: str, file_path: Path) -> str | None:
    """Return the contents of file_path at a given git ref, or None if unavailable."""
    ref = ref.strip()
    if not ref:
        return None
    rel_path = file_path.as_posix()
    try:
        repo_root = Path(run_git("rev-parse", "--show-toplevel").strip()).resolve()
        resolved = file_path.resolve()
        rel_path = resolved.relative_to(repo_root).as_posix()
    except (subprocess.CalledProcessError, OSError, ValueError):
        pass
    try:
        return run_git("show", f"{ref}:{rel_path}")
    except subprocess.CalledProcessError:
        return None


def main(argv: Sequence[str] | None = None) -> int:
    args = parse_args(argv)
    if args.validate_changelog is not None:
        return run_validate_changelog(args.validate_changelog, tag=args.tag)

    previous_tag = args.previous_tag.strip()
    if not previous_tag and not args.no_auto_previous_tag:
        previous_tag = resolve_previous_tag(args.tag)

    changelog_section: str | None = None
    changelog_body = ""
    if args.changelog_mode == "required":
        assert args.changelog_file is not None
        if not args.changelog_file.is_file():
            print(f"error: changelog file not found: {args.changelog_file}", file=sys.stderr)
            return 1
        try:
            changelog_section, changelog_body = extract_changelog_section(
                args.changelog_file.read_text(encoding="utf-8"),
                version=args.tag,
            )
        except ChangelogError as exc:
            print(f"error: {exc}", file=sys.stderr)
            return 1
    elif args.changelog_mode == "prefer-unreleased" and args.changelog_file is not None:
        if args.changelog_file.is_file():
            try:
                changelog_section, changelog_body = extract_changelog_section(
                    args.changelog_file.read_text(encoding="utf-8"),
                    allow_unreleased=True,
                )
            except ChangelogError as exc:
                print(f"error: {exc}", file=sys.stderr)
                return 1
            if changelog_body and previous_tag:
                prev_content = read_git_file_at_ref(previous_tag, args.changelog_file)
                if prev_content is not None:
                    prev_sections, _ = parse_changelog_sections(prev_content)
                    prev_unreleased = next(
                        (sec.body for sec in prev_sections if sec.is_unreleased),
                        "",
                    )
                    delta_body = extract_unreleased_delta(changelog_body, prev_unreleased)
                    if delta_body:
                        if delta_body != changelog_body:
                            changelog_section = "Unreleased(delta)"
                        changelog_body = delta_body
                    else:
                        changelog_section = None
                        changelog_body = ""

    commits: list[Commit] = []
    attributions: dict[str, str] = {}
    revision_range = f"{previous_tag}..{args.tag}" if previous_tag else args.tag
    should_read_commits = bool(previous_tag) or not args.no_auto_previous_tag
    if should_read_commits:
        warn_if_release_history_diverged(previous_tag, args.tag)
        commits = read_commits(args.tag, previous_tag, max_commits=args.max_commits)
        if commits:
            attributions = collect_attributions(
                commits=commits,
                repository=args.repo,
                fixture_path=args.attributions_file,
            )

    if changelog_body:
        github_body = render_github_changelog_notes(
            changelog_body=changelog_body,
            commits=commits,
            attributions=attributions,
            repository=args.repo,
            tag=args.tag,
            previous_tag=previous_tag,
            repository_url=args.repository_url,
        )
        app_body = render_app_changelog_notes(changelog_body)
        source_label = f"CHANGELOG.md##{changelog_section}"
    elif args.no_auto_previous_tag and (not previous_tag or not commits):
        github_body = render_empty_dev_baseline_notes(
            commit_sha=args.tag,
            include_github_extras=True,
        )
        app_body = render_empty_dev_baseline_notes(
            commit_sha=args.tag,
            include_github_extras=False,
        )
        source_label = "fallback-empty-baseline"
    else:
        github_body = render_release_notes(
            commits=commits,
            attributions=attributions,
            repository=args.repo,
            tag=args.tag,
            previous_tag=previous_tag,
            repository_url=args.repository_url,
            include_github_extras=True,
        )
        app_body = render_release_notes(
            commits=commits,
            attributions=attributions,
            repository=args.repo,
            tag=args.tag,
            previous_tag=previous_tag,
            repository_url=args.repository_url,
            include_github_extras=False,
        )
        source_label = "git-commits"

    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(github_body, encoding="utf-8")
    if args.app_output is not None:
        args.app_output.parent.mkdir(parents=True, exist_ok=True)
        args.app_output.write_text(app_body, encoding="utf-8")

    contributors = collect_external_contributors(
        commits=commits,
        attributions=attributions,
        repository=args.repo,
    )
    app_hint = f", app={args.app_output}" if args.app_output is not None else ""
    print(
        f"wrote {args.output}{app_hint} (source={source_label}, {len(commits)} commits, "
        f"{len(contributors)} external contributors, range={revision_range})"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
