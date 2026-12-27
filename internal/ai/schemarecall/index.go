package schemarecall

import (
	"context"
	"database/sql"
	"math"
	"sort"
	"strings"
	"unicode"

	_ "modernc.org/sqlite"
)

// ColumnDoc describes one indexed column of a table or view.
type ColumnDoc struct {
	Name       string `json:"name"`
	Type       string `json:"type,omitempty"`
	PrimaryKey bool   `json:"primaryKey,omitempty"`
	Comment    string `json:"comment,omitempty"`
}

// ForeignKeyEdge describes an explicit or implicit join relationship between two tables.
type ForeignKeyEdge struct {
	FromTable  string `json:"fromTable"`
	FromColumn string `json:"fromColumn"`
	ToTable    string `json:"toTable"`
	ToColumn   string `json:"toColumn"`
	Source     string `json:"source,omitempty"` // "fk" | "semantic" | "inferred"
}

// TableDoc contains the schema metadata indexed for fast FTS5 / BM25 recall.
type TableDoc struct {
	Name        string      `json:"name"`
	Comment     string      `json:"comment,omitempty"`
	Columns     []ColumnDoc `json:"columns,omitempty"`
	IsView      bool        `json:"isView,omitempty"`
	Deprecated  bool        `json:"deprecated,omitempty"`
}

// RecallOptions configures Top-K FTS5 schema retrieval and 1-hop join expansion.
type RecallOptions struct {
	Query            string           `json:"query"`
	TopK             int              `json:"topK,omitempty"`
	MaxNeighbors     int              `json:"maxNeighbors,omitempty"`
	DeprecatedTables []string         `json:"deprecatedTables,omitempty"`
	ForeignKeys      []ForeignKeyEdge `json:"foreignKeys,omitempty"`
}

// RecalledTable is one table selected by direct FTS5/BM25 relevance or 1-hop FK expansion.
type RecalledTable struct {
	Name         string   `json:"name"`
	Comment      string   `json:"comment,omitempty"`
	Score        float64  `json:"score"`
	Reason       string   `json:"reason"` // "direct_match" | "fk_neighbor"
	ViaEdge      string   `json:"viaEdge,omitempty"`
	MatchedTerms []string `json:"matchedTerms,omitempty"`
}

// RecallResult summarizes the tables recalled for a natural-language question.
type RecallResult struct {
	Engine       string          `json:"engine"` // "sqlite_fts5" | "bm25_memory"
	TotalIndexed int             `json:"totalIndexed"`
	Tables       []RecalledTable `json:"tables"`
}

var dbAbbrevSynonyms = map[string]string{
	"ord":  "order",
	"usr":  "user",
	"acct": "account",
	"txn":  "transaction",
	"amt":  "amount",
	"qty":  "quantity",
	"prod": "product",
	"cust": "customer",
	"pay":  "payment",
	"dept": "department",
	"cfg":  "config",
	"inv":  "invoice",
	"msg":  "message",
	"stat": "status",
	"addr": "address",
	"org":  "organization",
}

// RecallTables indexes docs using local SQLite FTS5 (falling back automatically
// to pure-Go BM25 if FTS5 is unavailable) and returns Top-K relevant tables
// expanded with 1-hop foreign-key or naming-inferred neighbors.
func RecallTables(ctx context.Context, docs []TableDoc, opts RecallOptions) (RecallResult, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return RecallResult{}, err
	}
	if len(docs) == 0 {
		return RecallResult{Engine: "sqlite_fts5"}, nil
	}
	topK := opts.TopK
	if topK <= 0 {
		topK = 8
	}
	maxNeighbors := opts.MaxNeighbors
	if maxNeighbors < 0 {
		maxNeighbors = 0
	} else if opts.MaxNeighbors == 0 {
		maxNeighbors = 4
	}

	deprecatedSet := buildLowerSet(opts.DeprecatedTables)
	normalizedDocs := make([]TableDoc, len(docs))
	docByLower := make(map[string]TableDoc, len(docs))
	for i, d := range docs {
		lower := strings.ToLower(strings.TrimSpace(d.Name))
		if _, dep := deprecatedSet[lower]; dep || looksDeprecatedTableName(lower) {
			d.Deprecated = true
		}
		normalizedDocs[i] = d
		docByLower[lower] = d
	}

	queryTokens := TokenizeForSearch(opts.Query)
	if len(queryTokens) == 0 {
		return RecallResult{Engine: "sqlite_fts5", TotalIndexed: len(normalizedDocs)}, nil
	}
	lowerQuery := strings.ToLower(opts.Query)

	scored, engine := rankWithSQLiteFTS5(ctx, normalizedDocs, queryTokens, lowerQuery)
	if len(scored) == 0 && engine != "sqlite_fts5" {
		scored = rankWithMemoryBM25(normalizedDocs, queryTokens, lowerQuery)
		engine = "bm25_memory"
	} else if len(scored) == 0 {
		// Broad OR fallback when FTS5 had 0 hits due to rare terms.
		scored = rankWithMemoryBM25(normalizedDocs, queryTokens, lowerQuery)
	}

	if len(scored) > topK {
		scored = scored[:topK]
	}

	recalled := make([]RecalledTable, 0, len(scored)+maxNeighbors)
	selectedSet := make(map[string]struct{}, len(scored)+maxNeighbors)
	for _, item := range scored {
		recalled = append(recalled, item)
		selectedSet[strings.ToLower(item.Name)] = struct{}{}
	}

	if maxNeighbors > 0 && len(recalled) > 0 {
		neighbors := expandOneHopNeighbors(normalizedDocs, docByLower, recalled, selectedSet, opts.ForeignKeys, maxNeighbors)
		recalled = append(recalled, neighbors...)
	}

	return RecallResult{
		Engine:       engine,
		TotalIndexed: len(normalizedDocs),
		Tables:       recalled,
	}, nil
}

func rankWithSQLiteFTS5(ctx context.Context, docs []TableDoc, queryTokens []string, rawLowerQuery string) ([]RecalledTable, string) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		return nil, ""
	}
	defer db.Close()

	if _, err := db.ExecContext(ctx, `CREATE VIRTUAL TABLE schema_docs USING fts5(table_name, name_tokens, col_tokens, comment_tokens, tokenize='unicode61')`); err != nil {
		return nil, ""
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return nil, ""
	}
	stmt, err := tx.PrepareContext(ctx, `INSERT INTO schema_docs(table_name, name_tokens, col_tokens, comment_tokens) VALUES(?, ?, ?, ?)`)
	if err != nil {
		_ = tx.Rollback()
		return nil, ""
	}
	docMap := make(map[string]TableDoc, len(docs))
	docTokenSets := make(map[string]map[string]struct{}, len(docs))
	for _, d := range docs {
		nameToks := TokenizeForSearch(d.Name)
		var colParts []string
		for _, c := range d.Columns {
			colParts = append(colParts, c.Name, c.Comment)
		}
		colToks := TokenizeForSearch(strings.Join(colParts, " "))
		commentToks := TokenizeForSearch(d.Comment)
		if _, err := stmt.ExecContext(ctx, d.Name, strings.Join(nameToks, " "), strings.Join(colToks, " "), strings.Join(commentToks, " ")); err != nil {
			_ = stmt.Close()
			_ = tx.Rollback()
			return nil, ""
		}
		docMap[d.Name] = d
		all := make(map[string]struct{}, len(nameToks)+len(colToks)+len(commentToks))
		for _, tk := range nameToks {
			all[tk] = struct{}{}
		}
		for _, tk := range colToks {
			all[tk] = struct{}{}
		}
		for _, tk := range commentToks {
			all[tk] = struct{}{}
		}
		docTokenSets[d.Name] = all
	}
	_ = stmt.Close()
	if err := tx.Commit(); err != nil {
		return nil, ""
	}

	escaped := make([]string, 0, len(queryTokens))
	for _, tk := range queryTokens {
		clean := strings.ReplaceAll(tk, `"`, "")
		if clean != "" {
			escaped = append(escaped, `"`+clean+`"`)
		}
	}
	if len(escaped) == 0 {
		return nil, "sqlite_fts5"
	}
	matchExpr := strings.Join(escaped, " OR ")
	rows, err := db.QueryContext(ctx, `SELECT table_name, -bm25(schema_docs, 0.0, 5.0, 2.0, 3.5) AS score FROM schema_docs WHERE schema_docs MATCH ? ORDER BY score DESC LIMIT 250`, matchExpr)
	if err != nil {
		return nil, ""
	}
	defer rows.Close()

	var results []RecalledTable
	for rows.Next() {
		var name string
		var score float64
		if err := rows.Scan(&name, &score); err != nil {
			continue
		}
		doc := docMap[name]
		lowerName := strings.ToLower(strings.TrimSpace(name))
		exactMention := lowerName != "" && strings.Contains(rawLowerQuery, lowerName)
		if doc.Deprecated && !exactMention {
			score *= 0.12
		}
		if exactMention {
			score += 12.0
		}
		matched := matchedQueryTerms(queryTokens, docTokenSets[name])
		results = append(results, RecalledTable{
			Name:         doc.Name,
			Comment:      doc.Comment,
			Score:        math.Round(score*1000) / 1000,
			Reason:       "direct_match",
			MatchedTerms: matched,
		})
	}
	sort.SliceStable(results, func(i, j int) bool {
		return results[i].Score > results[j].Score
	})
	return results, "sqlite_fts5"
}

func rankWithMemoryBM25(docs []TableDoc, queryTokens []string, rawLowerQuery string) []RecalledTable {
	df := make(map[string]int)
	docFreqs := make([]map[string]int, len(docs))
	for i, d := range docs {
		freq := make(map[string]int)
		for _, tk := range TokenizeForSearch(d.Name) {
			freq[tk] += 3
		}
		for _, tk := range TokenizeForSearch(d.Comment) {
			freq[tk] += 2
		}
		for _, c := range d.Columns {
			for _, tk := range TokenizeForSearch(c.Name + " " + c.Comment) {
				freq[tk]++
			}
		}
		docFreqs[i] = freq
		for tk := range freq {
			df[tk]++
		}
	}
	nDocs := float64(len(docs))
	var results []RecalledTable
	for i, d := range docs {
		freq := docFreqs[i]
		score := 0.0
		var matched []string
		for _, q := range queryTokens {
			tf := float64(freq[q])
			if tf <= 0 {
				continue
			}
			matched = append(matched, q)
			idf := math.Log(1.0 + (nDocs-float64(df[q])+0.5)/(float64(df[q])+0.5))
			score += idf * ((tf * 2.2) / (tf + 1.2))
		}
		lowerName := strings.ToLower(strings.TrimSpace(d.Name))
		exactMention := lowerName != "" && strings.Contains(rawLowerQuery, lowerName)
		if exactMention {
			score += 12.0
		}
		if score <= 0 {
			continue
		}
		if d.Deprecated && !exactMention {
			score *= 0.12
		}
		results = append(results, RecalledTable{
			Name:         d.Name,
			Comment:      d.Comment,
			Score:        math.Round(score*1000) / 1000,
			Reason:       "direct_match",
			MatchedTerms: matched,
		})
	}
	sort.SliceStable(results, func(i, j int) bool {
		return results[i].Score > results[j].Score
	})
	return results
}

// TokenizeForSearch splits snake_case, camelCase, English words (with common DB
// abbreviation expansion), and CJK bigrams/unigrams into deduplicated tokens.
func TokenizeForSearch(input string) []string {
	var rawTokens []string
	var asciiBuf []rune
	var cjkBuf []rune

	flushASCII := func() {
		if len(asciiBuf) == 0 {
			return
		}
		for _, part := range splitCamelCase(string(asciiBuf)) {
			low := strings.ToLower(part)
			if len(low) >= 2 && low != "tbl" {
				rawTokens = append(rawTokens, low)
				if syn, ok := dbAbbrevSynonyms[low]; ok {
					rawTokens = append(rawTokens, syn)
				}
				if strings.HasSuffix(low, "s") && len(low) > 3 {
					rawTokens = append(rawTokens, strings.TrimSuffix(low, "s"))
				}
			}
		}
		asciiBuf = asciiBuf[:0]
	}
	flushCJK := func() {
		if len(cjkBuf) == 0 {
			return
		}
		if len(cjkBuf) == 1 {
			rawTokens = append(rawTokens, string(cjkBuf))
		} else {
			for i := 0; i < len(cjkBuf)-1; i++ {
				rawTokens = append(rawTokens, string(cjkBuf[i:i+2]))
			}
		}
		cjkBuf = cjkBuf[:0]
	}

	for _, r := range input {
		switch {
		case (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9'):
			flushCJK()
			asciiBuf = append(asciiBuf, r)
		case unicode.Is(unicode.Han, r):
			flushASCII()
			cjkBuf = append(cjkBuf, r)
		default:
			flushASCII()
			flushCJK()
		}
	}
	flushASCII()
	flushCJK()

	seen := make(map[string]struct{}, len(rawTokens))
	dedup := make([]string, 0, len(rawTokens))
	for _, tk := range rawTokens {
		if _, exists := seen[tk]; exists {
			continue
		}
		seen[tk] = struct{}{}
		dedup = append(dedup, tk)
	}
	return dedup
}

func splitCamelCase(word string) []string {
	runes := []rune(word)
	if len(runes) <= 1 {
		return []string{word}
	}
	var parts []string
	start := 0
	for i := 1; i < len(runes); i++ {
		prev := runes[i-1]
		curr := runes[i]
		if unicode.IsLower(prev) && unicode.IsUpper(curr) {
			parts = append(parts, string(runes[start:i]))
			start = i
		}
	}
	parts = append(parts, string(runes[start:]))
	return parts
}

func matchedQueryTerms(queryTokens []string, docSet map[string]struct{}) []string {
	if len(docSet) == 0 {
		return nil
	}
	var out []string
	for _, tk := range queryTokens {
		if _, ok := docSet[tk]; ok {
			out = append(out, tk)
			if len(out) >= 6 {
				break
			}
		}
	}
	return out
}

func buildLowerSet(items []string) map[string]struct{} {
	set := make(map[string]struct{}, len(items))
	for _, item := range items {
		if low := strings.ToLower(strings.TrimSpace(item)); low != "" {
			set[low] = struct{}{}
		}
	}
	return set
}

func looksDeprecatedTableName(lower string) bool {
	return strings.HasSuffix(lower, "_bak") ||
		strings.HasSuffix(lower, "_backup") ||
		strings.HasSuffix(lower, "_deprecated") ||
		strings.Contains(lower, "_bak_20") ||
		strings.HasPrefix(lower, "tmp_bak_")
}
