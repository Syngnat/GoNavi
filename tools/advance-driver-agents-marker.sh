#!/usr/bin/env bash
set -euo pipefail

# GoNavi-DriverAgents 是纯资产仓库，默认分支只有 initial commit。
# GitHub 用被 tag 的 commit 时间作为 release created_at 并据此排序 /releases 页面，
# 因此每次 dev 发布都先推进目标仓库的 dev marker 分支，再让 dev-latest tag 指向它。
#
# 认证通过 git http.extraheader 注入，绝不把 token 写入 remote URL 或 .git/config，
# 临时工作目录在进程退出时通过 trap 清理。

: "${DRIVER_TOKEN:?DRIVER_TOKEN is required}"
: "${SOURCE_SHA:?SOURCE_SHA is required}"
: "${DEV_VERSION:?DEV_VERSION is required}"

REPO_URL="${DRIVER_AGENTS_REPO_URL:-https://github.com/Syngnat/GoNavi-DriverAgents.git}"
SOURCE_REPO="${SOURCE_REPOSITORY:-Syngnat/GoNavi}"
WORK_BASE="${RUNNER_TEMP:-${TMPDIR:-/tmp}}"
WORK_DIR="$(mktemp -d "${WORK_BASE%/}/driver-agents-marker.XXXXXX")"
trap 'rm -rf "$WORK_DIR"' EXIT

AUTH_HEADER="AUTHORIZATION: basic $(printf 'x-access-token:%s' "$DRIVER_TOKEN" | base64 | tr -d '\r\n')"
git_auth() {
  git -c "http.extraheader=${AUTH_HEADER}" "$@"
}

git_auth clone --depth 1 --branch main "$REPO_URL" "$WORK_DIR"
cd "$WORK_DIR"
git config user.name "GoNavi Dev Release Bot"
git config user.email "gonavi-dev-release@users.noreply.github.com"
git checkout -B dev origin/main

python3 - "$SOURCE_REPO" "$SOURCE_SHA" "$DEV_VERSION" > dev-latest.json <<'PYEOF'
import json
import sys
from datetime import datetime, timezone

source_repo, source_sha, version = sys.argv[1], sys.argv[2], sys.argv[3]
print(json.dumps({
    "sourceRepository": source_repo,
    "sourceCommit": source_sha,
    "version": version,
    "publishedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
}, ensure_ascii=False, indent=2))
PYEOF

git add dev-latest.json
git commit -m "chore: dev-latest marker ${DEV_VERSION} (${SOURCE_SHA:0:7})"
git_auth push --force origin dev
echo "marker branch dev advanced to $(git rev-parse HEAD)"
