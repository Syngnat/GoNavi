#!/usr/bin/env python3
"""Parse and validate GoNavi's user-facing bilingual CHANGELOG.md contract.

Rules enforced here mirror internal/repoguard/changelog_contract_test.go:
- Only `## Unreleased` and `## X.Y.Z` release headings are permitted.
- Every release section (and any non-empty `## Unreleased` draft) must provide
  plain-language end-user summaries under both `### 中文` and `### English`.
- Technical detail subsections (`#### 技术细节` / `#### Technical Details`) are
  intentionally forbidden in GoNavi's CHANGELOG.md.
- Developer jargon (backticks, code identifiers, source paths, nested technical
  sub-bullets, conventional commit prefixes, PR refs, or @mentions) is rejected.
"""

from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass
from typing import Iterable


UNRELEASED_HEADING = "Unreleased"
VERSION_SECTION_RE = re.compile(r"^##\s+([0-9]+\.[0-9]+\.[0-9]+)\s*$")
ANY_L2_HEADING_RE = re.compile(r"^##\s+(.+?)\s*$")
SUB_HEADING_RE = re.compile(r"^(#{3,6})\s+(.+?)\s*$")
HTML_COMMENT_RE = re.compile(r"<!--[\s\S]*?-->")

# Developer jargon patterns forbidden in user-facing release notes.
DEV_TOKEN_RE = re.compile(
    r"(?:"
    r"\b[A-Z]{2,}_[A-Z0-9_]{2,}\b"
    r"|\b[a-z]+_[a-z]+_[a-z]+\b"
    r"|\b[A-Za-z0-9_-]+\.(?:go|ts|tsx|js|jsx|mjs|cjs|css|py|sh|ps1|yml|yaml|wxs|nsh|kt|swift|dll|inf|cat)\b"
    r"|\b(?:internal|cmd|frontend|tools|scripts|shared|sdk|build|packaging)/[A-Za-z0-9_./-]+\b"
    r")"
)
CONVENTIONAL_COMMIT_RE = re.compile(
    r"^(?:[\U0001F300-\U0001FAFF\u2600-\u27BF\uFE0F\u200D]+\s*)*"
    r"(?:feat|fix|perf|refactor|chore|ci|docs|test|build|style|revert)(?:\([^)]+\))?!?:\s*",
    re.IGNORECASE,
)
PR_REF_RE = re.compile(r"\(#\d+\)")
AT_MENTION_RE = re.compile(r"(?:^|[\s*_([（【,，:：])@[A-Za-z0-9][A-Za-z0-9-]{0,38}\b")

REQUIRED_LANGUAGE_KEYS = ("zh-CN", "en-US")

LANGUAGE_HEADINGS: dict[str, str] = {
    "中文": "zh-CN",
    "简体中文": "zh-CN",
    "中文说明": "zh-CN",
    "更新说明": "zh-CN",
    "zh": "zh-CN",
    "zh-cn": "zh-CN",
    "zh-hans": "zh-CN",
    "繁體中文": "zh-TW",
    "繁体中文": "zh-TW",
    "正體中文": "zh-TW",
    "zh-tw": "zh-TW",
    "zh-hant": "zh-TW",
    "english": "en-US",
    "en": "en-US",
    "en-us": "en-US",
    "日本語": "ja-JP",
    "japanese": "ja-JP",
    "ja": "ja-JP",
    "ja-jp": "ja-JP",
    "deutsch": "de-DE",
    "german": "de-DE",
    "de": "de-DE",
    "de-de": "de-DE",
    "русский": "ru-RU",
    "russian": "ru-RU",
    "ru": "ru-RU",
    "ru-ru": "ru-RU",
}

FORBIDDEN_TECHNICAL_HEADINGS = frozenset(
    {
        "技术细节",
        "开发者说明",
        "内部改动",
        "完整提交记录",
        "底层细节",
        "technical details",
        "developer notes",
        "engineering details",
        "internal changes",
        "full changelog",
        "implementation details",
    }
)


class ChangelogError(ValueError):
    """Raised when CHANGELOG.md is missing an expected section or violates contract."""


@dataclass(frozen=True)
class ChangelogSection:
    name: str
    is_unreleased: bool
    body: str
    start_line: int


def normalize_release_version(tag_or_version: str) -> str:
    value = tag_or_version.strip()
    if value.lower().startswith("v") and len(value) > 1 and value[1].isdigit():
        return value[1:]
    return value


def strip_html_comments(text: str) -> str:
    return HTML_COMMENT_RE.sub("", text)


def parse_changelog_sections(content: str) -> tuple[list[ChangelogSection], list[str]]:
    """Split CHANGELOG.md into top-level `## Unreleased` and `## X.Y.Z` sections."""
    normalized = content.replace("\r\n", "\n").replace("\r", "\n")
    sections: list[ChangelogSection] = []
    errors: list[str] = []
    seen_names: set[str] = set()

    current_name: str | None = None
    current_unreleased = False
    current_start = 1
    current_lines: list[str] = []

    def flush() -> None:
        nonlocal current_name, current_unreleased, current_start, current_lines
        if current_name is not None:
            sections.append(
                ChangelogSection(
                    name=current_name,
                    is_unreleased=current_unreleased,
                    body="\n".join(current_lines).strip(),
                    start_line=current_start,
                )
            )
        current_name = None
        current_unreleased = False
        current_lines = []

    for line_no, raw in enumerate(normalized.splitlines(), start=1):
        l2_match = ANY_L2_HEADING_RE.match(raw)
        if l2_match and not raw.startswith("###"):
            flush()
            heading_text = l2_match.group(1).strip()
            if heading_text.casefold() == UNRELEASED_HEADING.casefold():
                if heading_text != UNRELEASED_HEADING:
                    errors.append(
                        f"line {line_no}: use canonical heading '## {UNRELEASED_HEADING}' instead of '## {heading_text}'"
                    )
                key = UNRELEASED_HEADING.casefold()
                if key in seen_names:
                    errors.append(f"line {line_no}: duplicate section '## {UNRELEASED_HEADING}'")
                seen_names.add(key)
                current_name = UNRELEASED_HEADING
                current_unreleased = True
                current_start = line_no
                continue

            ver_match = VERSION_SECTION_RE.match(raw)
            if ver_match:
                version = ver_match.group(1)
                if version in seen_names:
                    errors.append(f"line {line_no}: duplicate version section '## {version}'")
                seen_names.add(version)
                current_name = version
                current_unreleased = False
                current_start = line_no
                continue

            errors.append(
                f"line {line_no}: invalid release heading '## {heading_text}' "
                f"(expected '## {UNRELEASED_HEADING}' or '## X.Y.Z')"
            )
            continue

        if current_name is not None:
            current_lines.append(raw)

    flush()
    return sections, errors


def validate_changelog_section(
    name: str,
    body: str,
    *,
    allow_empty: bool = False,
) -> list[str]:
    """Validate a single CHANGELOG.md section against user-facing bilingual rules."""
    cleaned_body = strip_html_comments(body.replace("\r\n", "\n").replace("\r", "\n"))
    errors: list[str] = []
    current_lang: str | None = None
    in_forbidden_sub = False
    seen_langs: set[str] = set()
    bullet_counts: dict[str, int] = {}

    for line_no, raw in enumerate(cleaned_body.splitlines(), start=1):
        trimmed = raw.strip()
        if not trimmed:
            continue

        sub_match = SUB_HEADING_RE.match(trimmed)
        if sub_match:
            hashes, raw_title = sub_match.group(1), sub_match.group(2).strip()
            title_lower = raw_title.casefold()
            if title_lower in FORBIDDEN_TECHNICAL_HEADINGS:
                errors.append(
                    f"{name} (line {line_no}): technical details section '{hashes} {raw_title}' "
                    "is forbidden in GoNavi CHANGELOG.md"
                )
                current_lang = None
                in_forbidden_sub = True
                continue
            lang = LANGUAGE_HEADINGS.get(title_lower)
            if lang is None:
                errors.append(
                    f"{name} (line {line_no}): unrecognized subsection heading '{hashes} {raw_title}' "
                    "(use '### 中文' and '### English')"
                )
                current_lang = None
                in_forbidden_sub = True
                continue
            if hashes != "###":
                errors.append(
                    f"{name} (line {line_no}): language heading '{hashes} {raw_title}' must use level-3 '###'"
                )
            if lang in seen_langs:
                errors.append(
                    f"{name} (line {line_no}): duplicate language subsection '{hashes} {raw_title}' ({lang})"
                )
            seen_langs.add(lang)
            current_lang = lang
            in_forbidden_sub = False
            bullet_counts.setdefault(lang, 0)
            continue

        if in_forbidden_sub:
            continue

        if current_lang is None:
            errors.append(
                f"{name} (line {line_no}): content must appear under '### 中文' or '### English': {trimmed!r}"
            )
            continue

        stripped_start = raw.lstrip(" \t")
        indent = len(raw) - len(stripped_start)
        is_bullet = stripped_start.startswith("- ") or stripped_start.startswith("* ")

        if indent > 0 and is_bullet:
            errors.append(
                f"{name} ({current_lang} line {line_no}): nested indented sub-bullet is forbidden "
                f"in user-facing release notes: {trimmed!r}"
            )
            continue

        if not is_bullet:
            errors.append(
                f"{name} ({current_lang} line {line_no}): user-facing notes must be flat '- ' bullet items: {trimmed!r}"
            )
            continue

        bullet_text = stripped_start[2:].strip()
        if not bullet_text:
            errors.append(f"{name} ({current_lang} line {line_no}): empty bullet item is forbidden")
            continue

        bullet_counts[current_lang] = bullet_counts.get(current_lang, 0) + 1

        if "`" in trimmed:
            errors.append(
                f"{name} ({current_lang} line {line_no}): backtick code syntax is forbidden "
                f"in user-facing notes: {trimmed!r}"
            )
        dev_match = DEV_TOKEN_RE.search(trimmed)
        if dev_match:
            errors.append(
                f"{name} ({current_lang} line {line_no}): developer/code identifier "
                f"{dev_match.group(0)!r} is forbidden in user-facing notes"
            )
        if CONVENTIONAL_COMMIT_RE.search(bullet_text):
            errors.append(
                f"{name} ({current_lang} line {line_no}): raw conventional commit prefix "
                f"is forbidden in user-facing notes: {trimmed!r}"
            )
        if PR_REF_RE.search(bullet_text):
            errors.append(
                f"{name} ({current_lang} line {line_no}): pull request number reference "
                f"is forbidden in user-facing notes: {trimmed!r}"
            )
        if AT_MENTION_RE.search(bullet_text):
            errors.append(
                f"{name} ({current_lang} line {line_no}): contributor @mention "
                f"is forbidden in user-facing notes: {trimmed!r}"
            )

        max_chars = 130 if current_lang in {"zh-CN", "zh-TW", "ja-JP"} else 240
        if len(trimmed) > max_chars:
            errors.append(
                f"{name} ({current_lang} line {line_no}): bullet too long for end users "
                f"({len(trimmed)} > {max_chars} chars); keep each highlight concise"
            )

    total_bullets = sum(bullet_counts.values())
    if allow_empty and total_bullets == 0:
        return errors

    if bullet_counts.get("zh-CN", 0) == 0:
        errors.append(f"{name}: missing user-facing bullets under '### 中文'")
    if bullet_counts.get("en-US", 0) == 0:
        errors.append(f"{name}: missing user-facing bullets under '### English'")
    for lang, count in bullet_counts.items():
        if lang not in REQUIRED_LANGUAGE_KEYS and count == 0:
            errors.append(f"{name}: declared language subsection '{lang}' has no bullet items")
    return errors


def validate_changelog_document(content: str) -> list[str]:
    """Validate an entire CHANGELOG.md file."""
    sections, errors = parse_changelog_sections(content)
    if not sections:
        errors.append("CHANGELOG.md has no '## Unreleased' or '## X.Y.Z' sections")
        return errors

    for section in sections:
        errors.extend(
            validate_changelog_section(
                section.name,
                section.body,
                allow_empty=section.is_unreleased,
            )
        )
    return errors


def _has_any_bullets(body: str) -> bool:
    cleaned = strip_html_comments(body.replace("\r\n", "\n").replace("\r", "\n"))
    for raw in cleaned.splitlines():
        stripped = raw.lstrip(" \t")
        if (stripped.startswith("- ") or stripped.startswith("* ")) and stripped[2:].strip():
            return True
    return False


def _clean_extracted_body(body: str) -> str:
    cleaned = strip_html_comments(body.replace("\r\n", "\n").replace("\r", "\n"))
    lines: list[str] = []
    blank_run = 0
    for raw in cleaned.splitlines():
        stripped_right = raw.rstrip()
        if not stripped_right.strip():
            blank_run += 1
            if blank_run <= 1 and lines:
                lines.append("")
            continue
        blank_run = 0
        lines.append(stripped_right)
    return "\n".join(lines).strip()


def extract_changelog_section(
    content: str,
    *,
    version: str = "",
    allow_unreleased: bool = False,
) -> tuple[str | None, str]:
    """Extract and validate a target version section or `## Unreleased` draft.

    - When `version` is non-empty (stable release), `## <version>` MUST exist
      and pass the bilingual user-facing contract; otherwise ChangelogError is
      raised.
    - When `allow_unreleased=True` (dev channel), returns `("Unreleased", body)`
      when `## Unreleased` has non-empty user bullets (and validates it), or
      `(None, "")` when absent/empty so callers can fall back to commits.
    """
    sections, parse_errors = parse_changelog_sections(content)
    if parse_errors:
        raise ChangelogError("Invalid CHANGELOG.md structure:\n- " + "\n- ".join(parse_errors))

    if version.strip():
        target = normalize_release_version(version)
        matched = next((sec for sec in sections if not sec.is_unreleased and sec.name == target), None)
        if matched is None:
            raise ChangelogError(
                f"CHANGELOG.md has no section '## {target}' for release {version.strip()}"
            )
        errs = validate_changelog_section(matched.name, matched.body, allow_empty=False)
        if errs:
            raise ChangelogError(
                f"CHANGELOG.md section '## {target}' violates user-facing release notes standard:\n- "
                + "\n- ".join(errs)
            )
        return matched.name, _clean_extracted_body(matched.body)

    if allow_unreleased:
        unreleased = next((sec for sec in sections if sec.is_unreleased), None)
        if unreleased is None or not _has_any_bullets(unreleased.body):
            return None, ""
        errs = validate_changelog_section(unreleased.name, unreleased.body, allow_empty=False)
        if errs:
            raise ChangelogError(
                "CHANGELOG.md section '## Unreleased' violates user-facing release notes standard:\n- "
                + "\n- ".join(errs)
            )
        return unreleased.name, _clean_extracted_body(unreleased.body)

    raise ChangelogError("either version or allow_unreleased must be specified")


def _parse_language_bullets(body: str) -> list[tuple[str, str, list[str]]]:
    """Parse a section body into ordered (heading_line, lang_key, bullet_lines)."""
    cleaned = strip_html_comments(body.replace("\r\n", "\n").replace("\r", "\n"))
    groups: list[tuple[str, str, list[str]]] = []
    current_bullets: list[str] | None = None
    for raw in cleaned.splitlines():
        trimmed = raw.strip()
        if not trimmed:
            continue
        sub_match = SUB_HEADING_RE.match(trimmed)
        if sub_match:
            hashes, raw_title = sub_match.group(1), sub_match.group(2).strip()
            lang = LANGUAGE_HEADINGS.get(raw_title.casefold()) if hashes == "###" else None
            if lang is not None:
                current_bullets = []
                groups.append((f"### {raw_title}", lang, current_bullets))
            else:
                current_bullets = None
            continue
        if current_bullets is None:
            continue
        stripped_start = raw.lstrip(" \t")
        if (stripped_start.startswith("- ") or stripped_start.startswith("* ")) and stripped_start[2:].strip():
            current_bullets.append(raw.rstrip())
    return groups


def _normalize_bullet_key(line: str) -> str:
    stripped = line.lstrip(" \t")
    if stripped.startswith("- ") or stripped.startswith("* "):
        stripped = stripped[2:]
    return " ".join(stripped.strip().split())


def extract_unreleased_delta(current_body: str, previous_body: str) -> str:
    """Return only bullets in current_body that were not already in previous_body."""
    cleaned_current = _clean_extracted_body(current_body)
    if not cleaned_current:
        return ""
    if not previous_body.strip():
        return cleaned_current

    prev_by_lang: dict[str, Counter[str]] = {}
    for _, lang, bullets in _parse_language_bullets(previous_body):
        bucket = prev_by_lang.setdefault(lang, Counter())
        for bullet in bullets:
            bucket[_normalize_bullet_key(bullet)] += 1

    if not any(prev_by_lang.values()):
        return cleaned_current

    blocks: list[str] = []
    for heading, lang, bullets in _parse_language_bullets(cleaned_current):
        remaining = Counter(prev_by_lang.get(lang, Counter()))
        added: list[str] = []
        for bullet in bullets:
            key = _normalize_bullet_key(bullet)
            if remaining.get(key, 0) > 0:
                remaining[key] -= 1
                continue
            added.append(bullet)
        if added:
            blocks.append(f"{heading}\n\n" + "\n".join(added))
    return "\n\n".join(blocks).strip()


def format_errors(errors: Iterable[str]) -> str:
    return "\n".join(f"- {err}" for err in errors)
