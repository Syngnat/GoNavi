---
name: gonavi-release-workflow
description: >-
  Sync GoNavi branches from origin/dev, batch commits, create Ready PRs with
  mandatory verification evidence and CI Gate auto-merge, and monitor Dev Build
  and Dev Publish (`dev-latest`). Activate whenever the user says '发dev',
  '监测CI', '提PR', '合入dev', '更新最新代码', or '分批提交'.
---

# GoNavi 分支同步、PR 合入与 dev 发版流程

## 1. 同步最新代码（未指定分支时）

1. `git fetch origin dev` 拉取 `origin/dev` 最新提交；
2. 基于最新 `origin/dev` 新建工作分支（命名延续 `dev-<主题>` 系列）；
3. 迁移本地改动：未提交修改随工作区带过去；已提交改动用 `cherry-pick`。
4. 未经用户明确要求，不主动 `commit`、不主动 `push`。

## 2. 提交与更新日志规范

- 遵循 `CONTRIBUTING.md`：`emoji type(scope): 中文描述`（可搭配 `git-commit-message-cn`）。
- commit body 写清根因、用户可见变化、验证命令与未运行项。
- 面向用户的显著功能/优化/修复同步补充到根目录 `CHANGELOG.md` 的 `## Unreleased`（`### 中文` + `### English`，面向普通用户的一句话摘要；禁止 `#### 技术细节` / `#### Technical Details`、反引号、文件路径、代码标识符与嵌套技术子项；详见 `docs/code-standards.md` §8）。
- 正式打 `vX.Y.Z` tag 前须将 `## Unreleased` 收口为 `## X.Y.Z` 并通过 `python3 tools/generate-release-notes.py --validate-changelog CHANGELOG.md --tag vX.Y.Z` 与 `go test -count=1 ./internal/repoguard/...`。
- 改了 `shared/i18n/*.json` 必须同步全部 6 语言并运行 `go generate ./shared/i18n` 提交最新 `shared/i18n/catalog.zip`。

## 3. 创建 PR 与自动合并

1. 必须使用 `.github/pull_request_template.md`，写清：**旧代码失败证据、新代码通过证据、跑过的测试、未运行项、安全确认**。无证据不进入 review。
2. 受命创建的 PR 默认设为 **Ready（非 Draft）** 并开启自动合并：
   ```bash
   gh pr merge <pr> --auto --merge
   ```
   等待 `CI Gate` 通过后按 Merge commit 合入，**禁止绕过分支保护门禁**。
3. 正式发版与打 tag 仍由维护者决定（分支保护规则见 `docs/branch-protection.md`）。

## 4. 监测 dev 发版 CI

1. PR 合入 `dev` 后，查触发的 `Dev Build`、`Backend Tests`、`Docker Images` run ID，用后台 `gh run watch <id> --interval 45 --exit-status` 监测（**禁止用 shell sleep 轮询**）。
2. 若出现 GitHub 托管 runner 排队超时取消（如 `macos-15` 0 step cancelled），直接 `gh run rerun <id> --failed` 重跑失败 job 并继续监测。
3. `Dev Build` 全绿后，定位自动触发的 `Dev Publish`（`dev-publish.yml`）并用 `gh run watch` 监测至完成。
4. 最后用 `gh release view dev-latest` 核验 `targetCommitish` 与关键产物已更新。
