// Package notebook distills an AI investigation session into a reproducible,
// PII-scrubbed Data Notebook (Markdown + executable SQL/Script cells).
package notebook

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"time"

	"GoNavi-Wails/internal/ai"
	"GoNavi-Wails/internal/ai/runharness"
)

// NotebookCell represents one logical section or executable SQL/JS block.
type NotebookCell struct {
	Index    int    `json:"index"`
	Kind     string `json:"kind"`
	Title    string `json:"title"`
	Content  string `json:"content"`
	ToolName string `json:"toolName,omitempty"`
}

// SessionNotebook holds both structured cells (for loading directly into
// GoNavi QueryEditor / Script Workbench) and a standalone Markdown document.
type SessionNotebook struct {
	SessionID    string         `json:"sessionId"`
	Title        string         `json:"title"`
	GeneratedAt  string         `json:"generatedAt"`
	ConnectionID string         `json:"connectionId,omitempty"`
	PinnedRules  []string       `json:"pinnedRules,omitempty"`
	SQLQueries   []string       `json:"sqlQueries"`
	Cells        []NotebookCell `json:"cells"`
	Markdown     string         `json:"markdown"`
}

// BuildInput supplies the durable session transcript and active context.
type BuildInput struct {
	SessionID    string
	Title        string
	ConnectionID string
	PinnedRules  []string
	Messages     []runharness.Message
	ScrubPII     bool
	GeneratedAt  time.Time
}

var (
	reNotebookSQLFence = regexp.MustCompile("(?is)```sql\\s*(.+?)\\s*```")
	reNotebookJSFence  = regexp.MustCompile("(?is)```(?:javascript|js)\\s*(.+?)\\s*```")
)

type rawToolCallEntry struct {
	Function struct {
		Name      string `json:"name"`
		Arguments string `json:"arguments"`
	} `json:"function"`
	Name      string          `json:"name"`
	Arguments json.RawMessage `json:"arguments"`
}

// BuildSessionNotebook converts a durable session transcript into a PII-safe Data Notebook.
func BuildSessionNotebook(in BuildInput) SessionNotebook {
	vault := ai.DefaultPIIPseudonymVault()
	scrub := func(s string) string {
		trimmed := strings.TrimSpace(s)
		if !in.ScrubPII || trimmed == "" {
			return trimmed
		}
		cleaned, _ := ai.ScrubTextPII(trimmed, true, vault)
		return cleaned
	}

	now := in.GeneratedAt
	if now.IsZero() {
		now = time.Now()
	}
	title := scrub(in.Title)
	if title == "" {
		title = "GoNavi AI Data Notebook"
	}

	pinned := make([]string, 0, len(in.PinnedRules))
	for _, r := range in.PinnedRules {
		if c := scrub(r); c != "" {
			pinned = append(pinned, c)
		}
	}

	var cells []NotebookCell
	var sqlQueries []string
	seenSQL := make(map[string]struct{})
	addCell := func(kind, cellTitle, content, toolName string) {
		c := scrub(content)
		if c == "" {
			return
		}
		cells = append(cells, NotebookCell{
			Index:    len(cells) + 1,
			Kind:     kind,
			Title:    scrub(cellTitle),
			Content:  c,
			ToolName: toolName,
		})
		if kind == "sql" {
			if _, ok := seenSQL[c]; !ok {
				seenSQL[c] = struct{}{}
				sqlQueries = append(sqlQueries, c)
			}
		}
	}

	stepNum := 0
	for _, msg := range in.Messages {
		switch msg.Role {
		case "user":
			stepNum++
			addCell("markdown", fmt.Sprintf("Step %d · 调查目标", stepNum), stripXMLPromptWrapper(msg.Content), "")
		case "assistant":
			extractToolCallCells(msg.ToolCalls, addCell)
			for _, m := range reNotebookSQLFence.FindAllStringSubmatch(msg.Content, -1) {
				if len(m) > 1 {
					addCell("sql", "推荐 / 验证 SQL", m[1], "")
				}
			}
			for _, m := range reNotebookJSFence.FindAllStringSubmatch(msg.Content, -1) {
				if len(m) > 1 {
					addCell("script", "批处理脚本 (GoNavi Script Workbench)", m[1], "")
				}
			}
			prose := strings.TrimSpace(reNotebookSQLFence.ReplaceAllString(msg.Content, ""))
			prose = strings.TrimSpace(reNotebookJSFence.ReplaceAllString(prose, ""))
			if prose != "" {
				addCell("markdown", "分析结论", prose, "")
			}
		}
	}

	nb := SessionNotebook{
		SessionID:    strings.TrimSpace(in.SessionID),
		Title:        title,
		GeneratedAt:  now.UTC().Format(time.RFC3339),
		ConnectionID: strings.TrimSpace(in.ConnectionID),
		PinnedRules:  pinned,
		SQLQueries:   sqlQueries,
		Cells:        cells,
	}
	nb.Markdown = renderNotebookMarkdown(nb)
	return nb
}

func extractToolCallCells(raw json.RawMessage, addCell func(kind, title, content, toolName string)) {
	if len(raw) == 0 {
		return
	}
	var entries []rawToolCallEntry
	if json.Unmarshal(raw, &entries) != nil {
		return
	}
	for _, entry := range entries {
		name := strings.TrimSpace(entry.Function.Name)
		if name == "" {
			name = strings.TrimSpace(entry.Name)
		}
		argStr := strings.TrimSpace(entry.Function.Arguments)
		if argStr == "" && len(entry.Arguments) > 0 {
			argStr = string(entry.Arguments)
		}
		if argStr == "" {
			continue
		}
		var argMap map[string]any
		if json.Unmarshal([]byte(argStr), &argMap) != nil {
			continue
		}
		switch name {
		case "execute_sql", "explain_sql", "preview_mutation", "analyze_sql_risk", "export_query_to_file":
			if sqlText, _ := argMap["sql"].(string); strings.TrimSpace(sqlText) != "" {
				addCell("sql", fmt.Sprintf("工具验证 SQL (%s)", name), sqlText, name)
			}
		case "run_script":
			if scriptText, _ := argMap["script"].(string); strings.TrimSpace(scriptText) != "" {
				addCell("script", "工具批处理脚本 (run_script)", scriptText, name)
			}
		}
	}
}

func stripXMLPromptWrapper(content string) string {
	const startTag = "<user_request>"
	const endTag = "</user_request>"
	if sIdx := strings.Index(content, startTag); sIdx >= 0 {
		rest := content[sIdx+len(startTag):]
		if eIdx := strings.Index(rest, endTag); eIdx >= 0 {
			return strings.TrimSpace(rest[:eIdx])
		}
	}
	return strings.TrimSpace(content)
}

func renderNotebookMarkdown(nb SessionNotebook) string {
	var b strings.Builder
	fmt.Fprintf(&b, "# %s\n\n", nb.Title)
	fmt.Fprintf(&b, "- Generated At: `%s`\n", nb.GeneratedAt)
	if nb.ConnectionID != "" {
		fmt.Fprintf(&b, "- Connection ID: `%s`\n", nb.ConnectionID)
	}
	if nb.SessionID != "" {
		fmt.Fprintf(&b, "- Session ID: `%s`\n", nb.SessionID)
	}
	b.WriteString("\n")

	if len(nb.PinnedRules) > 0 {
		b.WriteString("## Pinned Business Rules\n\n")
		for _, r := range nb.PinnedRules {
			fmt.Fprintf(&b, "- %s\n", r)
		}
		b.WriteString("\n")
	}

	for _, cell := range nb.Cells {
		fmt.Fprintf(&b, "## %d. %s\n\n", cell.Index, cell.Title)
		switch cell.Kind {
		case "sql":
			b.WriteString("```sql\n" + cell.Content + "\n```\n\n")
		case "script":
			b.WriteString("```javascript\n" + cell.Content + "\n```\n\n")
		default:
			b.WriteString(cell.Content + "\n\n")
		}
	}
	return strings.TrimSpace(b.String()) + "\n"
}
