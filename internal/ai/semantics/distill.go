package semantics

import (
	"regexp"
	"strings"

	"GoNavi-Wails/internal/ai"
)

// QuerySample represents a saved query or historical successful SQL execution
// considered for golden-SQL and implicit-join distillation.
type QuerySample struct {
	Title  string `json:"title,omitempty"`
	SQL    string `json:"sql"`
	Source string `json:"source,omitempty"`
}

// DistillResult summarizes golden queries and implicit joins distilled from real SQL usage.
type DistillResult struct {
	AddedGoldenQueries int            `json:"addedGoldenQueries"`
	AddedImplicitJoins int            `json:"addedImplicitJoins"`
	Catalog            SemanticCatalog `json:"catalog"`
}

var (
	reTableBinding    = regexp.MustCompile(`(?i)\b(?:from|join)\s+` + "`?" + `([a-zA-Z0-9_]+)` + "`?" + `(?:\s+(?:as\s+)?([a-zA-Z0-9_]+))?`)
	reJoinOnEquality  = regexp.MustCompile(`(?i)\bon\s+` + "`?" + `([a-zA-Z0-9_]+)` + "`?" + `\.` + "`?" + `([a-zA-Z0-9_]+)` + "`?" + `\s*=\s*` + "`?" + `([a-zA-Z0-9_]+)` + "`?" + `\.` + "`?" + `([a-zA-Z0-9_]+)` + "`?")
	reStringLit       = regexp.MustCompile(`'[^']*'`)
	reMutatingKeyword = regexp.MustCompile(`(?i)\b(?:INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|REPLACE|MERGE|GRANT|REVOKE)\b`)
)

// DistillFromQueries extracts deduplicated read-only golden SQL examples (with
// literal PII scrubbed) and implicit JOIN edges from saved queries and history.
func DistillFromQueries(samples []QuerySample, existing SemanticCatalog, maxGolden int) DistillResult {
	if maxGolden <= 0 {
		maxGolden = 10
	}
	out := existing.Normalize()
	seenSQL := make(map[string]struct{}, len(out.GoldenQueries))
	for _, g := range out.GoldenQueries {
		seenSQL[fingerprintSQL(g.SQL)] = struct{}{}
	}
	seenJoin := make(map[string]struct{}, len(out.ImplicitJoins))
	for _, j := range out.ImplicitJoins {
		seenJoin[joinKey(j)] = struct{}{}
	}

	addedGolden := 0
	addedJoins := 0
	vault := ai.NewPIIPseudonymVault()

	for _, sample := range samples {
		rawSQL := strings.TrimSpace(sample.SQL)
		if !isReadOnlyCandidateSQL(rawSQL) {
			continue
		}
		for _, j := range extractJoinsFromSQL(rawSQL) {
			k := joinKey(j)
			if _, exists := seenJoin[k]; !exists {
				seenJoin[k] = struct{}{}
				out.ImplicitJoins = append(out.ImplicitJoins, j)
				addedJoins++
			}
		}

		if len(out.GoldenQueries) >= maxGolden {
			continue
		}
		fp := fingerprintSQL(rawSQL)
		if _, exists := seenSQL[fp]; exists {
			continue
		}
		seenSQL[fp] = struct{}{}
		scrubbed, _ := ai.ScrubTextPII(rawSQL, false, vault)
		intent := strings.TrimSpace(sample.Title)
		if intent == "" {
			intent = inferSQLIntentTitle(scrubbed)
		}
		source := strings.TrimSpace(sample.Source)
		if source == "" {
			source = "distilled"
		}
		out.GoldenQueries = append(out.GoldenQueries, SemanticGoldenSQL{
			Intent: intent,
			SQL:    collapseOneLine(scrubbed),
			Source: source,
		})
		addedGolden++
	}

	return DistillResult{
		AddedGoldenQueries: addedGolden,
		AddedImplicitJoins: addedJoins,
		Catalog:            out.Normalize(),
	}
}

func isReadOnlyCandidateSQL(sqlText string) bool {
	if len(sqlText) < 12 || len(sqlText) > 2400 {
		return false
	}
	stripped := strings.TrimSpace(reStringLit.ReplaceAllString(sqlText, "''"))
	upper := strings.ToUpper(stripped)
	if !strings.HasPrefix(upper, "SELECT") && !strings.HasPrefix(upper, "WITH") {
		return false
	}
	if len(upper) > 6 && upper[0] == 'S' && upper[6] != ' ' && upper[6] != '\t' && upper[6] != '\n' && upper[6] != '\r' {
		return false
	}
	if len(upper) > 4 && upper[0] == 'W' && upper[4] != ' ' && upper[4] != '\t' && upper[4] != '\n' && upper[4] != '\r' {
		return false
	}
	return !reMutatingKeyword.MatchString(stripped)
}

func fingerprintSQL(sqlText string) string {
	noLit := reStringLit.ReplaceAllString(strings.ToLower(sqlText), "'?'")
	return collapseOneLine(noLit)
}

func inferSQLIntentTitle(sqlText string) string {
	low := strings.ToLower(sqlText)
	fromIdx := strings.Index(low, " from ")
	if fromIdx > 0 && fromIdx+6 < len(sqlText) {
		rest := strings.Fields(sqlText[fromIdx+6:])
		if len(rest) > 0 {
			table := strings.Trim(rest[0], "`\"[];,")
			if strings.Contains(low, "group by") {
				return "Aggregate analysis on " + table
			}
			if strings.Contains(low, "join ") {
				return "Multi-table join query on " + table
			}
			return "Query on " + table
		}
	}
	return "Verified query template"
}

func extractJoinsFromSQL(sqlText string) []SemanticJoin {
	stripped := reStringLit.ReplaceAllString(sqlText, "''")
	bindings := reTableBinding.FindAllStringSubmatch(stripped, -1)
	if len(bindings) < 2 {
		return nil
	}
	sqlKeywords := map[string]bool{
		"where": true, "inner": true, "left": true, "right": true, "full": true,
		"cross": true, "outer": true, "join": true, "on": true, "group": true,
		"order": true, "limit": true, "having": true, "union": true,
	}
	aliasMap := make(map[string]string, len(bindings)*2)
	for _, b := range bindings {
		tbl, alias := b[1], b[2]
		if sqlKeywords[strings.ToLower(tbl)] {
			continue
		}
		aliasMap[strings.ToLower(tbl)] = tbl
		if alias != "" && !sqlKeywords[strings.ToLower(alias)] {
			aliasMap[strings.ToLower(alias)] = tbl
		}
	}
	onPairs := reJoinOnEquality.FindAllStringSubmatch(stripped, -1)
	if len(onPairs) == 0 {
		return nil
	}
	var out []SemanticJoin
	for _, m := range onPairs {
		fromTable := aliasMap[strings.ToLower(m[1])]
		toTable := aliasMap[strings.ToLower(m[3])]
		if fromTable != "" && toTable != "" && !strings.EqualFold(fromTable, toTable) {
			out = append(out, SemanticJoin{
				FromTable:  fromTable,
				FromColumn: m[2],
				ToTable:    toTable,
				ToColumn:   m[4],
			})
		}
	}
	return out
}

func joinKey(j SemanticJoin) string {
	a := strings.ToLower(j.FromTable + "." + j.FromColumn)
	b := strings.ToLower(j.ToTable + "." + j.ToColumn)
	if a > b {
		a, b = b, a
	}
	return a + "=" + b
}
