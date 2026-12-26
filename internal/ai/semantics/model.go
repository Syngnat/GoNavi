package semantics

import (
	"fmt"
	"sort"
	"strings"

	"gopkg.in/yaml.v3"
)

// SemanticMetric defines a business KPI formula and its authoritative tables.
type SemanticMetric struct {
	Name        string   `yaml:"name" json:"name"`
	Description string   `yaml:"description,omitempty" json:"description,omitempty"`
	Expression  string   `yaml:"expression" json:"expression"`
	Tables      []string `yaml:"tables,omitempty" json:"tables,omitempty"`
}

// SemanticEnum maps raw column codes/values to business meanings.
type SemanticEnum struct {
	Table       string            `yaml:"table" json:"table"`
	Column      string            `yaml:"column" json:"column"`
	Description string            `yaml:"description,omitempty" json:"description,omitempty"`
	Values      map[string]string `yaml:"values" json:"values"`
}

// SemanticJoin documents an implicit foreign-key join when physical FKs are absent.
type SemanticJoin struct {
	FromTable  string `yaml:"fromTable" json:"fromTable"`
	FromColumn string `yaml:"fromColumn" json:"fromColumn"`
	ToTable    string `yaml:"toTable" json:"toTable"`
	ToColumn   string `yaml:"toColumn" json:"toColumn"`
	Relation   string `yaml:"relation,omitempty" json:"relation,omitempty"`
}

// SemanticGoldenSQL records a verified natural-language intent and SQL example.
type SemanticGoldenSQL struct {
	Intent string `yaml:"intent" json:"intent"`
	SQL    string `yaml:"sql" json:"sql"`
	Source string `yaml:"source,omitempty" json:"source,omitempty"`
}

// CodeEntityHint stores table/column business meanings extracted from a local codebase.
type CodeEntityHint struct {
	EntityName string            `yaml:"entityName" json:"entityName"`
	TableName  string            `yaml:"tableName" json:"tableName"`
	Language   string            `yaml:"language" json:"language"`
	FilePath   string            `yaml:"filePath,omitempty" json:"filePath,omitempty"`
	Comment    string            `yaml:"comment,omitempty" json:"comment,omitempty"`
	Columns    map[string]string `yaml:"columns,omitempty" json:"columns,omitempty"`
}

// SemanticCatalog is the connection-level semantic layer (.gonavi/semantics.yaml).
type SemanticCatalog struct {
	ConnectionID     string              `yaml:"connectionId,omitempty" json:"connectionId,omitempty"`
	Database         string              `yaml:"database,omitempty" json:"database,omitempty"`
	BusinessDomain   string              `yaml:"businessDomain,omitempty" json:"businessDomain,omitempty"`
	CodebasePath     string              `yaml:"codebasePath,omitempty" json:"codebasePath,omitempty"`
	DeprecatedTables []string            `yaml:"deprecatedTables,omitempty" json:"deprecatedTables,omitempty"`
	Metrics          []SemanticMetric    `yaml:"metrics,omitempty" json:"metrics,omitempty"`
	Enums            []SemanticEnum      `yaml:"enums,omitempty" json:"enums,omitempty"`
	ImplicitJoins    []SemanticJoin      `yaml:"implicitJoins,omitempty" json:"implicitJoins,omitempty"`
	GoldenQueries    []SemanticGoldenSQL `yaml:"goldenQueries,omitempty" json:"goldenQueries,omitempty"`
	CodeEntities     []CodeEntityHint    `yaml:"codeEntities,omitempty" json:"codeEntities,omitempty"`
}

// IsEmpty reports whether the semantic catalog carries any business rule or code hint.
func (c SemanticCatalog) IsEmpty() bool {
	return strings.TrimSpace(c.BusinessDomain) == "" &&
		len(c.DeprecatedTables) == 0 &&
		len(c.Metrics) == 0 &&
		len(c.Enums) == 0 &&
		len(c.ImplicitJoins) == 0 &&
		len(c.GoldenQueries) == 0 &&
		len(c.CodeEntities) == 0
}

// Normalize trims and deterministically deduplicates fields in c.
func (c SemanticCatalog) Normalize() SemanticCatalog {
	c.ConnectionID = strings.TrimSpace(c.ConnectionID)
	c.Database = strings.TrimSpace(c.Database)
	c.BusinessDomain = strings.TrimSpace(c.BusinessDomain)
	c.CodebasePath = strings.TrimSpace(c.CodebasePath)

	seenDep := make(map[string]struct{}, len(c.DeprecatedTables))
	deps := make([]string, 0, len(c.DeprecatedTables))
	for _, raw := range c.DeprecatedTables {
		t := strings.TrimSpace(raw)
		low := strings.ToLower(t)
		if low == "" {
			continue
		}
		if _, ok := seenDep[low]; ok {
			continue
		}
		seenDep[low] = struct{}{}
		deps = append(deps, t)
	}
	sort.Strings(deps)
	c.DeprecatedTables = deps
	return c
}

// MarshalYAML serializes the normalized catalog as clean YAML text.
func (c SemanticCatalog) MarshalYAML() (string, error) {
	norm := c.Normalize()
	raw, err := yaml.Marshal(norm)
	if err != nil {
		return "", fmt.Errorf("marshal semantic catalog yaml: %w", err)
	}
	return string(raw), nil
}

// ParseYAML decodes YAML text into a normalized SemanticCatalog.
func ParseYAML(raw string) (SemanticCatalog, error) {
	var cat SemanticCatalog
	if strings.TrimSpace(raw) == "" {
		return cat, nil
	}
	if err := yaml.Unmarshal([]byte(raw), &cat); err != nil {
		return SemanticCatalog{}, fmt.Errorf("parse semantic catalog yaml: %w", err)
	}
	return cat.Normalize(), nil
}

// FormatPromptSection renders the semantic catalog into a compact, deterministic
// Markdown section suitable for LLM system instructions (cache-stable ordering).
func (c SemanticCatalog) FormatPromptSection(maxBytes int) string {
	norm := c.Normalize()
	if norm.IsEmpty() {
		return ""
	}
	if maxBytes <= 0 {
		maxBytes = 4096
	}
	var b strings.Builder
	b.WriteString("## Database semantic layer & business dictionary\n")
	if norm.BusinessDomain != "" {
		b.WriteString("- Business domain: " + norm.BusinessDomain + "\n")
	}
	if len(norm.DeprecatedTables) > 0 {
		b.WriteString("- Deprecated / blacklisted tables (DO NOT query unless explicitly asked): " + strings.Join(norm.DeprecatedTables, ", ") + "\n")
	}
	if len(norm.Metrics) > 0 {
		b.WriteString("\n### Authoritative metric formulas\n")
		for _, m := range norm.Metrics {
			if strings.TrimSpace(m.Name) == "" || strings.TrimSpace(m.Expression) == "" {
				continue
			}
			line := fmt.Sprintf("- **%s**: `%s`", strings.TrimSpace(m.Name), strings.TrimSpace(m.Expression))
			if desc := strings.TrimSpace(m.Description); desc != "" {
				line += " — " + desc
			}
			b.WriteString(line + "\n")
			if b.Len() > maxBytes {
				return truncatePromptSection(b.String(), maxBytes)
			}
		}
	}
	if len(norm.Enums) > 0 {
		b.WriteString("\n### Column enum dictionaries\n")
		for _, e := range norm.Enums {
			if strings.TrimSpace(e.Table) == "" || strings.TrimSpace(e.Column) == "" || len(e.Values) == 0 {
				continue
			}
			keys := make([]string, 0, len(e.Values))
			for k := range e.Values {
				keys = append(keys, k)
			}
			sort.Strings(keys)
			pairs := make([]string, 0, len(keys))
			for _, k := range keys {
				pairs = append(pairs, fmt.Sprintf("%s=%s", k, strings.TrimSpace(e.Values[k])))
			}
			b.WriteString(fmt.Sprintf("- `%s.%s`: %s\n", strings.TrimSpace(e.Table), strings.TrimSpace(e.Column), strings.Join(pairs, ", ")))
			if b.Len() > maxBytes {
				return truncatePromptSection(b.String(), maxBytes)
			}
		}
	}
	if len(norm.ImplicitJoins) > 0 {
		b.WriteString("\n### Recommended implicit joins\n")
		for _, j := range norm.ImplicitJoins {
			if j.FromTable == "" || j.ToTable == "" {
				continue
			}
			b.WriteString(fmt.Sprintf("- `%s.%s = %s.%s`\n", j.FromTable, j.FromColumn, j.ToTable, j.ToColumn))
		}
	}
	if len(norm.CodeEntities) > 0 {
		b.WriteString("\n### Code-to-DB entity & field comments\n")
		for i, ent := range norm.CodeEntities {
			if i >= 15 || b.Len() > maxBytes {
				break
			}
			b.WriteString(fmt.Sprintf("- `%s` (%s `%s`)", ent.TableName, ent.Language, ent.EntityName))
			if ent.Comment != "" {
				b.WriteString(": " + ent.Comment)
			}
			if len(ent.Columns) > 0 {
				cols := make([]string, 0, len(ent.Columns))
				for col := range ent.Columns {
					cols = append(cols, col)
				}
				sort.Strings(cols)
				var items []string
				for _, col := range cols {
					if desc := strings.TrimSpace(ent.Columns[col]); desc != "" {
						items = append(items, col+"("+desc+")")
					}
					if len(items) >= 8 {
						break
					}
				}
				if len(items) > 0 {
					b.WriteString(" [" + strings.Join(items, ", ") + "]")
				}
			}
			b.WriteString("\n")
		}
	}
	if len(norm.GoldenQueries) > 0 {
		b.WriteString("\n### Verified golden SQL examples\n")
		for i, g := range norm.GoldenQueries {
			if i >= 5 || b.Len() > maxBytes {
				break
			}
			if strings.TrimSpace(g.Intent) == "" || strings.TrimSpace(g.SQL) == "" {
				continue
			}
			b.WriteString(fmt.Sprintf("- %s: `%s`\n", strings.TrimSpace(g.Intent), collapseOneLine(g.SQL)))
		}
	}
	return truncatePromptSection(b.String(), maxBytes)
}

func collapseOneLine(sql string) string {
	return strings.Join(strings.Fields(strings.TrimSpace(sql)), " ")
}

func truncatePromptSection(s string, maxBytes int) string {
	if len(s) <= maxBytes {
		return strings.TrimSpace(s)
	}
	cut := s[:maxBytes]
	if idx := strings.LastIndexByte(cut, '\n'); idx > maxBytes/2 {
		cut = cut[:idx]
	}
	return strings.TrimSpace(cut)
}
