package repoguard

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"testing"
	"unicode/utf8"
)

const unreleasedHeading = "Unreleased"

var (
	changelogVersionSectionRe = regexp.MustCompile(`^##\s+([0-9]+\.[0-9]+\.[0-9]+)\s*$`)
	changelogAnyL2HeadingRe   = regexp.MustCompile(`^##\s+(.+?)\s*$`)
	changelogSubHeadingRe     = regexp.MustCompile(`^(#{3,6})\s+(.+?)\s*$`)
	changelogHTMLCommentRe    = regexp.MustCompile(`(?s)<!--.*?-->`)
	changelogDevTokenRe       = regexp.MustCompile(`(?:\b[A-Z]{2,}_[A-Z0-9_]{2,}\b|\b[a-z]+_[a-z]+_[a-z]+\b|\b[A-Za-z0-9_-]+\.(?:go|ts|tsx|js|jsx|mjs|cjs|css|py|sh|ps1|yml|yaml|wxs|nsh|kt|swift|dll|inf|cat)\b|\b(?:internal|cmd|frontend|tools|scripts|shared|sdk|build|packaging)/[A-Za-z0-9_./-]+\b)`)
	changelogConvCommitRe     = regexp.MustCompile(`(?i)^(?:[\x{1F300}-\x{1FAFF}\x{2600}-\x{27BF}\x{FE0F}\x{200D}]+\s*)*(?:feat|fix|perf|refactor|chore|ci|docs|test|build|style|revert)(?:\([^)]+\))?!?:`)
	changelogPRRefRe          = regexp.MustCompile(`\(#\d+\)`)
	changelogAtMentionRe      = regexp.MustCompile(`(?:^|[\s*_([（【,，:：])@[A-Za-z0-9][A-Za-z0-9-]{0,38}\b`)
)

var changelogLanguageHeadings = map[string]string{
	"中文":      "zh-CN",
	"简体中文":    "zh-CN",
	"中文说明":    "zh-CN",
	"更新说明":    "zh-CN",
	"zh":      "zh-CN",
	"zh-cn":   "zh-CN",
	"zh-hans": "zh-CN",
	"繁體中文":    "zh-TW",
	"繁体中文":    "zh-TW",
	"正體中文":    "zh-TW",
	"zh-tw":   "zh-TW",
	"zh-hant": "zh-TW",
	"english": "en-US",
	"en":      "en-US",
	"en-us":   "en-US",
	"日本語":     "ja-JP",
	"japanese": "ja-JP",
	"ja":      "ja-JP",
	"ja-jp":   "ja-JP",
	"deutsch": "de-DE",
	"german":  "de-DE",
	"de":      "de-DE",
	"de-de":   "de-DE",
	"русский": "ru-RU",
	"russian": "ru-RU",
	"ru":      "ru-RU",
	"ru-ru":   "ru-RU",
}

var changelogForbiddenTechHeadings = map[string]struct{}{
	"技术细节":                   {},
	"开发者说明":                  {},
	"内部改动":                   {},
	"完整提交记录":                 {},
	"底层细节":                   {},
	"technical details":      {},
	"developer notes":        {},
	"engineering details":    {},
	"internal changes":       {},
	"full changelog":         {},
	"implementation details": {},
}

type changelogSection struct {
	name         string
	isUnreleased bool
	body         string
}

func readRepoFile(t *testing.T, relPath string) string {
	t.Helper()
	_, currentFile, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("failed to locate current test file")
	}
	repoRoot := filepath.Clean(filepath.Join(filepath.Dir(currentFile), "..", ".."))
	fullPath := filepath.Join(repoRoot, filepath.FromSlash(relPath))
	raw, err := os.ReadFile(fullPath)
	if err != nil {
		t.Fatalf("read %s: %v", relPath, err)
	}
	return string(raw)
}

// TestChangelogUserFacingContract enforces that CHANGELOG.md maintains concise,
// plain-language bilingual release notes (### 中文 + ### English) with no
// technical detail sections or developer jargon.
func TestChangelogUserFacingContract(t *testing.T) {
	content := readRepoFile(t, "CHANGELOG.md")
	if errs := validateChangelogDocument(content); len(errs) > 0 {
		t.Fatalf("CHANGELOG.md violates user-facing release notes standard (see docs/code-standards.md §8):\n- %s",
			strings.Join(errs, "\n- "))
	}
}

func TestValidateUserFacingChangelogSectionUnit(t *testing.T) {
	cases := []struct {
		name       string
		section    string
		allowEmpty bool
		body       string
		wantValid  bool
	}{
		{
			name:    "valid bilingual user-facing release notes",
			section: "1.2.8",
			body: `
### 中文

- **新增**：提供可选的液态玻璃外观质感开关，并支持三档界面动效切换。
- **修复**：修复数据网格在空白列名场景下的更新异常。

### English

- **New**: Added an optional Liquid Glass appearance toggle and three UI motion tiers.
- **Fixed**: Fixed data grid updates when working with blank column names.
`,
			wantValid: true,
		},
		{
			name:       "empty Unreleased section is allowed",
			section:    unreleasedHeading,
			allowEmpty: true,
			body: `
### 中文

<!-- 发布前在此补充面向普通用户的更新摘要 -->

### English
`,
			wantValid: true,
		},
		{
			name:    "rejects technical details subsection",
			section: "1.2.8",
			body: `
### 中文

- **修复**：修复导出卡顿。

#### 技术细节

- 优化了后台缓冲逻辑。

### English

- **Fixed**: Fixed export stutter.
`,
			wantValid: false,
		},
		{
			name:    "rejects backticks and source paths",
			section: "1.2.8",
			body: `
### 中文

- **修复**：修改 ` + "`internal/app/methods_update.go`" + ` 中的 ` + "`ERROR_BUSY`" + `。

### English

- **Fixed**: Updated methods_update.go for better reliability.
`,
			wantValid: false,
		},
		{
			name:    "rejects nested sub-bullets and PR numbers",
			section: "1.2.8",
			body: `
### 中文

- **优化**：优化查询编辑器体验 (#1803)
  - 调整内部状态同步

### English

- **Improved**: Improved query editor responsiveness.
`,
			wantValid: false,
		},
		{
			name:    "rejects missing English section",
			section: "1.2.8",
			body: `
### 中文

- **新增**：新增导入进度提示。
`,
			wantValid: false,
		},
		{
			name:       "non-empty Unreleased must include both languages",
			section:    unreleasedHeading,
			allowEmpty: true,
			body: `
### 中文

- **新增**：新增导入进度提示。
`,
			wantValid: false,
		},
		{
			name:    "rejects emoji conventional commit prefix",
			section: "1.2.8",
			body: `
### 中文

- ✨ feat(redis): 重构监控面板

### English

- **Improved**: Redesigned the Redis monitor.
`,
			wantValid: false,
		},
		{
			name:    "rejects scopeless conventional commit prefix",
			section: "1.2.8",
			body: `
### 中文

- feat: 重构监控面板

### English

- **Improved**: Redesigned the Redis monitor.
`,
			wantValid: false,
		},
		{
			name:    "rejects bold and parenthesized @mention while allowing plain email",
			section: "1.2.8",
			body: `
### 中文

- **修复**：修复导出问题 (contributed by **@Alice**)

### English

- **Fixed**: Fixed export issues.
`,
			wantValid: false,
		},
		{
			name:    "rejects duplicate language heading",
			section: "1.2.8",
			body: `
### 中文

- **新增**：新增功能一。

### 中文

- **修复**：修复问题二。

### English

- **New**: Added feature one.
`,
			wantValid: false,
		},
		{
			name:    "rejects empty optional language heading",
			section: "1.2.8",
			body: `
### 中文

- **新增**：新增功能一。

### English

- **New**: Added feature one.

### 日本語
`,
			wantValid: false,
		},
		{
			name:    "allows normal contact email without false positive on @mention",
			section: "1.2.8",
			body: `
### 中文

- **优化**：支持在设置页填写 support@example.com 以便反馈问题。

### English

- **Improved**: Added support@example.com contact support in settings.
`,
			wantValid: true,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			errs := validateChangelogSection(tc.section, tc.body, tc.allowEmpty)
			if tc.wantValid && len(errs) > 0 {
				t.Fatalf("expected valid section, got errors:\n- %s", strings.Join(errs, "\n- "))
			}
			if !tc.wantValid && len(errs) == 0 {
				t.Fatal("expected validation errors, got none")
			}
		})
	}
}

func validateChangelogDocument(content string) []string {
	sections, errs := parseChangelogSections(content)
	if len(sections) == 0 {
		errs = append(errs, "CHANGELOG.md has no '## Unreleased' or '## X.Y.Z' sections")
		return errs
	}
	for _, sec := range sections {
		errs = append(errs, validateChangelogSection(sec.name, sec.body, sec.isUnreleased)...)
	}
	return errs
}

func parseChangelogSections(content string) ([]changelogSection, []string) {
	normalized := strings.ReplaceAll(strings.ReplaceAll(content, "\r\n", "\n"), "\r", "\n")
	var sections []changelogSection
	var errs []string
	seen := make(map[string]struct{})

	var cur *changelogSection
	var lines []string
	flush := func() {
		if cur != nil {
			cur.body = strings.TrimSpace(strings.Join(lines, "\n"))
			sections = append(sections, *cur)
		}
		cur = nil
		lines = nil
	}

	for idx, raw := range strings.Split(normalized, "\n") {
		lineNo := idx + 1
		if !strings.HasPrefix(raw, "###") {
			if m := changelogAnyL2HeadingRe.FindStringSubmatch(raw); len(m) == 2 {
				flush()
				headingText := strings.TrimSpace(m[1])
				if strings.EqualFold(headingText, unreleasedHeading) {
					if headingText != unreleasedHeading {
						errs = append(errs, fmt.Sprintf("line %d: use canonical heading '## %s' instead of '## %s'", lineNo, unreleasedHeading, headingText))
					}
					key := strings.ToLower(unreleasedHeading)
					if _, dup := seen[key]; dup {
						errs = append(errs, fmt.Sprintf("line %d: duplicate section '## %s'", lineNo, unreleasedHeading))
					}
					seen[key] = struct{}{}
					cur = &changelogSection{name: unreleasedHeading, isUnreleased: true}
					continue
				}
				if vm := changelogVersionSectionRe.FindStringSubmatch(raw); len(vm) == 2 {
					version := vm[1]
					if _, dup := seen[version]; dup {
						errs = append(errs, fmt.Sprintf("line %d: duplicate version section '## %s'", lineNo, version))
					}
					seen[version] = struct{}{}
					cur = &changelogSection{name: version}
					continue
				}
				errs = append(errs, fmt.Sprintf("line %d: invalid release heading '## %s' (expected '## %s' or '## X.Y.Z')", lineNo, headingText, unreleasedHeading))
				continue
			}
		}
		if cur != nil {
			lines = append(lines, raw)
		}
	}
	flush()
	return sections, errs
}

func validateChangelogSection(name, body string, allowEmpty bool) []string {
	cleaned := changelogHTMLCommentRe.ReplaceAllString(
		strings.ReplaceAll(strings.ReplaceAll(body, "\r\n", "\n"), "\r", "\n"),
		"",
	)
	var errs []string
	currentLang := ""
	inForbiddenSub := false
	seenLangs := make(map[string]struct{})
	bulletCounts := make(map[string]int)

	for idx, raw := range strings.Split(cleaned, "\n") {
		lineNo := idx + 1
		trimmed := strings.TrimSpace(raw)
		if trimmed == "" {
			continue
		}
		if m := changelogSubHeadingRe.FindStringSubmatch(trimmed); len(m) == 3 {
			hashes, rawTitle := m[1], strings.TrimSpace(m[2])
			lower := strings.ToLower(rawTitle)
			if _, forbidden := changelogForbiddenTechHeadings[lower]; forbidden {
				errs = append(errs, fmt.Sprintf("%s (line %d): technical details section '%s %s' is forbidden in GoNavi CHANGELOG.md", name, lineNo, hashes, rawTitle))
				currentLang = ""
				inForbiddenSub = true
				continue
			}
			lang, ok := changelogLanguageHeadings[lower]
			if !ok {
				errs = append(errs, fmt.Sprintf("%s (line %d): unrecognized subsection heading '%s %s' (use '### 中文' and '### English')", name, lineNo, hashes, rawTitle))
				currentLang = ""
				inForbiddenSub = true
				continue
			}
			if hashes != "###" {
				errs = append(errs, fmt.Sprintf("%s (line %d): language heading '%s %s' must use level-3 '###'", name, lineNo, hashes, rawTitle))
			}
			if _, dup := seenLangs[lang]; dup {
				errs = append(errs, fmt.Sprintf("%s (line %d): duplicate language subsection '%s %s' (%s)", name, lineNo, hashes, rawTitle, lang))
			}
			seenLangs[lang] = struct{}{}
			if _, exists := bulletCounts[lang]; !exists {
				bulletCounts[lang] = 0
			}
			currentLang = lang
			inForbiddenSub = false
			continue
		}

		if inForbiddenSub {
			continue
		}
		if currentLang == "" {
			errs = append(errs, fmt.Sprintf("%s (line %d): content must appear under '### 中文' or '### English': %q", name, lineNo, trimmed))
			continue
		}

		strippedStart := strings.TrimLeft(raw, " \t")
		indent := len(raw) - len(strippedStart)
		isBullet := strings.HasPrefix(strippedStart, "- ") || strings.HasPrefix(strippedStart, "* ")

		if indent > 0 && isBullet {
			errs = append(errs, fmt.Sprintf("%s (%s line %d): nested indented sub-bullet is forbidden in user-facing release notes: %q", name, currentLang, lineNo, trimmed))
			continue
		}
		if !isBullet {
			errs = append(errs, fmt.Sprintf("%s (%s line %d): user-facing notes must be flat '- ' bullet items: %q", name, currentLang, lineNo, trimmed))
			continue
		}

		bulletText := strings.TrimSpace(strippedStart[2:])
		if bulletText == "" {
			errs = append(errs, fmt.Sprintf("%s (%s line %d): empty bullet item is forbidden", name, currentLang, lineNo))
			continue
		}

		bulletCounts[currentLang]++

		if strings.Contains(trimmed, "`") {
			errs = append(errs, fmt.Sprintf("%s (%s line %d): backtick code syntax is forbidden in user-facing notes: %q", name, currentLang, lineNo, trimmed))
		}
		if tok := changelogDevTokenRe.FindString(trimmed); tok != "" {
			errs = append(errs, fmt.Sprintf("%s (%s line %d): developer/code identifier %q is forbidden in user-facing notes", name, currentLang, lineNo, tok))
		}
		if changelogConvCommitRe.MatchString(bulletText) {
			errs = append(errs, fmt.Sprintf("%s (%s line %d): raw conventional commit prefix is forbidden in user-facing notes: %q", name, currentLang, lineNo, trimmed))
		}
		if changelogPRRefRe.MatchString(bulletText) {
			errs = append(errs, fmt.Sprintf("%s (%s line %d): pull request number reference is forbidden in user-facing notes: %q", name, currentLang, lineNo, trimmed))
		}
		if changelogAtMentionRe.MatchString(bulletText) {
			errs = append(errs, fmt.Sprintf("%s (%s line %d): contributor @mention is forbidden in user-facing notes: %q", name, currentLang, lineNo, trimmed))
		}

		maxRunes := 240
		if currentLang == "zh-CN" || currentLang == "zh-TW" || currentLang == "ja-JP" {
			maxRunes = 130
		}
		if n := utf8.RuneCountInString(trimmed); n > maxRunes {
			errs = append(errs, fmt.Sprintf("%s (%s line %d): bullet too long for end users (%d > %d chars); keep each highlight concise", name, currentLang, lineNo, n, maxRunes))
		}
	}

	totalBullets := 0
	for _, count := range bulletCounts {
		totalBullets += count
	}
	if allowEmpty && totalBullets == 0 {
		return errs
	}
	if bulletCounts["zh-CN"] == 0 {
		errs = append(errs, fmt.Sprintf("%s: missing user-facing bullets under '### 中文'", name))
	}
	if bulletCounts["en-US"] == 0 {
		errs = append(errs, fmt.Sprintf("%s: missing user-facing bullets under '### English'", name))
	}
	for lang, count := range bulletCounts {
		if lang != "zh-CN" && lang != "en-US" && count == 0 {
			errs = append(errs, fmt.Sprintf("%s: declared language subsection '%s' has no bullet items", name, lang))
		}
	}
	return errs
}
