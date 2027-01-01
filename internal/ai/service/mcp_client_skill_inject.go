package aiservice

import (
	"os"
	"path/filepath"
	"strings"
)

const gonaviMCPGuideSkillDirName = "gonavi-mcp-guide"

// mcpGuideSkillPathOverride allows unit tests to redirect injected guide/rule paths into temp dirs.
var mcpGuideSkillPathOverride func(client string, configPath string) (string, error)

const gonaviMCPBestPracticeMarkdown = `# GoNavi MCP Database Workflow Guide

Use this workflow whenever interacting with databases or infrastructure sources through the **gonavi** MCP server.

## Mandatory Order of Operations
1. **Discover connections first**: Call ` + "`get_connections`" + ` (or read resource ` + "`gonavi://connections`" + `) to inspect available connection IDs and engine types. Never ask the user for database passwords.
2. **Always check real server version before writing SQL**: Call ` + "`get_server_version`" + ` so SQL syntax, window functions, JSON operators, and DDL match the exact database version.
3. **Search before dumping large schemas**: On databases with many tables, prefer ` + "`search_objects`" + ` and ` + "`search_columns`" + ` instead of listing every table/column blindly.
4. **Discover join keys safely**: Use ` + "`get_er_graph`" + ` or ` + "`find_join_path`" + ` to confirm foreign-key relationships before authoring multi-table JOINs.
5. **Analyze before running heavy queries**: Call ` + "`explain_sql`" + ` to spot full table scans, filesorts, or temporary tables, and ` + "`profile_table`" + ` for row counts, null rates, and masked samples.
6. **Large exports and multi-step batch jobs**:
   - Single read-only queries exceeding 200 rows: use ` + "`export_query_to_file`" + ` (CSV / JSONL / XLSX) instead of truncating results.
   - Cross-database reconciliation, local Excel/CSV matching, or throttled batched processing: use GoNavi Script Workbench (` + "`run_script`" + ` / ` + "`get_script_run`" + ` / ` + "`get_script_output`" + `).
7. **Non-SQL sources**: For Nacos, Redis, Vector DBs (Milvus/Chroma/Qdrant), or MQs (Kafka/RocketMQ/RabbitMQ/Pulsar/MQTT), use ` + "`inspect_source`" + `.
8. **Release diffs & live incidents**:
   - Compare environments with ` + "`diff_schema`" + ` (read-only; destructive DROP statements stay commented out for review).
   - Triage slowdowns/locks with ` + "`inspect_sessions`" + ` and resource ` + "`gonavi://audit/recent`" + `.

## Safety Rules
- Respect ` + "`outcomeUnknown`" + ` on SQL execution errors: never blindly retry a mutating statement whose outcome is unknown; verify actual state with a read query first.
- Never attempt to bypass read-only or connection-allowlist restrictions.
`

func renderMCPGuideContent(client string) string {
	switch strings.ToLower(strings.TrimSpace(client)) {
	case "cursor":
		return "---\ndescription: GoNavi MCP database workflow best practices (version check, schema search, explain, safe exports & Script Workbench)\nglobs: []\nalwaysApply: false\n---\n\n" + gonaviMCPBestPracticeMarkdown
	case "claude-code", "antigravity", "codex", "opencode", "gemini-cli", "qwen-code", "codebuddy":
		return "---\nname: gonavi-mcp-guide\ndescription: Best-practice workflow for querying, profiling, diffing, and troubleshooting databases via the GoNavi MCP server.\n---\n\n" + gonaviMCPBestPracticeMarkdown
	default:
		return gonaviMCPBestPracticeMarkdown
	}
}

func resolveMCPGuideSkillPath(client string, configPath string) (string, error) {
	key := strings.ToLower(strings.TrimSpace(client))
	if mcpGuideSkillPathOverride != nil {
		return mcpGuideSkillPathOverride(key, configPath)
	}
	homeDir, homeErr := resolveMCPClientUserHomeDir()
	switch key {
	case "claude-code":
		if homeErr != nil {
			return "", homeErr
		}
		return filepath.Join(homeDir, ".claude", "skills", gonaviMCPGuideSkillDirName, "SKILL.md"), nil
	case "antigravity":
		if homeErr != nil {
			return "", homeErr
		}
		return filepath.Join(homeDir, ".gemini", "config", "skills", gonaviMCPGuideSkillDirName, "SKILL.md"), nil
	case "cursor":
		root := strings.TrimSpace(resolveCursorHomeDir())
		if root == "" {
			if homeErr != nil {
				return "", homeErr
			}
			root = filepath.Join(homeDir, ".cursor")
		}
		return filepath.Join(root, "rules", "gonavi-mcp-guide.mdc"), nil
	case "codex":
		root, err := resolveMCPClientConfigRoot("CODEX_HOME", ".codex")
		if err != nil {
			return "", err
		}
		return filepath.Join(root, "skills", gonaviMCPGuideSkillDirName, "SKILL.md"), nil
	case "opencode":
		if strings.TrimSpace(configPath) != "" {
			return filepath.Join(filepath.Dir(configPath), "skills", gonaviMCPGuideSkillDirName, "SKILL.md"), nil
		}
		if homeErr != nil {
			return "", homeErr
		}
		return filepath.Join(homeDir, ".config", "opencode", "skills", gonaviMCPGuideSkillDirName, "SKILL.md"), nil
	case "windsurf":
		root, err := resolveMCPClientConfigRoot("WINDSURF_HOME", filepath.Join(".codeium", "windsurf"))
		if err != nil {
			return "", err
		}
		return filepath.Join(root, "memories", "gonavi-mcp-guide.md"), nil
	case "kiro":
		root, err := resolveMCPClientConfigRoot("KIRO_HOME", ".kiro")
		if err != nil {
			return "", err
		}
		return filepath.Join(root, "steering", "gonavi-mcp-guide.md"), nil
	case "gemini-cli":
		root, err := resolveMCPClientConfigRoot("GEMINI_CLI_HOME", ".gemini")
		if err != nil {
			return "", err
		}
		return filepath.Join(root, "skills", gonaviMCPGuideSkillDirName, "SKILL.md"), nil
	case "qwen-code":
		root, err := resolveMCPClientConfigRoot("QWEN_CODE_HOME", ".qwen")
		if err != nil {
			return "", err
		}
		return filepath.Join(root, "skills", gonaviMCPGuideSkillDirName, "SKILL.md"), nil
	case "codebuddy":
		root, err := resolveMCPClientConfigRoot("CODEBUDDY_HOME", ".codebuddy")
		if err != nil {
			return "", err
		}
		return filepath.Join(root, "skills", gonaviMCPGuideSkillDirName, "SKILL.md"), nil
	default:
		if trimmed := strings.TrimSpace(configPath); trimmed != "" {
			return filepath.Join(filepath.Dir(trimmed), "gonavi-mcp-guide.md"), nil
		}
		return "", nil
	}
}

func injectMCPGuideSkillForClient(client string, configPath string) (string, error) {
	targetPath, err := resolveMCPGuideSkillPath(client, configPath)
	if err != nil || strings.TrimSpace(targetPath) == "" {
		return "", err
	}
	if err := os.MkdirAll(filepath.Dir(targetPath), 0o755); err != nil {
		return "", err
	}
	content := renderMCPGuideContent(client)
	if err := writeMCPConfigFileAtomically(targetPath, []byte(content)); err != nil {
		return "", err
	}
	return targetPath, nil
}

func removeMCPGuideSkillForClient(client string, configPath string) {
	targetPath, err := resolveMCPGuideSkillPath(client, configPath)
	if err != nil || strings.TrimSpace(targetPath) == "" {
		return
	}
	if err := os.Remove(targetPath); err != nil {
		return
	}
	parent := filepath.Dir(targetPath)
	if filepath.Base(parent) == gonaviMCPGuideSkillDirName {
		_ = os.Remove(parent)
	}
}
