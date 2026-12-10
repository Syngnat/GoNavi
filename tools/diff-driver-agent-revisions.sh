#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$SCRIPT_DIR"

DEFAULT_DRIVERS=(mariadb oceanbase diros starrocks sphinx sqlserver sqlite duckdb dameng kingbase highgo vastbase opengauss gaussdb iris cache mongodb tdengine iotdb clickhouse elasticsearch trino kafka rocketmq pulsar)
# shellcheck source=tools/datasource-registry.sh
source "$SCRIPT_DIR/tools/datasource-registry.sh"
load_datasource_registry "$SCRIPT_DIR"
DEFAULT_DRIVERS+=("${REGISTRY_DRIVERS[@]}")

usage() {
  cat <<'EOF'
用法：
  ./tools/diff-driver-agent-revisions.sh --base <ref> --head <ref> --platform <GOOS/GOARCH> [--drivers <csv>] [--base-manifest <json>] [--head-revisions <go-file>]

输出：
  逗号分隔的 driver-agent 列表；当 base/head 在当前 runner + 指定平台上生成出的 revision 完全一致时输出空行。

说明：
  该脚本会对比 base/head 在指定平台上的 driver-agent revision，并按实际 revision 差异判定哪些驱动必须重建。
  当提供 --base-manifest 或 --head-revisions 时会直接复用已校验的 revision 映射，避免重复创建 git worktree 与全量 go list。
EOF
}

join_drivers() {
  local IFS=,
  echo "$*"
}

public_driver_name() {
  case "$1" in
    diros) echo "doris" ;;
    *) echo "$1" ;;
  esac
}

normalize_driver_name() {
  local value
  value="$(printf '%s' "${1:-}" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')"
  case "$value" in
    doris|diros) echo "diros" ;;
    mariadb|oceanbase|starrocks|sphinx|sqlserver|sqlite|duckdb|dameng|kingbase|highgo|vastbase|opengauss|gaussdb|iris|cache|mongodb|tdengine|iotdb|clickhouse|elasticsearch|trino|kafka|rocketmq|pulsar)
      echo "$value"
      ;;
    *)
      registry_normalize_driver "$value"
      ;;
  esac
}

extract_revision() {
  local file="$1"
  local driver="$2"
  awk -v target="$driver" '
    $0 ~ "\"" target "\"" {
      if (match($0, /"src-[^"]+"/)) {
        print substr($0, RSTART + 1, RLENGTH - 2)
        exit
      }
    }
  ' "$file"
}

# 与 tools/generate-driver-agent-revisions.sh 的 should_include_source_file 与依赖边界严格对齐：
# 只有这些路径可能影响任一驱动的 revision 指纹；若 base..head 均未触及，revision 必然一致。
path_can_affect_driver_revision() {
  local path="$1"
  case "$path" in
    *_test.go|internal/db/driver_agent_revisions_gen.go)
      return 1
      ;;
    cmd/optional-driver-agent/*|\
    internal/db/*|\
    internal/hivesql/*|\
    internal/datasource/*|\
    third_party/*|\
    go.mod|\
    go.sum|\
    tools/generate-driver-agent-revisions.sh|\
    tools/datasource-registry.sh|\
    tools/datasource-registry.py)
      return 0
      ;;
    *)
      return 1
      ;;
  esac
}

extract_base_revisions_from_manifest() {
  local manifest_file="$1"
  local platform="$2"
  local output_file="$3"
  python3 - "$manifest_file" "$platform" "$output_file" <<'PY'
import json
import sys
from pathlib import Path

manifest_path = Path(sys.argv[1])
platform = sys.argv[2]
output_path = Path(sys.argv[3])

data = json.loads(manifest_path.read_text(encoding="utf-8"))
assets = data.get("assets")
if not isinstance(assets, dict) or not assets:
    raise SystemExit(1)

revisions: dict[str, str] = {}
for meta in assets.values():
    if not isinstance(meta, dict):
        continue
    if str(meta.get("platform") or "").strip() != platform:
        continue
    driver = str(meta.get("driver") or "").strip().lower()
    if driver == "doris":
        driver = "diros"
    rev = str(meta.get("agentRevision") or "").strip()
    if not driver or not rev.startswith("src-"):
        continue
    existing = revisions.get(driver)
    if existing is not None and existing != rev:
        # 同一驱动多变体（如 mongodb v1/v2）revision 不一致时回退源码重算
        raise SystemExit(1)
    revisions[driver] = rev

if not revisions:
    raise SystemExit(1)

lines = [f'\t\t"{driver}": "{rev}",\n' for driver, rev in sorted(revisions.items())]
output_path.write_text("".join(lines), encoding="utf-8")
PY
}

base_ref=""
head_ref=""
target_platform=""
driver_csv=""
base_manifest=""
head_revisions_file=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --base)
      base_ref="${2:-}"
      shift 2
      ;;
    --head)
      head_ref="${2:-}"
      shift 2
      ;;
    --platform)
      target_platform="${2:-}"
      shift 2
      ;;
    --drivers)
      driver_csv="${2:-}"
      shift 2
      ;;
    --base-manifest)
      base_manifest="${2:-}"
      shift 2
      ;;
    --head-revisions)
      head_revisions_file="${2:-}"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "未知参数：$1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

if [[ -z "$base_ref" || -z "$head_ref" || -z "$target_platform" ]]; then
  usage >&2
  exit 1
fi
if [[ "$target_platform" != */* ]]; then
  echo "--platform 参数格式错误，应为 GOOS/GOARCH，例如 darwin/arm64" >&2
  exit 1
fi

if ! git rev-parse --verify "${base_ref}^{commit}" >/dev/null 2>&1; then
  echo "无法解析 base ref：$base_ref" >&2
  exit 1
fi
if ! git rev-parse --verify "${head_ref}^{commit}" >/dev/null 2>&1; then
  echo "无法解析 head ref：$head_ref" >&2
  exit 1
fi

base_commit="$(git rev-parse "${base_ref}^{commit}")"
head_commit="$(git rev-parse "${head_ref}^{commit}")"

if [[ "$base_commit" == "$head_commit" ]]; then
  echo ""
  exit 0
fi

declare -a drivers_to_compare=()
if [[ -n "$driver_csv" ]]; then
  seen="|"
  IFS=',' read -r -a raw_drivers <<< "$driver_csv"
  for raw_driver in "${raw_drivers[@]}"; do
    driver="$(normalize_driver_name "$raw_driver")" || continue
    if [[ "$seen" == *"|$driver|"* ]]; then
      continue
    fi
    drivers_to_compare+=("$driver")
    seen="${seen}${driver}|"
  done
else
  drivers_to_compare=("${DEFAULT_DRIVERS[@]}")
fi

if [[ ${#drivers_to_compare[@]} -eq 0 ]]; then
  echo ""
  exit 0
fi

# 快路径：若 base..head 未改动任何参与 revision 计算的文件，跳过 worktree 与 go list。
has_revision_affecting_change=false
while IFS= read -r changed_path; do
  [[ -n "$changed_path" ]] || continue
  if path_can_affect_driver_revision "$changed_path"; then
    has_revision_affecting_change=true
    break
  fi
done < <(git diff --name-only "$base_commit" "$head_commit")

if [[ "$has_revision_affecting_change" != "true" ]]; then
  echo ""
  exit 0
fi

base_worktree=""
head_worktree=""
manifest_base_file=""

cleanup() {
  if [[ -n "$base_worktree" ]]; then
    git worktree remove --force "$base_worktree" >/dev/null 2>&1 || true
    rm -rf "$base_worktree"
  fi
  if [[ -n "$head_worktree" ]]; then
    git worktree remove --force "$head_worktree" >/dev/null 2>&1 || true
    rm -rf "$head_worktree"
  fi
  if [[ -n "$manifest_base_file" ]]; then
    rm -f "$manifest_base_file"
  fi
}
trap cleanup EXIT

base_file=""
if [[ -n "$base_manifest" && -s "$base_manifest" ]]; then
  manifest_base_file="$(mktemp "${TMPDIR:-/tmp}/gonavi-driver-rev-manifest-base.XXXXXX")"
  if extract_base_revisions_from_manifest "$base_manifest" "$target_platform" "$manifest_base_file"; then
    manifest_covers_all=true
    for driver in "${drivers_to_compare[@]}"; do
      if ! registry_driver_platform_supported "$driver" "$target_platform"; then
        continue
      fi
      if [[ "$driver" == "duckdb" && "$target_platform" == windows/* && "$target_platform" != "windows/amd64" ]]; then
        continue
      fi
      if [[ -z "$(extract_revision "$manifest_base_file" "$driver")" ]]; then
        manifest_covers_all=false
        break
      fi
    done
    if [[ "$manifest_covers_all" == "true" ]]; then
      base_file="$manifest_base_file"
    fi
  fi
fi

head_file=""
if [[ -n "$head_revisions_file" && -s "$head_revisions_file" ]]; then
  head_covers_all=true
  for driver in "${drivers_to_compare[@]}"; do
    if ! registry_driver_platform_supported "$driver" "$target_platform"; then
      continue
    fi
    if [[ -z "$(extract_revision "$head_revisions_file" "$driver")" ]]; then
      head_covers_all=false
      break
    fi
  done
  if [[ "$head_covers_all" == "true" ]]; then
    head_file="$head_revisions_file"
  fi
fi

generate_revisions() {
  local worktree="$1"
  (
    cd "$worktree"
    if [[ -n "$driver_csv" ]]; then
      bash ./tools/generate-driver-agent-revisions.sh --platform "$target_platform" --drivers "$driver_csv" >/dev/null
    else
      bash ./tools/generate-driver-agent-revisions.sh --platform "$target_platform" >/dev/null
    fi
  )
}

base_pid=""
head_pid=""
if [[ -z "$base_file" ]]; then
  base_worktree="$(mktemp -d "${TMPDIR:-/tmp}/gonavi-driver-rev-base.XXXXXX")"
  git worktree add --detach "$base_worktree" "$base_commit" >/dev/null
  generate_revisions "$base_worktree" &
  base_pid=$!
  base_file="$base_worktree/internal/db/driver_agent_revisions_gen.go"
fi

if [[ -z "$head_file" ]]; then
  head_worktree="$(mktemp -d "${TMPDIR:-/tmp}/gonavi-driver-rev-head.XXXXXX")"
  git worktree add --detach "$head_worktree" "$head_commit" >/dev/null
  generate_revisions "$head_worktree" &
  head_pid=$!
  head_file="$head_worktree/internal/db/driver_agent_revisions_gen.go"
fi

if [[ -n "$base_pid" ]]; then
  wait "$base_pid"
fi
if [[ -n "$head_pid" ]]; then
  wait "$head_pid"
fi

declare -a changed_drivers=()
for driver in "${drivers_to_compare[@]}"; do
  # 描述表只声明了部分平台的驱动（如崖山、GBase 8s），其余平台不发布，也就无需重建。
  if ! registry_driver_platform_supported "$driver" "$target_platform"; then
    continue
  fi
  base_revision="$(extract_revision "$base_file" "$driver")"
  head_revision="$(extract_revision "$head_file" "$driver")"
  if [[ "$base_revision" != "$head_revision" ]]; then
    changed_drivers+=("$(public_driver_name "$driver")")
  fi
done

if [[ ${#changed_drivers[@]} -eq 0 ]]; then
  echo ""
else
  join_drivers "${changed_drivers[@]}"
fi
