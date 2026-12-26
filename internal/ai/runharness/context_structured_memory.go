package runharness

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"time"
)

// SessionCompactState carries user-triggered manual compaction state for one
// conversation session. The durable ledger remains untouched; only the provider
// projection folds messages up to CompactBeforeSequence.
type SessionCompactState struct {
	CompactBeforeSequence int64    `json:"compactBeforeSequence,omitempty"`
	PinnedItems           []string `json:"pinnedItems,omitempty"`
}

// SessionMemoryResolver returns optional manual compaction and pinned-context
// state for a session ID.
type SessionMemoryResolver func(ctx context.Context, sessionID string) SessionCompactState

// WithSessionMemory configures an optional resolver for manual session
// compaction checkpoints and pinned context items.
func WithSessionMemory(resolver SessionMemoryResolver) HarnessOption {
	return func(c *HarnessConfig) { c.SessionMemory = resolver }
}

func (h *AgentRunHarness) sessionMemoryFor(ctx context.Context, sessionID string) (state SessionCompactState) {
	if h == nil || h.sessionMemory == nil || strings.TrimSpace(sessionID) == "" {
		return SessionCompactState{}
	}
	defer func() {
		if recover() != nil {
			state = SessionCompactState{}
		}
	}()
	return h.sessionMemory(ctx, strings.TrimSpace(sessionID))
}

var reSQLFenceBlock = regexp.MustCompile("(?is)```sql\\s+([^`]{6,360})```")

// BuildStructuredSessionDigest extracts a deterministic working-memory summary
// from a transcript slice: confirmed schemas/columns, verified SQL outcomes,
// errors encountered, and user goals.
func BuildStructuredSessionDigest(messages []Message) string {
	var goals []string
	var schemas []string
	var sqlFindings []string
	seenSchema := make(map[string]struct{})
	seenSQL := make(map[string]struct{})

	for _, msg := range messages {
		switch msg.Role {
		case "user":
			goal := firstNonEmptyLine(msg.Content, 96)
			if goal != "" && len(goals) < 5 {
				goals = append(goals, goal)
			}
		case "tool":
			schemaNote, sqlNote := extractToolStructuredNotes(msg.Content)
			if schemaNote != "" {
				if _, ok := seenSchema[schemaNote]; !ok && len(schemas) < 8 {
					seenSchema[schemaNote] = struct{}{}
					schemas = append(schemas, schemaNote)
				}
			}
			if sqlNote != "" {
				if _, ok := seenSQL[sqlNote]; !ok && len(sqlFindings) < 8 {
					seenSQL[sqlNote] = struct{}{}
					sqlFindings = append(sqlFindings, sqlNote)
				}
			}
		case "assistant":
			if match := reSQLFenceBlock.FindStringSubmatch(msg.Content); len(match) == 2 && len(sqlFindings) < 8 {
				snippet := collapseWhitespace(match[1], 110)
				if _, ok := seenSQL[snippet]; !ok {
					seenSQL[snippet] = struct{}{}
					sqlFindings = append(sqlFindings, "SQL: "+snippet)
				}
			}
		}
	}

	var sections []string
	if len(goals) > 0 {
		sections = append(sections, "Goals: "+strings.Join(goals, " | "))
	}
	if len(schemas) > 0 {
		sections = append(sections, "Confirmed Schema: "+strings.Join(schemas, "; "))
	}
	if len(sqlFindings) > 0 {
		sections = append(sections, "Verified Queries & Findings: "+strings.Join(sqlFindings, "; "))
	}
	if len(sections) == 0 {
		return fmt.Sprintf("Compacted %d earlier messages.", len(messages))
	}
	return strings.Join(sections, "\n")
}

// extractStructuredToolProjection turns a raw tool JSON payload into a compact
// working-memory JSON string that preserves table names, columns, SQL, row
// counts, or error details in a fraction of the original byte size.
func extractStructuredToolProjection(content string) string {
	var payload map[string]any
	if json.Unmarshal([]byte(content), &payload) != nil {
		return fmt.Sprintf("[earlier tool result compacted, %d bytes: %s]", len(content), collapseWhitespace(content, 120))
	}
	if errText, ok := payload["error"].(string); ok && strings.TrimSpace(errText) != "" {
		return fmt.Sprintf(`{"compacted":true,"error":%q}`, clipContextRunes(strings.TrimSpace(errText), 150))
	}
	schemaNote, sqlNote := extractToolMapNotes(payload)
	summary := map[string]any{"compacted": true, "originalBytes": len(content)}
	if connID, ok := payload["connectionId"].(string); ok && connID != "" {
		summary["connectionId"] = connID
	}
	if dbName, ok := payload["dbName"].(string); ok && dbName != "" {
		summary["dbName"] = dbName
	}
	if schemaNote != "" {
		summary["schema"] = schemaNote
	}
	if sqlNote != "" {
		summary["finding"] = sqlNote
	}
	if msg, ok := payload["message"].(string); ok && strings.TrimSpace(msg) != "" && schemaNote == "" && sqlNote == "" {
		summary["message"] = clipContextRunes(strings.TrimSpace(msg), 120)
	}
	encoded, err := json.Marshal(summary)
	if err != nil || len(encoded) >= len(content) {
		return fmt.Sprintf("[earlier tool result omitted, %d bytes]", len(content))
	}
	return string(encoded)
}

func extractToolStructuredNotes(content string) (schemaNote string, sqlNote string) {
	var payload map[string]any
	if json.Unmarshal([]byte(content), &payload) != nil {
		return "", ""
	}
	return extractToolMapNotes(payload)
}

func extractToolMapNotes(payload map[string]any) (schemaNote string, sqlNote string) {
	// 1. get_tables / search_objects
	if tables := extractStringListField(payload["tables"], 8); len(tables) > 0 {
		db, _ := payload["dbName"].(string)
		prefix := ""
		if db != "" {
			prefix = db + ": "
		}
		schemaNote = prefix + "tables[" + strings.Join(tables, ",") + "]"
	}
	// 2. get_columns / profile_table
	tableName, _ := payload["tableName"].(string)
	if cols := extractColumnNamesField(payload["columns"], 10); len(cols) > 0 {
		label := tableName
		if label == "" {
			label = "columns"
		}
		schemaNote = fmt.Sprintf("%s(%s)", label, strings.Join(cols, ","))
	} else if ddl, ok := payload["ddl"].(string); ok && strings.TrimSpace(ddl) != "" {
		schemaNote = collapseWhitespace(ddl, 120)
	}

	// 3. execute_sql results
	if results, ok := payload["results"].([]any); ok && len(results) > 0 {
		if first, ok := results[0].(map[string]any); ok {
			cols := extractStringListField(first["columns"], 8)
			rowCount := intFromAny(first["rowCount"])
			sqlNote = fmt.Sprintf("rows=%d cols=[%s]", rowCount, strings.Join(cols, ","))
		}
	}
	if statements, ok := payload["statements"].([]any); ok && len(statements) > 0 {
		if st, ok := statements[0].(map[string]any); ok {
			if sqlText, ok := st["sql"].(string); ok && strings.TrimSpace(sqlText) != "" {
				prefix := collapseWhitespace(sqlText, 90)
				if sqlNote != "" {
					sqlNote = prefix + " -> " + sqlNote
				} else {
					sqlNote = prefix
				}
			}
		}
	}
	if errText, ok := payload["error"].(string); ok && strings.TrimSpace(errText) != "" {
		sqlNote = "error: " + collapseWhitespace(errText, 100)
	}
	return schemaNote, sqlNote
}

func extractStringListField(raw any, limit int) []string {
	list, ok := raw.([]any)
	if !ok || len(list) == 0 {
		return nil
	}
	out := make([]string, 0, minInt(len(list), limit))
	for _, item := range list {
		switch typed := item.(type) {
		case string:
			if s := strings.TrimSpace(typed); s != "" {
				out = append(out, s)
			}
		case map[string]any:
			if name, ok := typed["name"].(string); ok && strings.TrimSpace(name) != "" {
				out = append(out, strings.TrimSpace(name))
			}
		}
		if len(out) >= limit {
			break
		}
	}
	return out
}

func extractColumnNamesField(raw any, limit int) []string {
	return extractStringListField(raw, limit)
}

func intFromAny(v any) int {
	switch n := v.(type) {
	case float64:
		return int(n)
	case int:
		return n
	case int64:
		return int(n)
	default:
		return 0
	}
}

func firstNonEmptyLine(text string, maxRunes int) string {
	for _, line := range strings.Split(text, "\n") {
		trimmed := strings.TrimSpace(line)
		if trimmed != "" {
			return clipContextRunes(trimmed, maxRunes)
		}
	}
	return ""
}

func collapseWhitespace(text string, maxRunes int) string {
	fields := strings.Fields(strings.TrimSpace(text))
	return clipContextRunes(strings.Join(fields, " "), maxRunes)
}

func minInt(a, b int) int {
	if a < b {
		return a
	}
	return b
}

// stabilizeWorkspaceSystemPromptForCache canonicalizes a serialized
// workspace_snapshot system message before sending it to an upstream LLM so
// heartbeat clock ticks and monotonic revisions do not bust KV prompt caching.
func stabilizeWorkspaceSystemPromptForCache(content string) string {
	if !strings.Contains(content, `"workspace_snapshot"`) {
		return content
	}
	var envelope struct {
		Kind     string             `json:"kind"`
		Snapshot *WorkspaceSnapshot `json:"snapshot"`
		Trimmed  string             `json:"trimmed,omitempty"`
	}
	if json.Unmarshal([]byte(content), &envelope) != nil || envelope.Kind != "workspace_snapshot" || envelope.Snapshot == nil {
		return content
	}
	envelope.Snapshot = stabilizeWorkspaceForPromptCache(envelope.Snapshot)
	encoded, err := json.Marshal(envelope)
	if err != nil {
		return content
	}
	return string(encoded)
}

// stabilizeWorkspaceForPromptCache strips volatile per-heartbeat clock and
// monotonic revision fields from a projected WorkspaceSnapshot copy so identical
// workspace states serialize to identical system-message bytes for LLM KV cache hits.
func stabilizeWorkspaceForPromptCache(snapshot *WorkspaceSnapshot) *WorkspaceSnapshot {
	if snapshot == nil {
		return nil
	}
	copySnap := *snapshot
	copySnap.Revision = 0
	copySnap.CapturedAt = time.Time{}
	copySnap.ContentHash = ""
	if len(snapshot.SQLActivity) > 0 {
		activities := make([]WorkspaceSQLActivity, len(snapshot.SQLActivity))
		for i, item := range snapshot.SQLActivity {
			item.CreatedAt = time.Time{}
			activities[i] = item
		}
		copySnap.SQLActivity = activities
	}
	return &copySnap
}
